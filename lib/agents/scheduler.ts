import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { DELIVERY_DURATION_MINUTES, endDeliverySession, maybeStartDelivery } from '@/lib/kantor/delivery';
import { runWithTenant, getTenantClientForCode } from '@/lib/tenant/resolver';
import { getTool, allowedTools, type ToolDef } from './tools';
import { planWithAI, composeReportWithAI, composeDocumentWithAI, decomposeTaskWithAI, synthesizeFinalReportWithAI, type AgentAiProfile, type AgentAiToolInfo, type DirectReportInfo, type DecomposeResult, type SubtaskResultInput } from './ai';
import { getDirectReports } from './hierarchy';
import { formatBulanTahun } from './month';
import { generateTaskReport, type ReportFileInfo } from './reports';
import { publishAgentEvent } from './events';
import type { AgentState } from './types';

/**
 * Scheduler in-process untuk tugas AI Agent (Master Prompt §3, §8).
 * Satu antrean per organisasi; eksekusi sekuensial per agent (tidak ada
 * pekerjaan bertentangan tanpa antrean). Retry exponential backoff.
 * Batasan jujur: berjalan dalam proses `next start`; untuk multi-instance
 * gunakan worker terpisah + Redis.
 */

const running = new Set<string>(); // taskId yang sedang diproses

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wave 4 — profil agent untuk mesin AI (lib/agents/ai.ts), diambil dari
 * row Agent di DB. Tidak pernah berisi apiKey / rahasia apa pun.
 */
function buildAgentProfile(agent: any, organizationId: string): AgentAiProfile {
  let tools: string[] = [];
  try {
    const parsed = JSON.parse(agent.tools || '[]');
    if (Array.isArray(parsed)) tools = parsed.filter((t) => typeof t === 'string');
  } catch {
    tools = [];
  }
  return {
    name: agent.name,
    role: agent.role,
    systemInstructions: agent.systemInstructions ?? null,
    tools,
    organizationId,
  };
}

/** Petunjuk argumen per tool untuk perencanaan AI (bukan skema validasi). */
const TOOL_ARGS_HINT: Record<string, string> = {
  rekap_keuangan: '{ year: number (mis. 2026), month: number 1-12 }',
  daftar_tugas: '{ status?: string (QUEUED/RUNNING/COMPLETED/dll), agentName?: string }',
  delegasi_tugas: '{ agentName: string (nama agent tujuan), title: string, description?: string }',
};

/** Daftar tool yang boleh dipakai agent, dalam bentuk info untuk AI. */
function buildToolInfos(agent: any): AgentAiToolInfo[] {
  const allowed: ToolDef[] = allowedTools(agent.tools || '[]');
  return allowed.map((t) => ({
    key: t.key,
    name: t.name,
    description: t.description,
    args: TOOL_ARGS_HINT[t.key] ?? '{} (tanpa argumen)',
  }));
}

/**
 * P0-2 — sentinel penghentian eksekusi. Dilempar saat tugas ternyata sudah
 * bukan RUNNING lagi (mis. dibatalkan pengguna di tengah jalan) dan ditangkap
 * secara terpisah di `executeTask` — JANGAN masuk jalur retry/FAILED.
 */
export class TaskAbortedError extends Error {
  constructor(taskId: string) {
    super(`Tugas ${taskId} dibatalkan selama eksekusi.`);
    this.name = 'TaskAbortedError';
  }
}

/** P0-2 — true hanya bila status tugas di DB saat ini masih RUNNING. */
async function isStillRunning(taskId: string): Promise<boolean> {
  const t = await prisma.agentTask.findUnique({ where: { id: taskId }, select: { status: true } });
  return t?.status === 'RUNNING';
}

/** P0-2 — lempar TaskAbortedError bila tugas sudah bukan RUNNING lagi. */
async function assertStillRunning(taskId: string): Promise<void> {
  if (!(await isStillRunning(taskId))) throw new TaskAbortedError(taskId);
}

/**
 * P0-2 — bersih-bersih setelah abort: kembalikan agent ke IDLE + tutup
 * aktivitas terbuka HANYA bila agent itu masih menunjuk tugas ini
 * (baca ulang dulu — cancelTask mungkin sudah melakukannya).
 */
async function cleanupAfterAbort(organizationId: string, agentId: string, taskId: string, taskTitle: string) {
  const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { currentTaskId: true } });
  if (agent?.currentTaskId === taskId) {
    await setAgentStatus(organizationId, agentId, 'IDLE', null);
    await logActivity(organizationId, agentId, 'EXECUTING_TASK', taskTitle, true);
  }
}

async function setAgentStatus(orgId: string, agentId: string, status: AgentState, taskId: string | null = null) {
  await prisma.agent.update({
    where: { id: agentId },
    data: { currentStatus: status, currentTaskId: taskId },
  });
  const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { name: true } });
  await publishAgentEvent(orgId, 'agent.status_changed', {
    agentId, name: agent?.name, status, taskId,
  });
}

async function logActivity(orgId: string, agentId: string, type: string, description: string, end = false) {
  if (!end) {
    await prisma.agentActivity.create({
      data: { organizationId: orgId, agentId, activityType: type, description },
    });
  } else {
    // tutup aktivitas terbuka terakhir tipe tsb
    const open = await prisma.agentActivity.findFirst({
      where: { organizationId: orgId, agentId, activityType: type, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (open) await prisma.agentActivity.update({ where: { id: open.id }, data: { endedAt: new Date() } });
  }
  const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { name: true } });
  await publishAgentEvent(orgId, 'agent.activity_updated', {
    agentId, name: agent?.name, activityType: type, description,
  });
}

async function addEvent(orgId: string, taskId: string, eventType: string, message: string, payload: any = {}) {
  const ev = await prisma.taskEvent.create({
    data: {
      organizationId: orgId, taskId, eventType, message,
      payload: JSON.stringify(payload),
    },
  });
  await publishAgentEvent(orgId, `task.${eventType}`, {
    taskId, message, payload, at: ev.createdAt.toISOString(),
  });
  return ev;
}

async function setTask(orgId: string, taskId: string, data: any, eventType?: string, eventMsg?: string) {
  const task = await prisma.agentTask.update({ where: { id: taskId }, data });
  if (eventType) await addEvent(orgId, taskId, eventType, eventMsg ?? '');
  await publishAgentEvent(orgId, 'task.progress', {
    taskId, status: task.status, progress: task.progress,
  });
  return task;
}

/**
 * Fase 3 — status subtask yang dianggap "selesai" oleh gerbang induk.
 *
 * KEPUTUSAN FASE 3 (penegakan penerimaan penuh, menyempurnakan Fase 2):
 * DELIVERED TIDAK LAGI dihitung selesai — subtask yang hasilnya sudah
 * diantar tapi BELUM diterima atasan MENAHAN induk di WAITING_SUBTASKS.
 * Induk hanya lanjut bila SEMUA subtask-nya DITERIMA (kembali COMPLETED
 * lewat reviewTaskResult) atau terminal FAILED/CANCELLED. FAILED/
 * CANCELLED tetap dihitung terminal — kalau tidak, satu subtask gagal
 * akan menahan induk di WAITING_SUBTASKS selamanya; induk yang selesai
 * dengan subtask gagal mencatatnya di event `completed`.
 * Invarian Fase 3: subtask hanya mencapai COMPLETED lewat penerimaan
 * (Terima di reviewTaskResult) — executeTask / maybeCompleteParent
 * mengantar subtask ke DELIVERED, bukan COMPLETED. Jejak penerimaan:
 * `resultPayload.acceptedAt` + event `accepted` + deliveredAt yang
 * tetap tersimpan sebagai riwayat penyerahan.
 */
export const SUBTASK_DONE_STATUSES = ['COMPLETED', 'FAILED', 'CANCELLED'];

/** True bila tugas ini masih punya subtask yang belum terminal. */
export async function hasPendingSubtasks(organizationId: string, taskId: string): Promise<boolean> {
  const n = await prisma.agentTask.count({
    where: { organizationId, parentTaskId: taskId, status: { notIn: SUBTASK_DONE_STATUSES } },
  });
  return n > 0;
}

/**
 * Fase 2 — selesaikan induk yang sedang WAITING_SUBTASKS bila SEMUA
 * subtask-nya sudah terminal (lihat SUBTASK_DONE_STATUSES). Dipanggil
 * setiap kali sebuah subtask mencapai status akhir (diterima di
 * reviewTaskResult, FAILED di jalur error, CANCELLED di cancelTask).
 * Mengembalikan true bila induk diselesaikan / diserahkan di panggilan ini.
 * No-op bila parentTaskId kosong, induk bukan WAITING_SUBTASKS, induk
 * beda org, atau masih ada subtask yang belum terminal.
 *
 * Fase 3 — bila induk ini sendiri subtask dari induk lain (punya
 * parentTaskId), ia TIDAK langsung COMPLETED: hasilnya diserahkan ke
 * atas lewat deliverSubtaskResult (status DELIVERED, menunggu konfirmasi
 * atasan berikutnya). Rantai penyerahan naik satu level demi satu level.
 */
export async function maybeCompleteParent(
  organizationId: string,
  parentTaskId: string | null | undefined,
  opts: { deferExecution?: boolean } = {},
): Promise<boolean> {
  if (!parentTaskId) return false;
  const parent = await prisma.agentTask.findUnique({
    where: { id: parentTaskId },
    include: {
      agent: { select: { name: true } },
      subtasks: { select: { id: true, status: true } },
    },
  });
  if (!parent || parent.organizationId !== organizationId) return false;
  if (parent.status !== 'WAITING_SUBTASKS') return false;
  if (parent.subtasks.length === 0) return false;
  if (parent.subtasks.some((s) => !SUBTASK_DONE_STATUSES.includes(s.status))) return false;
  const failed = parent.subtasks.filter((s) => s.status === 'FAILED' || s.status === 'CANCELLED').length;
  // Pemecahan otomatis — induk yang menunda sintesisnya (penanda
  // decomposition dengan subtaskIds, belum difinalisasi) TIDAK langsung
  // COMPLETED / diserahkan ke atas: ia diantrekan ulang dengan flag
  // finalize supaya executeTask menyusun laporan akhir dari hasil
  // subtask (cabang finalize), lalu COMPLETED / DELIVERED lewat ekor
  // normal executeTask. Tanpa ini induk selesai dengan laporan kosong
  // (hasil subtask tidak pernah digabung).
  let parentPayload: Record<string, any> = {};
  try {
    parentPayload = JSON.parse(parent.inputPayload || '{}');
    if (typeof parentPayload !== 'object' || parentPayload === null) parentPayload = {};
  } catch {
    parentPayload = {};
  }
  const decomp = parentPayload.decomposition;
  const needsFinalize =
    decomp && typeof decomp === 'object' &&
    Array.isArray(decomp.subtaskIds) && decomp.subtaskIds.length > 0 &&
    !decomp.finalizeDone && !parentPayload.finalize;
  if (needsFinalize) {
    const ip = { ...parentPayload, finalize: true };
    await prisma.agentTask.update({
      where: { id: parent.id },
      data: { status: 'QUEUED', inputPayload: JSON.stringify(ip) },
    });
    await addEvent(organizationId, parent.id, 'finalizing', `${parent.agent?.name ?? 'Agent'} menyusun laporan akhir dari hasil subtask…`);
    // deferExecution: pemanggil dari proses berumur pendek (sweep
    // auto-accept di tick) TIDAK BOLEH memicu worker setImmediate —
    // worker yang sempat mengklaim lalu mati bersama process.exit(0)
    // meninggalkan finalize yatim RUNNING. Finalize tetap QUEUED dan
    // dikerjakan interval drain server.
    await enqueueTask(organizationId, parent.id, { trigger: opts.deferExecution !== true });
    return true;
  }
  // Fase 3 — induk yang sendiri subtask: serahkan hasilnya ke atas,
  // bukan langsung COMPLETED (menunggu konfirmasi atasan berikutnya).
  if (parent.parentTaskId) {
    await deliverSubtaskResult(organizationId, parent.id);
    return true;
  }
  const agentName = parent.agent?.name ?? 'Agent';
  await setTask(
    organizationId,
    parent.id,
    { status: 'COMPLETED', completedAt: new Date() },
    'completed',
    failed > 0
      ? `${agentName} menyelesaikan tugas — ${failed} subtask gagal/dibatalkan (Fase 2: subtask gagal dianggap terminal supaya induk tidak menunggu selamanya).`
      : `${agentName} menyelesaikan tugas setelah semua subtask diterima.`,
  );
  await publishAgentEvent(organizationId, 'notification.created', {
    type: 'TASK_COMPLETED', title: 'Tugas selesai', message: `${agentName}: ${parent.title}`,
  });
  return true;
}

/**
 * Fase 3 — serahkan hasil subtask ke atasan langsungnya.
 *
 * Dipanggil saat subtask selesai dikerjakan (executeTask) atau saat
 * induk WAITING_SUBTASKS menyelesaikan semua subtask-nya tapi ia sendiri
 * masih subtask dari induk lain (maybeCompleteParent). Subtask masuk
 * status DELIVERED dengan deliveredAt + deliveredToAgentId = atasan
 * langsung (assignedByAgentId = pemberi subtask; fallback agent induk),
 * + AgentMessage ke atasan + notifikasi TASK_DELIVERED. Parent TIDAK
 * diselesaikan di sini — ia menunggu konfirmasi: Terima manual lewat
 * reviewTaskResult, atau terima otomatis oleh sweep tick rutinitas bila
 * sudah lewat deliveredAt + 3 menit tanpa revisi (autoAcceptExpiredDeliveries).
 *
 * Notifikasi hari ini broadcast ke semua client org (pola yang sama
 * dengan TASK_COMPLETED); payload diberi tag `receiverAgentId` (atasan)
 * + `taskId` supaya UI bisa menyaringnya nanti.
 * Idempotent: memanggil dua kali pada subtask yang sudah DELIVERED
 * mengembalikan baris yang sama tanpa pesan/notifikasi ganda.
 */
export async function deliverSubtaskResult(organizationId: string, taskId: string) {
  const task = await prisma.agentTask.findUnique({
    where: { id: taskId },
    include: {
      agent: { select: { id: true, name: true } },
      parent: { select: { id: true, agentId: true, title: true } },
    },
  });
  if (!task || task.organizationId !== organizationId) throw new Error('Tugas tidak ditemukan.');
  if (!task.parentTaskId) throw new Error('Hanya subtask yang bisa diserahkan ke atasan.');
  if (task.status === 'DELIVERED') return task;
  if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.status)) {
    throw new Error('Tugas sudah final — tidak bisa diserahkan lagi.');
  }
  const deliveredTo: string | null = task.assignedByAgentId ?? task.parent?.agentId ?? null;
  const executorName = task.agent?.name ?? 'Agent';
  const superior = deliveredTo
    ? await prisma.agent.findUnique({ where: { id: deliveredTo }, select: { name: true } })
    : null;
  const superiorName = superior?.name ?? 'atasan';
  const updated = await setTask(
    organizationId,
    task.id,
    {
      status: 'DELIVERED', progress: 100,
      deliveredAt: new Date(), deliveredToAgentId: deliveredTo,
      completedAt: task.completedAt ?? new Date(),
    },
    'delivered',
    `${executorName} menyerahkan hasil "${task.title}" ke ${superiorName} — menunggu konfirmasi.`,
  );
  if (deliveredTo && task.agentId) {
    await prisma.agentMessage.create({
      data: {
        organizationId,
        conversationId: `dlv-${task.id}`,
        senderAgentId: task.agentId,
        receiverAgentId: deliveredTo,
        taskId: task.id,
        content: `${executorName} → ${superiorName}: hasil "${task.title}" sudah siap — mohon konfirmasi (Terima / Minta revisi).`,
      },
    });
    await publishAgentEvent(organizationId, 'notification.created', {
      type: 'TASK_DELIVERED', title: 'Hasil subtask diserahkan',
      message: `${executorName}: ${task.title}`,
      taskId: task.id, receiverAgentId: deliveredTo,
    });
  }
  // Fase 4 — pengantaran fisik 3D: pelaksana berjalan ke meja atasan
  // (sesi Delivering 3 menit, lib/kantor/delivery.ts). Atasan sedang
  // salat/briefing/istirahat -> DITUNDA (event delivery_deferred +
  // coba-ulang tick rutinitas 1 menit), bukan dilewati diam-diam.
  // maybeStartDelivery tidak pernah melempar — penyerahan tugas (di
  // atas) tidak boleh gagal gara-gara sesi 3D.
  await maybeStartDelivery(prisma as unknown as TenantPrismaClient, organizationId, task.id);
  if (task.agentId) {
    await setAgentStatus(organizationId, task.agentId, 'COMPLETED', null);
    await logActivity(organizationId, task.agentId, 'EXECUTING_TASK', task.title, true);
    // kembali siaga setelah jeda singkat (pola sama seperti COMPLETED).
    setTimeout(() => {
      void withOrgContext(organizationId, () => setAgentStatus(organizationId, task.agentId as string, 'IDLE', null)).catch(() => {});
    }, 4000);
  }
  return updated;
}

/**
 * Fase 3 — Terima / Minta revisi hasil subtask yang sudah DELIVERED.
 *
 * Siapa menekan: user manusia di Command Center, atas nama atasan
 * (pemberi subtask). Agent atasan TIDAK menilai lewat AI di Fase 3.
 * Terima otomatis (autoAcceptExpiredDeliveries, tick rutinitas 1 menit)
 * adalah jalur kedua: subtask DELIVERED yang sudah lewat deliveredAt +
 * 3 menit tanpa revisi diterima otomatis dengan penanda auto.
 *
 * Terima: subtask kembali COMPLETED (penanda penerimaan: acceptedAt +
 * acceptedByUserId digabung ke resultPayload, event `accepted`) +
 * AgentMessage atasan→pelaksana + notifikasi TASK_ACCEPTED (tag
 * receiverAgentId = pelaksana) + maybeCompleteParent (induk boleh lanjut).
 *
 * Minta revisi: subtask kembali QUEUED + catatan revisi (wajib) disimpan
 * di inputPayload.revisionNotes[] (+ revisionCount) + AgentMessage +
 * notifikasi TASK_REVISION_REQUESTED + di-enqueue supaya scheduler
 * mengerjakannya ulang. Penanganan attempts: direset ke 0 (budget fresh
 * untuk pengerjaan revisi — subtask yang tadinya selesai di percobaan ke-3
 * tidak langsung FAILED bila pengerjaan revisinya gagal sekali);
 * revisionCount di inputPayload menjadi jejak audit jumlah revisi.
 * resultPayload DIBERSIHKAN (P0-3: penanda toolExecuted lama tidak boleh
 * membuat scheduler melewati tool saat pengerjaan ulang) dan
 * deliveredAt/deliveredToAgentId/completedAt dikosongkan — penyerahan
 * berikutnya mengisi ulang semuanya.
 */
export async function reviewTaskResult(
  organizationId: string,
  taskId: string,
  userId: string,
  input: { accept: boolean; note?: string; reviewerName?: string },
) {
  const task = await prisma.agentTask.findFirst({
    where: { id: taskId, organizationId },
    include: {
      agent: { select: { id: true, name: true } },
      parent: { select: { id: true, title: true } },
    },
  });
  if (!task) throw new Error('Tugas tidak ditemukan.');
  if (task.status !== 'DELIVERED') {
    throw new Error('Hanya hasil yang sudah diserahkan (DELIVERED) yang bisa dikonfirmasi.');
  }
  const executorId: string | null = task.agentId;
  const superiorId: string | null = task.deliveredToAgentId ?? task.assignedByAgentId ?? null;
  const executorName = task.agent?.name ?? 'Agent';
  const reviewer = (input.reviewerName ?? '').trim() || 'Pengguna';
  const notify = async (type: string, title: string, message: string) => {
    await publishAgentEvent(organizationId, 'notification.created', {
      type, title, message, taskId: task.id, receiverAgentId: executorId ?? undefined,
    });
  };
  const tellExecutor = async (content: string) => {
    if (!executorId || !superiorId) return;
    await prisma.agentMessage.create({
      data: {
        organizationId,
        conversationId: `dlv-${task.id}`,
        senderAgentId: superiorId,
        receiverAgentId: executorId,
        taskId: task.id,
        content,
      },
    });
  };

  if (input.accept) {
    let rp: Record<string, any> = {};
    try {
      rp = JSON.parse(task.resultPayload || '{}');
      if (typeof rp !== 'object' || rp === null) rp = {};
    } catch {
      rp = {};
    }
    rp.acceptedAt = new Date().toISOString();
    rp.acceptedByUserId = userId;
    const updated = await setTask(
      organizationId,
      task.id,
      { status: 'COMPLETED', resultPayload: JSON.stringify(rp) },
      'accepted',
      `${reviewer} menerima hasil "${task.title}" dari ${executorName}.`,
    );
    await tellExecutor(`${reviewer} (atas nama atasan) menerima hasil "${task.title}" dari ${executorName}.`);
    await notify('TASK_ACCEPTED', 'Hasil diterima', `${executorName}: ${task.title}`);
    await maybeCompleteParent(organizationId, task.parentTaskId);
    // Fase 4 — hasil diterima: pengantaran selesai, pelaksana kembali
    // ke mejanya sendiri (tidak menunggu endsAt sesi 3 menit).
    if (executorId) {
      await endDeliverySession(prisma as unknown as TenantPrismaClient, executorId);
    }
    return updated;
  }

  const note = String(input.note || '').trim();
  if (!note) throw new Error('Catatan revisi wajib diisi.');
  let ip: Record<string, any> = {};
  try {
    ip = JSON.parse(task.inputPayload || '{}');
    if (typeof ip !== 'object' || ip === null) ip = {};
  } catch {
    ip = {};
  }
  const notes = Array.isArray(ip.revisionNotes) ? ip.revisionNotes : [];
  notes.push({ note, at: new Date().toISOString(), by: userId, byName: reviewer });
  ip.revisionNotes = notes;
  ip.revisionCount = notes.length;
  const updated = await setTask(
    organizationId,
    task.id,
    {
      status: 'QUEUED', progress: 0, errorMessage: null,
      attempts: 0, resultPayload: null,
      deliveredAt: null, deliveredToAgentId: null, completedAt: null,
      inputPayload: JSON.stringify(ip),
    },
    'revision_requested',
    `${reviewer} meminta revisi "${task.title}" — ${note}`,
  );
  await tellExecutor(`Minta revisi "${task.title}": ${note}`);
  await notify('TASK_REVISION_REQUESTED', 'Minta revisi', `${executorName}: ${task.title} — ${note}`);
  await enqueueTask(organizationId, task.id);
  // Fase 4 — minta revisi: pengantaran selesai (pelaksana kembali ke
  // mejanya untuk mengerjakan revisi); penyerahan berikutnya memulai
  // sesi pengantaran baru.
  if (executorId) {
    await endDeliverySession(prisma as unknown as TenantPrismaClient, executorId);
  }
  return updated;
}

/**
 * Terima otomatis hasil subtask (keputusan user 2026-12-10): subtask
 * DELIVERED yang sudah lewat `deliveredAt` + AUTO_ACCEPT_AFTER_MINUTES
 * (3 menit — sama dengan durasi sesi pengantaran DELIVERY_DURATION_
 * MINUTES) dan belum diputuskan user (Terima/Minta revisi manual)
 * DITERIMA OTOMATIS — kembali COMPLETED + acceptedAt tercatat +
 * parent lanjut via maybeCompleteParent (rantai naik seperti biasa).
 *
 * KEPUTUSAN PEMICU: memakai `deliveredAt` + 3 menit, BUKAN berakhirnya
 * sesi Delivering. Alasannya: pengantaran yang DITUNDA (atasan tidak di
 * meja, tanpa sesi — jendela coba-ulang 30 menit) pun tidak boleh macet
 * menunggu Terima; sesi antar hanya pelengkap visual, bukan syarat
 * penerimaan. Untuk kasus normal (sesi mulai langsung saat DELIVERED),
 * deliveredAt + 3 menit = saat sesi berakhir (±1 menit tick).
 *
 * KEAMANAN RACE: klaim atomik `updateMany` dengan guard
 * status='DELIVERED' — Terima/Minta revisi manual yang menang race
 * membuat klaim gagal (count 0) dan sweep skip. Sebaliknya, review
 * manual yang SUDAH membaca baris DELIVERED sebelum klaim sweep masih
 * bisa menulis event 'accepted' kedua dalam jendela sub-detik; state
 * akhir tetap sama (COMPLETED sekali; maybeCompleteParent idempotent
 * karena induk sudah bukan WAITING_SUBTASKS di panggilan kedua) —
 * hanya jejak event/notifikasi ganda yang mungkin muncul. Jendela ini
 * <1 detik per tick 1 menit, jadi diterima sebagai risiko kecil.
 *
 * Penanda auto: event `accepted` membawa payload { auto: true,
 * acceptedBy: 'auto' } + `resultPayload.acceptedBy = 'auto'` (tanpa
 * kolom baru) + pesan "diterima otomatis" — supaya jejak di tab Rantai
 * Tugas jelas berbeda dari Terima manual.
 *
 * Dipanggil tick rutinitas 1 menit (scripts/kantor-routine-scheduler.ts,
 * cron kantor-routine-scheduler) per tenant ACTIVE — dan HANYA di sana,
 * supaya satu penjadwalan yang mengatur. TIDAK PERNAH melempar untuk
 * satu subtask (kegagalan per subtask dicatat + skip, sweep lanjut).
 */
export const AUTO_ACCEPT_AFTER_MINUTES = DELIVERY_DURATION_MINUTES;

export async function autoAcceptExpiredDeliveries(
  organizationId: string,
  now: Date = new Date(),
): Promise<{ checked: number; accepted: number; skipped: number }> {
  const cutoff = new Date(now.getTime() - AUTO_ACCEPT_AFTER_MINUTES * 60 * 1000);
  const candidates = await prisma.agentTask.findMany({
    where: {
      organizationId,
      status: 'DELIVERED',
      parentTaskId: { not: null },
      deliveredAt: { lte: cutoff },
    },
    select: {
      id: true, title: true, agentId: true, parentTaskId: true,
      deliveredToAgentId: true, assignedByAgentId: true,
      resultPayload: true, deliveredAt: true,
    },
    orderBy: { deliveredAt: 'asc' },
  });
  let accepted = 0;
  let skipped = 0;
  for (const t of candidates) {
    try {
      if (await autoAcceptOneDeliveredTask(organizationId, t)) accepted += 1;
      else skipped += 1;
    } catch (e) {
      skipped += 1;
      console.error(`[auto-accept] ${t.id}: gagal — ${(e as Error).message}`);
    }
  }
  return { checked: candidates.length, accepted, skipped };
}

async function autoAcceptOneDeliveredTask(
  organizationId: string,
  task: {
    id: string; title: string; agentId: string | null; parentTaskId: string | null;
    deliveredToAgentId: string | null; assignedByAgentId: string | null;
    resultPayload: string | null;
  },
): Promise<boolean> {
  const executor = task.agentId
    ? await prisma.agent.findUnique({ where: { id: task.agentId }, select: { name: true } })
    : null;
  const executorName = executor?.name ?? 'Agent';
  let rp: Record<string, any> = {};
  try {
    rp = JSON.parse(task.resultPayload || '{}');
    if (typeof rp !== 'object' || rp === null) rp = {};
  } catch {
    rp = {};
  }
  rp.acceptedAt = new Date().toISOString();
  rp.acceptedBy = 'auto';
  // Klaim atomik — lihat komentar di autoAcceptExpiredDeliveries.
  const claimed = await prisma.agentTask.updateMany({
    where: { id: task.id, organizationId, status: 'DELIVERED' },
    data: { status: 'COMPLETED', resultPayload: JSON.stringify(rp) },
  });
  if (claimed.count === 0) return false;
  await addEvent(
    organizationId,
    task.id,
    'accepted',
    `Hasil "${task.title}" dari ${executorName} diterima otomatis — sesi antar selesai tanpa revisi.`,
    { auto: true, acceptedBy: 'auto' },
  );
  await publishAgentEvent(organizationId, 'task.progress', {
    taskId: task.id, status: 'COMPLETED', progress: 100,
  });
  const superiorId = task.deliveredToAgentId ?? task.assignedByAgentId ?? null;
  if (task.agentId && superiorId) {
    await prisma.agentMessage.create({
      data: {
        organizationId,
        conversationId: `dlv-${task.id}`,
        senderAgentId: superiorId,
        receiverAgentId: task.agentId,
        taskId: task.id,
        content: `Hasil "${task.title}" dari ${executorName} diterima otomatis (sesi antar selesai, tanpa revisi).`,
      },
    });
  }
  await publishAgentEvent(organizationId, 'notification.created', {
    type: 'TASK_ACCEPTED', title: 'Hasil diterima otomatis',
    message: `${executorName}: ${task.title}`,
    taskId: task.id, receiverAgentId: task.agentId ?? undefined,
  });
  await maybeCompleteParent(organizationId, task.parentTaskId, { deferExecution: true });
  if (task.agentId) {
    await endDeliverySession(prisma as unknown as TenantPrismaClient, task.agentId);
  }
  return true;
}

/**
 * Drain tugas QUEUED yang macet — pelengkap wajib auto-accept
 * (ditemukan 2026-12-10 saat rantai user 15:44 diperiksa: 2 subtask Eko
 * diterima otomatis 15:59, tapi finalize induk Citra tetap QUEUED
 * 10+ menit dan rantai tidak menutup).
 *
 * AKAR MASALAH: `enqueueTask` hanya memicu worker lewat `setImmediate`
 * di PROSES PEMANGGIL. Tick rutinitas (`kantor-routine-scheduler.ts`)
 * adalah proses tsx berumur pendek yang diakhiri `process.exit(0)` —
 * setImmediate yang dijadwalkan `maybeCompleteParent` (finalize induk
 * diantrekan ulang) GUGUR bersama proses, jadi finalize tidak pernah
 * dieksekusi. Server tidak punya poller antrean periodik; worker hanya
 * jalan bila dipicu dari dalam proses server (API) — tugas yang
 * diantrekan dari proses tick tidak pernah disentuh.
 *
 * PERBAIKAN: tick, setelah sweep auto-accept, memanggil fungsi ini —
 * mengeksekusi langsung (await) tugas QUEUED yang sudah macet, jadi
 * tidak bergantung pada setImmediate proses berumur pendek.
 *
 * BATASAN (supaya tick TIDAK berubah menjadi worker umum):
 * - Hanya tugas QUEUED yang `updatedAt`-nya sudah lebih dari
 *   STUCK_QUEUED_MINUTES (2 menit) — tugas segar adalah urusan server
 *   (setImmediate-nya jalan dalam hitungan detik); yang sudah >2 menit
 *   QUEUED pasti macet (server pasti sudah mengklaimnya bila bisa).
 * - Maks `maxTasks` (3) per tick — satu finalize ≈ satu panggilan AI,
 *   jadi tick tidak tertahan lama; sisa macet dikerjakan tick berikut.
 * - Klaim tetap atomik di processQueueInner (QUEUED→RUNNING via
 *   updateMany) + cek agent sibuk — dua proses tidak mengeksekusi
 *   tugas yang sama; bila tidak ada yang bisa diklaim, berhenti.
 * - `opts.skipFinalize`: tick 1 menit MEMINTA ini (true) — finalize
 *   induk butuh sintesis AI (±30–90 dtk) dan proses tick terbukti bisa
 *   mati di tengah eksekusi panjang (finalize Citra 2026-12-10 15:59
 *   yatim RUNNING setelah tick 16:12 mengklaimnya); finalize HANYA
 *   dieksekusi server (interval drain di instrumentation.ts, proses
 *   berumur panjang) atau pemicu dalam proses server. Tugas finalize
 *   yang macet tetap terhitung "ada" tapi tidak disentuh tick.
 * - TIDAK PERNAH melempar (kegagalan satu tugas dicatat + berhenti,
 *   tick lanjut).
 */
export const STUCK_QUEUED_MINUTES = 2;

export async function drainStuckQueuedTasks(
  organizationId: string,
  now: Date = new Date(),
  maxTasks = 3,
  opts: { skipFinalize?: boolean } = {},
): Promise<{ processed: number }> {
  return withOrgContext(organizationId, async () => {
    const staleBefore = new Date(now.getTime() - STUCK_QUEUED_MINUTES * 60 * 1000);
    let processed = 0;
    for (let i = 0; i < maxTasks; i++) {
      // Kandidat macet (bila skipFinalize: lewati tugas finalize —
      // lihat penjelasan di bawah, dan di processQueueInner).
      const stuckList = await prisma.agentTask.findMany({
        where: { organizationId, status: 'QUEUED', updatedAt: { lte: staleBefore } },
        orderBy: { updatedAt: 'asc' },
        select: { id: true, title: true, inputPayload: true },
        take: maxTasks + 2,
      });
      const stuck = opts.skipFinalize
        ? stuckList.find((t) => !isFinalizePayload(t.inputPayload))
        : stuckList[0];
      if (!stuck) break;
      const before = await prisma.agentTask.count({ where: { organizationId, status: 'QUEUED' } });
      try {
        await processQueueInner(organizationId, { excludeFinalize: opts.skipFinalize === true });
      } catch (e) {
        console.error(`[queue-drain] ${stuck.id}: gagal — ${(e as Error).message}`);
        break;
      }
      const after = await prisma.agentTask.count({ where: { organizationId, status: 'QUEUED' } });
      if (after >= before) break; // tidak ada yang bisa diklaim (agent sibuk) — jangan putar
      processed += 1;
    }
    return { processed };
  });
}

/**
 * Drain antrean macet untuk SEMUA tenant ACTIVE — dipakai interval
 * drain server (instrumentation.ts). Daftar tenant dibaca dari master
 * DI SINI (bukan di instrumentation.ts): import langsung
 * `@/lib/tenant/master` dari instrumentation.ts membuat build gagal
 * (webpack: `lib/tenant/env.ts` butuh `fs`/`path` di bundle
 * instrumentation) — sedangkan scheduler.ts sudah mengimpor master
 * dan terbukti lolos build.
 */
export async function drainAllStuckQueuedTasks(
  now: Date = new Date(),
  maxTasks = 3,
): Promise<{ tenants: number; processed: number }> {
  let tenants: Array<{ id: string }> = [];
  try {
    tenants = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      select: { id: true },
    });
  } catch (e) {
    console.error(`[queue-drain] daftar tenant tidak bisa dibaca — ${(e as Error).message}`);
    return { tenants: 0, processed: 0 };
  }
  let processed = 0;
  for (const t of tenants) {
    try {
      // Pulihkan dulu tugas RUNNING yatim (proses pelaksana mati di tengah
      // eksekusi — mis. tick mati saat finalize) supaya bisa diantrekan
      // ulang dan dikerjakan drain di bawah; tanpa ini tugas yatim hanya
      // pulih saat server restart (orphan sweep).
      const recovered = await recoverStaleRunningTasksForOrg(t.id, now, STALE_RUNNING_MINUTES);
      if (recovered > 0) {
        console.log(`[agents] queue-drain server: ${recovered} tugas RUNNING yatim diantrekan ulang (org ${t.id})`);
      }
      const r = await drainStuckQueuedTasks(t.id, now, maxTasks);
      if (r.processed > 0) {
        console.log(`[agents] queue-drain server: ${r.processed} tugas macet dijalankan (org ${t.id})`);
      }
      processed += r.processed;
    } catch (e) {
      console.error(`[agents] queue-drain server gagal (org ${t.id}): ${(e as Error).message}`);
    }
  }
  return { tenants: tenants.length, processed };
}

/**
 * Ambang tugas RUNNING dianggap yatim (menit). Eksekusi tugas normal
 * (termasuk finalize AI) selesai dalam ~1–3 menit; 10 menit berarti
 * proses pelaksananya pasti sudah mati (tick diakhiri process.exit(0)
 * / crash) — aman diantrekan ulang tanpa risiko eksekusi ganda.
 */
export const STALE_RUNNING_MINUTES = 10;

/**
 * Pulihkan tugas RUNNING yatim di SEMUA tenant ACTIVE — dipakai interval
 * drain server (proses berumur panjang). Tugas RUNNING yang `updatedAt`-
 * nya sudah lebih dari STALE_RUNNING_MINUTES diantrekan ulang (QUEUED)
 * + agent dikembalikan IDLE, supaya drain mengeksekusi ulangnya.
 * TIDAK PERNAH melempar (kegagalan per tenant dicatat + lanjut).
 */
export async function recoverStaleRunningTasks(
  now: Date = new Date(),
  staleMinutes: number = STALE_RUNNING_MINUTES,
): Promise<{ tenants: number; recovered: number }> {
  let tenants: Array<{ id: string }> = [];
  try {
    tenants = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      select: { id: true },
    });
  } catch (e) {
    console.error(`[queue-drain] daftar tenant tidak bisa dibaca — ${(e as Error).message}`);
    return { tenants: 0, recovered: 0 };
  }
  let recovered = 0;
  for (const t of tenants) {
    try {
      recovered += await recoverStaleRunningTasksForOrg(t.id, now, staleMinutes);
    } catch (e) {
      console.error(`[agents] recover stale RUNNING gagal (org ${t.id}): ${(e as Error).message}`);
    }
  }
  return { tenants: tenants.length, recovered };
}

async function recoverStaleRunningTasksForOrg(
  organizationId: string,
  now: Date,
  staleMinutes: number,
): Promise<number> {
  return withOrgContext(organizationId, async () => {
    const staleBefore = new Date(now.getTime() - staleMinutes * 60 * 1000);
    const stale = await prisma.agentTask.findMany({
      where: { organizationId, status: 'RUNNING', updatedAt: { lte: staleBefore } },
      select: { id: true, title: true, agentId: true },
    });
    for (const t of stale) {
      await prisma.agentTask.update({
        where: { id: t.id },
        data: { status: 'QUEUED', errorMessage: null },
      });
      await addEvent(
        organizationId, t.id, 'queued',
        `Tugas yatim RUNNING >${staleMinutes} menit (proses pelaksana terhenti) — diantrekan ulang.`,
      );
      if (t.agentId) {
        await prisma.agent.updateMany({
          where: { id: t.agentId, currentTaskId: t.id },
          data: { currentStatus: 'IDLE', currentTaskId: null },
        });
        await prisma.agentActivity.updateMany({
          where: { agentId: t.agentId, activityType: 'EXECUTING_TASK', endedAt: null },
          data: { endedAt: now },
        });
      }
    }
    return stale.length;
  });
}

/**
 * Apakah inputPayload tugas ini menandai cabang finalize
 * (maybeCompleteParent: `finalize: true`)? Dipakai drain untuk
 * memilah tugas finalize dari tugas biasa.
 */
function isFinalizePayload(inputPayload: string | null): boolean {
  try {
    return JSON.parse(inputPayload || '{}')?.finalize === true;
  } catch {
    return false;
  }
}

/** Kedalaman tugas dalam rantai delegasi (0 = tugas mandiri / induk akar). */
export async function getTaskDepth(organizationId: string, taskId: string): Promise<number> {
  let depth = 0;
  let cur: string = taskId;
  for (let i = 0; i < 5; i++) {
    const t: { parentTaskId: string | null } | null = await prisma.agentTask.findFirst({
      where: { id: cur, organizationId },
      select: { parentTaskId: true },
    });
    if (!t?.parentTaskId) break;
    depth += 1;
    cur = t.parentTaskId;
  }
  return depth;
}

/**
 * Fase 2 — delegasi manual dari Command Center: user meminta agent
 * pelaksana sebuah tugas mendelegasikan (bagian) tugasnya ke bawahan
 * langsungnya. Aturan yang ditegakkan di sini SAMA dengan tool
 * `delegasi_tugas`: target HARUS bawahan langsung agent pelaksana
 * (reportsToId target == agentId tugas), kedalaman maks 3, dan tugas
 * induk yang sudah final (COMPLETED/FAILED/CANCELLED) tidak bisa
 * didelegasikan lagi (subtask baru tidak akan pernah ditunggu induk
 * yang sudah selesai — pengguna harus membuat tugas baru).
 */
export async function delegateToSubordinate(
  organizationId: string,
  taskId: string,
  input: { agentId?: string; agentName?: string; title: string; description?: string },
) {
  const task = await prisma.agentTask.findFirst({ where: { id: taskId, organizationId } });
  if (!task) throw new Error('Tugas tidak ditemukan.');
  if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(task.status)) {
    throw new Error('Tugas sudah final — tidak bisa didelegasikan lagi.');
  }
  if (!task.agentId) throw new Error('Tugas ini tidak punya agent pelaksana.');
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Judul subtask wajib diisi.');
  const target = input.agentId
    ? await prisma.agent.findFirst({ where: { id: input.agentId, organizationId } })
    : await prisma.agent.findFirst({
        where: {
          organizationId,
          name: { equals: String(input.agentName || ''), mode: 'insensitive' },
        },
      });
  if (!target || !target.isEnabled) {
    throw new Error(`Agent "${input.agentName ?? input.agentId}" tidak ditemukan / nonaktif.`);
  }
  const targetReportsToId =
    (target as unknown as { reportsToId?: string | null }).reportsToId ?? null;
  if (targetReportsToId !== task.agentId) {
    throw new Error(
      `Agent "${target.name}" bukan bawahan langsung pelaksana tugas ini — delegasi hanya boleh ke bawahan langsung.`,
    );
  }
  const depth = await getTaskDepth(organizationId, taskId);
  if (depth + 1 > 3) throw new Error('Batas kedalaman delegasi tercapai (maks 3).');
  const delegator = await prisma.agent.findUnique({
    where: { id: task.agentId },
    select: { name: true },
  });
  // Perbaikan bug 2026-12-10: subtask HARUS mewarisi useAi (+ format
  // laporan + command) dari induk. Tanpanya worker mengeksekusi subtask
  // dengan useAi=false + toolKey null dan langsung FAILED permanen
  // ("Tidak ada tool yang cocok..."). Bug ini tidak pernah teruji
  // sebelumnya karena skrip uji memakai blocker + set status manual,
  // bukan eksekusi worker. Bila induk tidak membawa useAi (tugas lama),
  // default true — delegasi hanya terjadi di alur AI.
  let parentPayload: Record<string, any> = {};
  try {
    parentPayload = JSON.parse(task.inputPayload || '{}');
    if (typeof parentPayload !== 'object' || parentPayload === null) parentPayload = {};
  } catch {
    parentPayload = {};
  }
  const subUseAi = typeof parentPayload.useAi === 'boolean' ? parentPayload.useAi : true;
  const subReportFormat = typeof parentPayload.reportFormat === 'string' ? parentPayload.reportFormat : undefined;
  const sub = await prisma.agentTask.create({
    data: {
      organizationId,
      title,
      description: input.description || `Didelegasikan oleh ${delegator?.name ?? 'agent'} lewat Command Center`,
      agentId: target.id,
      priority: 'NORMAL',
      status: 'QUEUED',
      parentTaskId: task.id,
      assignedByAgentId: task.agentId,
      inputPayload: JSON.stringify({
        delegatedBy: delegator?.name ?? '',
        depth: depth + 1,
        delegatedVia: 'command-center',
        useAi: subUseAi,
        ...(subReportFormat ? { reportFormat: subReportFormat } : {}),
        command: title,
      }),
    },
  });
  await prisma.agentMessage.create({
    data: {
      organizationId,
      conversationId: `dlg-${task.id}`,
      senderAgentId: task.agentId,
      receiverAgentId: target.id,
      taskId: sub.id,
      content: `${delegator?.name ?? 'Agent'} → ${target.name}: ${title}`,
    },
  });
  await addEvent(organizationId, task.id, 'progress', `Mendelegasikan "${title}" ke ${target.name}.`);
  await enqueueTask(organizationId, sub.id);
  return sub;
}

/**
 * Pemecahan otomatis (perbaikan bug 2026-12-10): SEBELUM agent mengerjakan
 * apa pun, bila ia punya bawahan langsung, minta AI memecah perintah
 * menjadi subtask dan buat subtask itu lewat delegateToSubordinate.
 *
 * Latar: delegasi sebelumnya HANYA terjadi bila planWithAI kebetulan
 * memilih tool delegasi_tugas — untuk perintah dokumen (toolKey null)
 * scheduler jatuh ke jalur susun-dokumen langsung dan Aria menyelesaikan
 * sendiri, walau hierarki sudah diatur (tugas cmxh7gnez000h523jqc53771b).
 *
 * Aturan:
 * - Tanpa bawahan langsung -> { created: [], reason: 'no-reports' },
 *   tanpa penanda (hierarki bisa berubah sebelum percobaan berikut).
 * - Sudah pernah dipecah (penanda decomposition) atau sudah punya anak
 *   (percobaan revisi) -> dilewati, tanpa panggilan AI lagi.
 * - AI tidak tersedia / jawaban tidak bisa diparse -> created [], pemanggil
 *   lanjut eksekusi biasa (fail-open: agent mengerjakan sendiri).
 * - AI menilai tidak bisa dipecah (0 subtask) -> penanda 'none', pemanggil
 *   lanjut eksekusi biasa; percobaan berikut tidak memanggil AI lagi.
 * - Assignee HARUS bawahan langsung (cocok nama, case-insensitive) dan
 *   maks 5 subtask; yang tidak cocok dilewati. delegateToSubordinate
 *   menegakkan lagi (bawahan langsung + kedalaman maks 3) per subtask —
 *   kegagalan satu subtask tidak menggagalkan yang lain.
 * - Bila >= 1 subtask terbentuk, penanda decomposition { at, subtaskIds }
 *   disimpan di inputPayload supaya percobaan ulang (retry/revisi) tidak
 *   membuat subtask ganda, dan maybeCompleteParent tahu induk ini menunda
 *   sintesisnya ke cabang finalize.
 *
 * Mengembalikan daftar subtask yang terbentuk + daftar bawahan langsung
 * (dipakai pemanggil untuk memperkaya prompt planWithAI).
 * TIDAK PERNAH melempar (kecuali DB tidak terjangkau — itu sudah fatal
 * bagi executeTask sendiri).
 */
export async function tryDecomposeTask(
  organizationId: string,
  taskId: string,
  agent: { id: string; name: string; role: string; tools?: string | null; systemInstructions?: string | null },
  command: string,
  opts?: { decomposer?: typeof decomposeTaskWithAI },
): Promise<{
  created: string[];
  reason: 'delegated' | 'not-decomposable' | 'no-reports' | 'no-ai' | 'already-decomposed' | 'has-subtasks' | 'all-failed' | 'depth-limit';
  directReports: DirectReportInfo[];
}> {
  const empty: DirectReportInfo[] = [];
  const task = await prisma.agentTask.findUnique({
    where: { id: taskId },
    select: { inputPayload: true, organizationId: true },
  });
  if (!task || task.organizationId !== organizationId) {
    return { created: [], reason: 'no-ai', directReports: empty };
  }
  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(task.inputPayload || '{}');
    if (typeof payload !== 'object' || payload === null) payload = {};
  } catch {
    payload = {};
  }
  if (payload.decomposition && typeof payload.decomposition === 'object') {
    return { created: [], reason: 'already-decomposed', directReports: empty };
  }
  const existingChildren = await prisma.agentTask.count({
    where: { organizationId, parentTaskId: taskId },
  });
  if (existingChildren > 0) {
    return { created: [], reason: 'has-subtasks', directReports: empty };
  }
  const reports = await getDirectReports(organizationId, agent.id);
  if (reports.length === 0) {
    return { created: [], reason: 'no-reports', directReports: empty };
  }
  // Perkaya dengan nama divisi (best-effort; skema legacy tidak punya
  // departmentId — gagal baca = lanjut tanpa nama divisi). Cast any:
  // proxy `prisma` diketik PrismaClient legacy yang tidak kenal relasi
  // department (hanya ada di skema tenant).
  let deptNameByAgentId = new Map<string, string>();
  try {
    const rows = await (prisma as any).agent.findMany({
      where: { id: { in: reports.map((r) => r.id) } },
      select: { id: true, department: { select: { name: true } } },
    });
    for (const row of rows as any[]) {
      if (row?.department?.name) deptNameByAgentId.set(row.id, row.department.name);
    }
  } catch {
    deptNameByAgentId = new Map();
  }
  const directReports: DirectReportInfo[] = reports.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    departmentName: deptNameByAgentId.get(r.id) ?? null,
  }));
  // Batas kedalaman: tugas di kedalaman 3 tidak bisa mendelegasikan lagi
  // (delegateToSubordinate akan menolak) — jangan buang panggilan AI.
  const depth = await getTaskDepth(organizationId, taskId);
  if (depth >= 3) {
    return { created: [], reason: 'depth-limit', directReports };
  }
  const agentProfile = buildAgentProfile(agent, organizationId);
  const decomposer = opts?.decomposer ?? decomposeTaskWithAI;
  const result: DecomposeResult | null = await decomposer(command, agentProfile, directReports);
  if (!result || !Array.isArray(result.subtasks) || result.subtasks.length === 0) {
    // AI tidak tersedia (null) atau menilai tidak bisa dipecah ([]):
    // tandai hanya bila AI menjawab (bukan null) supaya percobaan
    // berikut tidak memanggil AI lagi untuk perintah yang sama; bila
    // AI null (gangguan sesaat), jangan tandai — retry boleh mencoba lagi.
    if (result) {
      // Simpan reasoning AI di penanda: bila mode 'none', alasan inilah
      // yang menjelaskan KENAPA AI menilai tugas tak bisa dipecah
      // (penting untuk diagnosis — 2026-12-10: E2E pertama mendapat
      // 'none' tanpa jejak alasan, ternyata fixture tidak punya bawahan
      // divisi IT).
      const next = { ...payload, decomposition: { at: new Date().toISOString(), mode: 'none' as const, subtaskIds: [] as string[], reasoning: result.reasoning ?? '' } };
      await prisma.agentTask.update({ where: { id: taskId }, data: { inputPayload: JSON.stringify(next) } });
      return { created: [], reason: 'not-decomposable', directReports };
    }
    return { created: [], reason: 'no-ai', directReports };
  }
  const byName = new Map(directReports.map((r) => [r.name.trim().toLowerCase(), r]));
  const created: string[] = [];
  for (const sub of result.subtasks.slice(0, 5)) {
    const target = byName.get((sub.assigneeName || '').trim().toLowerCase());
    if (!target) continue;
    const title = (sub.title || '').trim();
    if (!title) continue;
    try {
      const createdSub = await delegateToSubordinate(organizationId, taskId, {
        agentId: target.id,
        title,
        description: (sub.description || '').trim() || `Bagian dari: ${command}`,
      });
      created.push(createdSub.id);
    } catch (e: any) {
      // Satu subtask gagal (mis. batas kedalaman) tidak menggagalkan
      // yang lain — dicatat sebagai event supaya terlihat di jejak.
      await addEvent(organizationId, taskId, 'progress', `Subtask "${title}" untuk ${target.name} gagal dibuat: ${String(e?.message ?? e).slice(0, 160)}`).catch(() => undefined);
    }
  }
  const next = {
    ...payload,
    decomposition: { at: new Date().toISOString(), mode: 'auto' as const, subtaskIds: created, reasoning: result.reasoning ?? '' },
  };
  await prisma.agentTask.update({ where: { id: taskId }, data: { inputPayload: JSON.stringify(next) } });
  if (created.length > 0) {
    await addEvent(
      organizationId,
      taskId,
      'decomposed',
      `${agent.name} memecah tugas menjadi ${created.length} subtask untuk bawahan langsung.`,
      { subtaskIds: created },
    );
    return { created, reason: 'delegated', directReports };
  }
  return { created, reason: 'all-failed', directReports };
}

/** Masukkan tugas ke antrean dan picu worker. */
export async function enqueueTask(
  organizationId: string,
  taskId: string,
  opts: { trigger?: boolean } = {},
) {
  await addEvent(organizationId, taskId, 'queued', 'Tugas masuk antrean.');
  // Picu pemrosesan async (tidak menahan request HTTP — Master Prompt §7).
  // trigger:false = HANYA antrekan, jangan jalankan worker di proses ini —
  // dipakai pemanggil dari proses berumur pendek (sweep auto-accept di tick
  // 1 menit): setImmediate worker yang sempat mengklaim lalu mati bersama
  // process.exit(0) meninggalkan tugas yatim RUNNING (finalize induk
  // 2026-12-10). Tugasnya tetap QUEUED dan dikerjakan interval drain
  // server (proses berumur panjang).
  if (opts.trigger !== false) {
    setImmediate(() => void processQueue(organizationId).catch((e) => console.error('[agents] queue error:', e)));
  }
}

/**
 * Kode tenant untuk satu organizationId (id mirror org == tenant.id di
 * master). null untuk org legacy (tetap jalan seperti semula) atau bila
 * tenant tidak ACTIVE / master tidak terjangkau (fallback aman).
 */
async function resolveTenantCode(organizationId: string): Promise<string | null> {
  try {
    const t = await masterPrisma.tenant.findUnique({
      where: { id: organizationId },
      select: { tenantCode: true, tenantStatus: true },
    });
    return t && t.tenantStatus === 'ACTIVE' ? t.tenantCode : null;
  } catch {
    return null;
  }
}

/**
 * Jalankan `fn` dalam konteks tenant org ini bila org adalah tenant
 * ACTIVE; org legacy jalan langsung seperti semula.
 */
async function withOrgContext<T>(organizationId: string, fn: () => T): Promise<T> {
  const code = await resolveTenantCode(organizationId);
  if (code) {
    // Proxy `prisma` fail-closed: client tenant HARUS sudah di-resolve
    // (cache) sebelum runWithTenant, kalau tidak setiap query melempar
    // "tenant client belum di-resolve". Di jalur request ini sudah terjadi
    // lewat requireAuth; di jalur server-start (sweep) belum — resolve di sini.
    await getTenantClientForCode(code);
    return runWithTenant(code, fn);
  }
  return fn();
}

async function processQueue(organizationId: string) {
  // setImmediate berjalan di luar konteks request/ALS mana pun, jadi
  // proxy `prisma` di sini jatuh ke legacy — tugas tenant tidak pernah
  // ditemukan dan macet di QUEUED (P0-11). Bungkus eksekusi dalam
  // konteks tenant bila org ini tenant ACTIVE; org legacy tidak berubah.
  // Pembungkus ada di sini (bukan di enqueueTask) supaya SEMUA pemicu —
  // termasuk setImmediate lanjutan di finally processQueueInner —
  // ikut terbungkus.
  return withOrgContext(organizationId, () => processQueueInner(organizationId));
}

async function processQueueInner(
  organizationId: string,
  opts: { excludeFinalize?: boolean } = {},
) {
  // Ambil kandidat QUEUED (maks 10, prioritas tertinggi dulu) lalu klaim
  // yang pertama yang BISA jalan.
  //
  // Perbaikan 2026-12-10 (ditemukan saat uji decompose): sebelumnya hanya
  // melihat QUEUED PERTAMA — bila agentnya sudah dihapus (task.agent
  // null) atau sedang sibuk, worker langsung return dan SELURUH antrean
  // org macet selamanya. Terbukti: 5 subtask yatim dari agent uji yang
  // dihapus memblokir antrean WOORK 12 menit (root E2E tidak pernah
  // diklaim). Tugas yang agentnya tidak ada tidak akan pernah bisa jalan
  // -> CANCELLED dengan jejak jujur; tugas agent sibuk dilewati dan
  // kandidat berikutnya dicoba.
  //
  // excludeFinalize (hanya dipakai drain tick 1 menit): lewati tugas
  // cabang finalize — sintesis AI-nya panjang dan proses tick bisa mati
  // di tengah eksekusi (finalize Citra yatim RUNNING 2026-12-10);
  // finalize hanya dieksekusi server (interval drain instrumentation.ts)
  // atau pemicu dalam proses server.
  const candidates = await prisma.agentTask.findMany({
    where: { organizationId, status: 'QUEUED' },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    include: { agent: true },
    take: 10,
  });
  let task: (typeof candidates)[number] | null = null;
  for (const cand of candidates) {
    if (running.has(cand.id)) continue;
    // Drain tick: jangan eksekusi finalize (sintesis AI panjang).
    if (opts.excludeFinalize && isFinalizePayload(cand.inputPayload)) continue;
    if (!cand.agent) {
      await setTask(organizationId, cand.id, { status: 'CANCELLED' }, 'cancelled', 'Agent pelaksana tidak ditemukan (mungkin sudah dihapus) — tugas dibatalkan.');
      continue;
    }
    if (!cand.agent.isEnabled) {
      await setTask(organizationId, cand.id, { status: 'CANCELLED' }, 'cancelled', 'Agent nonaktif — tugas dibatalkan.');
      continue;
    }
    // agent sibuk? lewati kandidat ini, coba berikutnya
    const busy = await prisma.agentTask.count({
      where: { agentId: cand.agentId, status: 'RUNNING', id: { not: cand.id } },
    });
    if (busy > 0) continue;
    task = cand;
    break;
  }
  if (!task) return;

  // P0-5 — klaim atomik: hanya satu pemicu yang berhasil mengubah
  // QUEUED -> RUNNING (sekaligus menaikkan attempts). Bila count 0,
  // tugas sudah diklaim pihak lain — jangan eksekusi.
  const claimed = await prisma.agentTask.updateMany({
    where: { id: task.id, status: 'QUEUED' },
    data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) return;

  running.add(task.id);
  try {
    await executeTask(organizationId, task.id);
  } finally {
    running.delete(task.id);
    // lanjutkan antrean
    setImmediate(() => void processQueue(organizationId).catch(() => {}));
  }
}

async function executeTask(organizationId: string, taskId: string) {
  const task = await prisma.agentTask.findUnique({
    where: { id: taskId },
    include: { agent: true },
  });
  if (!task || !task.agent) return;
  const agent = task.agent;

  // P0-5 — entry-check: tugas harus sudah RUNNING karena sudah diklaim
  // secara atomik di processQueue. P0-2(a) — bila status bukan RUNNING
  // (mis. sudah CANCELLED di antara klaim dan eksekusi), langsung return
  // tanpa mengubah apa pun.
  if (task.status !== 'RUNNING') return;

  // P0-5 — attempts SUDAH dinaikkan saat klaim di processQueue; jangan
  // naikkan dua kali. `attempt` di sini = nomor percobaan saat ini.
  const attempt = task.attempts;
  await setTask(organizationId, taskId, {
    status: 'RUNNING', startedAt: task.startedAt ?? new Date(), progress: 5,
  }, 'started', `${agent.name} mulai mengerjakan (percobaan ${attempt}).`);
  await setAgentStatus(organizationId, agent.id, 'EXECUTING_TASK', taskId);
  await logActivity(organizationId, agent.id, 'EXECUTING_TASK', task.title);

  try {
    // --- butuh persetujuan di awal? ---
    if (task.requiresApproval) {
      await requestApproval(organizationId, task, agent, 'GENERAL', task.description || task.title);
      await setTask(organizationId, taskId, { status: 'WAITING_APPROVAL', progress: 15 }, 'waiting_approval', 'Menunggu persetujuan pengguna.');
      await setAgentStatus(organizationId, agent.id, 'WAITING_APPROVAL', taskId);
      return;
    }

    const payload = JSON.parse(task.inputPayload || '{}');
    const command: string = typeof payload.command === 'string' && payload.command.trim()
      ? payload.command
      : task.description || task.title;
    const useAi: boolean = payload.useAi === true;
    const agentProfile = buildAgentProfile(agent, organizationId);
    // Tool efektif: default dari intent (router kata kunci); bila AI
    // berhasil merencanakan, diganti hasil plan di bawah.
    let effectiveToolKey: string | null = payload.toolKey ?? null;
    let effectiveToolArgs: Record<string, any> = payload.toolArgs || {};
    // Cabang finalize (pemecahan otomatis): tugas ini diantrekan ulang
    // oleh maybeCompleteParent setelah semua subtask diterima — laporan
    // akhir disusun dari hasil subtask, BUKAN dari tool sendiri.
    const isFinalize = payload.finalize === true;
    if (isFinalize) effectiveToolKey = null;
    // P0-3 — bila hasil parsial tool sudah tersimpan (approval di tengah),
    // JANGAN rencanakan ulang: pakai tool + hasil tersimpan itu.
    let storedResult: any = null;
    try { storedResult = JSON.parse(task.resultPayload || 'null'); } catch { storedResult = null; }
    const hasStoredToolResult =
      storedResult?.toolExecuted === true &&
      typeof storedResult?.toolKey === 'string' &&
      typeof storedResult?.summary === 'string';

    // Jawaban langsung dari router (topik di luar jangkauan tool, mis.
    // rekap gaji — tidak ada data penggajian di WOORK): tidak butuh tool
    // dan tidak butuh AI, jadi planWithAI TIDAK dipanggil (AI tidak boleh
    // menimpa penjaga ini dengan tool yang salah) dan tugas diselesaikan
    // dengan teks ini. Daftar kemampuan diambil dari tool agent yang
    // sebenarnya — bukan janji umum — supaya yang ditawarkan selalu bisa
    // dikerjakan agent ini.
    const directAnswerCore: string | null =
      typeof payload.directAnswer === 'string' && payload.directAnswer.trim()
        ? payload.directAnswer
        : null;
    const isDirectAnswer = Boolean(directAnswerCore) && !hasStoredToolResult;
    const directText: string | null = !isDirectAnswer
      ? null
      : `${directAnswerCore}\n\nYang bisa saya bantu dari data nyata:\n${buildToolInfos(agent).map((ti) => `- ${ti.name}: ${ti.description}`).join('\n')}`;

    // --- pemecahan otomatis (perbaikan bug 2026-12-10) ---
    // SEBELUM merencanakan / mengerjakan apa pun: bila agent punya
    // bawahan langsung, pecah perintah menjadi subtask (tryDecomposeTask).
    // Tanpa langkah ini delegasi hanya terjadi bila planWithAI kebetulan
    // memilih tool delegasi_tugas — untuk perintah dokumen (toolKey null)
    // scheduler jatuh ke jalur susun-dokumen langsung dan agent puncak
    // menyelesaikan sendiri (tugas cmxh7gnez000h523jqc53771b).
    // Bila subtask terbentuk -> induk langsung WAITING_SUBTASKS (tanpa
    // mengerjakan bagiannya sendiri); sintesis laporan akhir ditunda ke
    // cabang finalize setelah semua subtask diterima.
    // Bila tidak terbentuk (AI menilai tidak bisa dipecah / tidak ada
    // bawahan / AI tidak tersedia) -> lanjut eksekusi biasa di bawah.
    let directReports: DirectReportInfo[] = [];
    if (useAi && !isDirectAnswer && !hasStoredToolResult && !isFinalize) {
      await setTask(organizationId, taskId, { progress: 8 }, 'progress', 'Memecah tugas ke bawahan…');
      const decomp = await tryDecomposeTask(organizationId, taskId, agent, command);
      directReports = decomp.directReports;
      await assertStillRunning(taskId);
      if (decomp.created.length > 0) {
        await setTask(organizationId, taskId, {
          status: 'WAITING_SUBTASKS', progress: 20,
        }, 'waiting_subtasks', `${agent.name} memecah tugas menjadi ${decomp.created.length} subtask — menunggu hasil bawahan.`);
        await setAgentStatus(organizationId, agent.id, 'IDLE', null);
        await logActivity(organizationId, agent.id, 'EXECUTING_TASK', task.title, true);
        return;
      }
    }

    // --- cabang finalize (pemecahan otomatis) ---
    // Tugas ini kembali dari maybeCompleteParent setelah semua subtask
    // diterima: kumpulkan hasil subtask dan sintesis laporan akhir.
    // Tanpa cabang ini induk yang menunda sintesisnya akan COMPLETED
    // dengan laporan kosong (hasil subtask tidak pernah digabung).
    let finalSummaryFromSubtasks: string | null = null;
    let finalDataFromSubtasks: any = null;
    if (isFinalize) {
      const children = await prisma.agentTask.findMany({
        where: { organizationId, parentTaskId: taskId },
        orderBy: { createdAt: 'asc' },
        include: { agent: { select: { name: true } } },
      });
      const inputs: SubtaskResultInput[] = children.map((c: any) => {
        let summary = '';
        try {
          const rp = JSON.parse(c.resultPayload || '{}');
          summary = typeof rp?.summary === 'string' ? rp.summary : '';
        } catch {
          summary = '';
        }
        if (!summary && c.status !== 'COMPLETED') {
          summary = c.errorMessage || `Subtask ${String(c.status).toLowerCase()} tanpa ringkasan hasil.`;
        }
        return { agentName: c.agent?.name ?? 'Agent', title: c.title, status: c.status, summary };
      });
      const synthesized = useAi
        ? await synthesizeFinalReportWithAI(agentProfile, command, inputs, { organizationId })
        : null;
      await assertStillRunning(taskId);
      if (!synthesized) {
        throw new Error('AI tidak tersedia — laporan akhir tidak bisa disusun dari hasil subtask. Coba lagi nanti.');
      }
      finalSummaryFromSubtasks = synthesized;
      finalDataFromSubtasks = { subtasks: inputs };
      // Tandai sudah difinalisasi supaya maybeCompleteParent tidak
      // mengantrekan ulang tugas ini — simpan sekarang, sebelum ekor
      // finalisasi (progress/file/COMPLETED) di bawah. Flag HARUS di
      // dalam marker decomposition: gerbang maybeCompleteParent membaca
      // decomp.finalizeDone (2026-12-10: sempat tertulis di level atas
      // payload sehingga gerbang tidak pernah melihatnya).
      const ipNext = {
        ...payload,
        finalize: false,
        decomposition: { ...(payload.decomposition ?? {}), finalizeDone: true },
      };
      await prisma.agentTask.update({ where: { id: taskId }, data: { inputPayload: JSON.stringify(ipNext) } });
    }

    // --- fase 1: memahami perintah (~1,5 detik, TERLIHAT di UI) ---
    // Tool-nya memang query DB yang cepat (milisdetik); fase ini dibuat
    // terlihat supaya pengguna bisa mengikuti agent bekerja — hasil tool
    // tetap hasil asli, bukan dipalsukan. Progress ditulis ke DB tiap
    // langkah supaya polling UI bisa mengikutinya.
    await setAgentStatus(organizationId, agent.id, 'THINKING', taskId);
    await setTask(organizationId, taskId, { progress: 10 }, 'progress', 'Memahami perintah…');
    // Wave 4 — perencanaan AI (awal eksekusi, setelah klaim atomik,
    // sebelum memilih tool). planWithAI tidak pernah throw; null = AI
    // gagal/tidak tersedia -> fallback ke pemetaan intent seperti semula.
    // { toolKey: null } = AI menjawab "tidak ada tool yang cocok" -> jalan
    // tanpa tool, tapi tetap lanjut ke langkah compose supaya AI menjelaskan
    // dengan jujur apa yang ia pahami dan alternatifnya.
    if (useAi && !hasStoredToolResult && !isDirectAnswer && !isFinalize) {
      const toolInfos = buildToolInfos(agent);
      const plan = await planWithAI(command, agentProfile, toolInfos, { directReports });
      // P0-2 — batal selama AI merencanakan (bisa 10–30 detik) -> buang
      // hasil, jangan lanjut, jangan tulis COMPLETED.
      await assertStillRunning(taskId);
      if (plan) {
        if (plan.toolKey) {
          effectiveToolKey = plan.toolKey;
          effectiveToolArgs = plan.toolArgs || {};
        } else {
          effectiveToolKey = null;
          effectiveToolArgs = {};
        }
      }
    } else if (hasStoredToolResult) {
      effectiveToolKey = storedResult.toolKey;
    }
    // Tanpa tool DAN tanpa AI, tugas tidak bisa dikerjakan dengan jujur:
    // jangan biarkan selesai semu ("Tugas dicatat tanpa tool khusus.")
    // — gagalkan dengan pesan yang menjelaskan sebab + jalan keluar.
    // (Perintah dokumen/SOP masuk sini bila 9Router nonaktif.)
    if (!effectiveToolKey && !useAi && !hasStoredToolResult && !isDirectAnswer) {
      throw new Error('Tidak ada tool yang cocok untuk perintah ini dan AI tidak tersedia — aktifkan AI (9Router) di pengaturan atau beri perintah yang sesuai tool agent ini.');
    }
    await sleep(750);
    // P0-2(d) — batal di tengah jeda -> berhenti, jangan lanjut.
    await assertStillRunning(taskId);
    await setTask(organizationId, taskId, { progress: 20 });
    await sleep(750);
    await assertStillRunning(taskId);
    await setTask(organizationId, taskId, { progress: 30 });

    // --- jalankan tool utama ---
    let resultSummary = directText ?? 'Tugas dicatat tanpa tool khusus.';
    let resultData: any = {};
    if (effectiveToolKey) {
      // P0-3 — approval di TENGAH: tool sudah jalan sebelum WAITING_APPROVAL
      // dan hasil parsial tersimpan (penanda toolExecuted + toolKey yang sama)
      // -> LEWATI tool.run() dan pakai hasil tersimpan.
      const alreadyExecuted =
        hasStoredToolResult && storedResult?.toolKey === effectiveToolKey;
      if (alreadyExecuted) {
        resultSummary = storedResult.summary;
        resultData = storedResult.data ?? {};
      } else {
        const tool = getTool(effectiveToolKey);
        if (!tool) throw new Error(`Tool "${effectiveToolKey}" tidak dikenal.`);
        const allowed: string[] = JSON.parse(agent.tools || '[]');
        if (!allowed.includes(tool.key)) throw new Error(`Agent ${agent.name} tidak diizinkan memakai tool ${tool.key}.`);
        await setAgentStatus(organizationId, agent.id, 'WORKING', taskId);
        // P0-2(b) — jangan jalankan tool sensitif bila tugas sudah dibatalkan.
        await assertStillRunning(taskId);
        const out = await tool.run(
          { organizationId, agentId: agent.id, agentName: agent.name, taskId },
          effectiveToolArgs || {}
        );
        // P0-2(c) — batal selama tool jalan -> berhenti sebelum memakai hasil.
        await assertStillRunning(taskId);
        resultSummary = out.summary;
        resultData = out.data;
        // tool sensitif yang butuh approval di tengah jalan
        if (tool.needsApproval && !task.requiresApproval) {
          await requestApproval(organizationId, task, agent, 'TOOL', `Tool "${tool.name}" membutuhkan persetujuan. ${resultSummary}`);
          await setTask(organizationId, taskId, {
            status: 'WAITING_APPROVAL', progress: 60,
            // P0-3 — penanda agar setelah approve tool TIDAK dijalankan lagi.
            resultPayload: JSON.stringify({ summary: resultSummary, data: resultData, toolExecuted: true, toolKey: tool.key }),
          }, 'waiting_approval', 'Hasil parsial siap — menunggu persetujuan untuk lanjut.');
          await setAgentStatus(organizationId, agent.id, 'WAITING_APPROVAL', taskId);
          return;
        }
      }
    }

    // --- fase 3: menyusun laporan detail (Wave 4) ---
    // (Jalur approval di tengah sudah return di atas; yang sampai sini
    // tidak butuh persetujuan atau sudah disetujui dengan hasil tersimpan —
    // termasuk jalur pasca-approve, karena compose dipanggil di sini dari
    // hasil tool yang sudah ada, bukan hanya di jalur normal.)
    // Bila AI tersedia, composeReportWithAI menyusun laporan DETAIL
    // (Markdown Bahasa Indonesia) dari hasil tool; bila null (AI gagal /
    // tidak tersedia) dipakai ringkasan tool lama — jujur, tanpa karangan.
    await setAgentStatus(organizationId, agent.id, 'WORKING', taskId);
    await setTask(organizationId, taskId, { progress: 60 }, 'progress', 'Hasil diperoleh — menyusun laporan detail…');
    let finalSummary = resultSummary;
    let aiReport = false;
    if (isFinalize) {
      // Laporan akhir sudah disintesis dari hasil subtask di cabang
      // finalize di atas — jangan susun ulang dari perintah kosong.
      finalSummary = finalSummaryFromSubtasks as string;
      resultData = finalDataFromSubtasks ?? {};
      aiReport = true;
    } else if (useAi && !isDirectAnswer) {
      let monthLabel: string | undefined;
      if (effectiveToolKey === 'rekap_keuangan') {
        const y = Number(effectiveToolArgs?.year);
        const m = Number(effectiveToolArgs?.month);
        if (y && m >= 1 && m <= 12) monthLabel = formatBulanTahun(y, m);
      }
      // Tanpa tool (mis. permintaan dokumen) AI tidak menyusun "laporan"
      // dari hasil tool — ia MENYUSUN DOKUMENNYA (draf SOP dkk).
      const aiText = effectiveToolKey
        ? await composeReportWithAI(
          agentProfile,
          command,
          effectiveToolKey,
          { summary: resultSummary, data: resultData },
          { monthLabel, organizationId }
        )
        : await composeDocumentWithAI(agentProfile, command, { organizationId });
      // P0-2 — batal selama AI menyusun (bisa 10–30 detik) -> buang hasil,
      // jangan lanjut, jangan tulis COMPLETED.
      await assertStillRunning(taskId);
      if (aiText) {
        finalSummary = aiText;
        aiReport = true;
      }
    }
    // Tugas tanpa tool yang AI-nya gagal total = tidak ada hasil sama
    // sekali. Jangan COMPLETED kosong ("Tugas dicatat tanpa tool
    // khusus.") — gagalkan jujur; retry 3x menutup gangguan AI sesaat.
    if (!effectiveToolKey && !aiReport && !hasStoredToolResult && !isDirectAnswer) {
      throw new Error('AI tidak tersedia — draf dokumen tidak bisa disusun. Coba lagi nanti.');
    }
    await setTask(organizationId, taskId, { progress: 85 });
    await sleep(500);
    await assertStillRunning(taskId);

    // P0-2(e) — cek terakhir sebelum menulis COMPLETED.
    await assertStillRunning(taskId);
    // File laporan: dibuat di SINI (satu titik finalisasi) supaya jalur
    // normal maupun jalur approve (hasil parsial tersimpan + toolExecuted)
    // sama-sama mendapat file. Best-effort — gagal membuat file tidak
    // menggagalkan tugas (reportFile: null). Kontrak resultPayload:
    // { summary, data, reportFile: { path, name, mime, size } | null }.
    let reportFile: ReportFileInfo | null = null;
    try {
      reportFile = await generateTaskReport({
        organizationId,
        taskId,
        // Wave 4 — tool hasil plan AI (bukan intent) + summary teks AI
        // untuk file laporan; file keuangan tetap berbasis angka tool.
        toolKey: effectiveToolKey,
        title: task.title,
        agentName: agent.name,
        summary: finalSummary,
        data: resultData,
        // Wave 6 — format dari perintah (inputPayload.reportFormat);
        // bila tidak ada (tugas lama), default pdf di generateTaskReport.
        reportFormat: typeof payload.reportFormat === 'string' ? payload.reportFormat : undefined,
        aiReport,
      });
    } catch (e) {
      console.error('[agents] gagal membuat file laporan:', e);
    }
    // Batal selama pembuatan file -> jangan tulis COMPLETED.
    await assertStillRunning(taskId);
    const resultPayloadJson = JSON.stringify({ summary: finalSummary, data: resultData, reportFile, aiReport, directAnswer: isDirectAnswer });
    // Fase 2 — gerbang induk: tugas yang masih punya subtask belum
    // terminal TIDAK langsung COMPLETED — ia masuk WAITING_SUBTASKS
    // (hasil + file laporannya sudah tersimpan di resultPayload) dan
    // baru COMPLETED lewat maybeCompleteParent saat subtask terakhir
    // DITERIMA (Fase 3: DELIVERED saja tidak cukup). Agent-nya bebas
    // (IDLE) karena bagiannya sudah selesai.
    if (await hasPendingSubtasks(organizationId, taskId)) {
      const pendingCount = await prisma.agentTask.count({
        where: { organizationId, parentTaskId: taskId, status: { notIn: SUBTASK_DONE_STATUSES } },
      });
      await setTask(organizationId, taskId, {
        status: 'WAITING_SUBTASKS', progress: 100, resultPayload: resultPayloadJson,
      }, 'waiting_subtasks', `${agent.name} menyelesaikan bagiannya — menunggu ${pendingCount} subtask selesai.`);
      await setAgentStatus(organizationId, agent.id, 'IDLE', null);
      await logActivity(organizationId, agent.id, 'EXECUTING_TASK', task.title, true);
      return;
    }
    // Fase 3 — subtask yang selesai dikerjakan TIDAK langsung COMPLETED:
    // hasilnya diserahkan ke atasan langsung (DELIVERED + AgentMessage +
    // notifikasi via deliverSubtaskResult) dan induk baru lanjut setelah
    // atasan MENERIMA lewat reviewTaskResult. Tugas mandiri (tanpa induk)
    // tetap COMPLETED seperti semula.
    if (task.parentTaskId) {
      await prisma.agentTask.update({ where: { id: taskId }, data: { resultPayload: resultPayloadJson } });
      await deliverSubtaskResult(organizationId, taskId);
      return;
    }
    await setTask(organizationId, taskId, {
      status: 'COMPLETED', progress: 100, completedAt: new Date(),
      // aiReport: true bila summary final adalah teks AI (UI merendernya
      // sebagai Markdown + menyembunyikan tabel mentah); false bila fallback
      // ringkasan tool — UI menampilkan pesan jujur "AI tidak tersedia".
      resultPayload: resultPayloadJson,
    }, 'completed', `${agent.name} menyelesaikan tugas.`);
    // Fase 2 — subtask yang selesai bisa membebaskan induknya yang
    // sedang WAITING_SUBTASKS (berantai ke atas bila induk itu sendiri
    // subtask dari induk lain). Tugas mandiri tidak punya induk —
    // panggilan ini no-op.
    await maybeCompleteParent(organizationId, task.parentTaskId);
    await setAgentStatus(organizationId, agent.id, 'COMPLETED', null);
    await logActivity(organizationId, agent.id, 'EXECUTING_TASK', task.title, true);
    await publishAgentEvent(organizationId, 'notification.created', {
      type: 'TASK_COMPLETED', title: 'Tugas selesai', message: `${agent.name}: ${task.title}`,
    });
    // kembali siaga setelah jeda singkat — setTimeout juga berjalan di
    // luar konteks ALS, jadi bungkus seperti processQueue (P0-11):
    // tanpa ini agent tenant tetap COMPLETED (tampil "Bekerja") karena
    // update IDLE-nya jatuh ke legacy dan gagal sunyi.
    setTimeout(() => {
      void withOrgContext(organizationId, () => setAgentStatus(organizationId, agent.id, 'IDLE', null)).catch(() => {});
    }, 4000);
  } catch (e: any) {
    // P0-2 — abort BUKAN kegagalan: jangan retry, jangan FAILED, jangan
    // timpa status akhir (CANCELLED). Bersihkan agent hanya bila masih
    // menunjuk tugas ini.
    if (e instanceof TaskAbortedError) {
      await cleanupAfterAbort(organizationId, agent.id, taskId, task.title).catch(() => {});
      return;
    }
    // P0-2 — sebelum retry/FAILED, baca ulang status: bila sudah CANCELLED
    // (mis. dibatalkan tepat saat error terjadi), jangan enqueue ulang
    // dan jangan timpa status final.
    const fresh = await prisma.agentTask.findUnique({ where: { id: taskId }, select: { status: true } });
    if (!fresh || fresh.status === 'CANCELLED') {
      await cleanupAfterAbort(organizationId, agent.id, taskId, task.title).catch(() => {});
      return;
    }
    const msg = e?.message || 'Kesalahan tidak dikenal.';
    await addEvent(organizationId, taskId, 'failed', `Gagal: ${msg}`);
    // error permanen (izin tool / tool tidak dikenal / tidak ada tool
    // yang cocok + AI nonaktif) tidak akan sembuh dengan retry
    const permanent = /tidak diizinkan memakai tool|tidak dikenal|tidak ada tool yang cocok/.test(msg);
    if (!permanent && attempt < task.maxAttempts) {
      const backoff = Math.min(2000 * 2 ** (attempt - 1), 15000);
      await setTask(organizationId, taskId, { status: 'QUEUED', progress: 0, errorMessage: msg });
      await setAgentStatus(organizationId, agent.id, 'ERROR', taskId);
      await sleep(backoff);
      // P0-2 — baca ulang sebelum enqueue retry: bila dibatalkan selama
      // backoff, jangan enqueue ulang.
      const beforeRetry = await prisma.agentTask.findUnique({ where: { id: taskId }, select: { status: true } });
      if (beforeRetry?.status === 'CANCELLED') {
        await cleanupAfterAbort(organizationId, agent.id, taskId, task.title).catch(() => {});
        return;
      }
      await setAgentStatus(organizationId, agent.id, 'IDLE', null);
      await enqueueTask(organizationId, taskId); // retry via antrean
    } else {
      await setTask(organizationId, taskId, { status: 'FAILED', errorMessage: msg, completedAt: new Date() });
      // Fase 2 — subtask yang gagal dihitung terminal (SUBTASK_DONE_STATUSES):
      // induk yang menunggu bisa lanjut, bukan menggantung selamanya.
      await maybeCompleteParent(organizationId, task.parentTaskId);
      await setAgentStatus(organizationId, agent.id, 'ERROR', taskId);
      await logActivity(organizationId, agent.id, 'EXECUTING_TASK', task.title, true);
      await publishAgentEvent(organizationId, 'notification.created', {
        type: 'TASK_FAILED', title: 'Tugas gagal', message: `${agent.name}: ${task.title} — ${msg}`,
      });
      // Jangan biarkan agent menggantung di ERROR selamanya (Arif
      // 2026-11-28: ERROR 9 hari karena tidak ada yang mereset).
      // Tampilkan Error sebentar, lalu kembali siaga — hanya bila agent
      // masih menunjuk tugas ini (cleanupAfterAbort memeriksa).
      // Pola sama seperti COMPLETED → IDLE 4 detik di atas; timeout
      // tidak selamat dari restart, jadi orphan sweep juga memulihkan
      // ERROR tertinggal (backstop).
      setTimeout(() => {
        void withOrgContext(organizationId, () => cleanupAfterAbort(organizationId, agent.id, taskId, task.title)).catch(() => {});
      }, 30000);
    }
  }
}

async function requestApproval(org: string, task: any, agent: any, type: string, description: string) {
  const ap = await prisma.approval.create({
    data: {
      organizationId: org, taskId: task.id,
      requestedByAgentId: agent.id, approvalType: type, description,
    },
  });
  await publishAgentEvent(org, 'task.waiting_approval', {
    taskId: task.id, approvalId: ap.id, agentName: agent.name, description,
  });
  await publishAgentEvent(org, 'notification.created', {
    type: 'APPROVAL_NEEDED', title: 'Butuh persetujuan',
    message: `${agent.name} meminta persetujuan: ${task.title}`,
  });
}

/** Batalkan tugas (RUNNING/QUEUED/WAITING_APPROVAL). */
export async function cancelTask(organizationId: string, taskId: string, userId: string) {
  const task = await prisma.agentTask.findFirst({ where: { id: taskId, organizationId }, include: { agent: true } });
  if (!task) throw new Error('Tugas tidak ditemukan.');
  // Wave 16 — riwayat per-user: hanya pemilik tugas yang bisa membatalkannya
  // (tugas lama tanpa createdById tetap bisa dibatalkan anggota kantor).
  if (task.createdById && task.createdById !== userId) throw new Error('Tugas tidak ditemukan.');
  if (!['QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'WAITING_SUBTASKS'].includes(task.status)) throw new Error('Tugas sudah final.');
  await setTask(organizationId, taskId, { status: 'CANCELLED', completedAt: new Date() }, 'cancelled', 'Tugas dibatalkan pengguna.');
  // Fase 2 — subtask yang dibatalkan dihitung terminal: induk yang
  // menunggu bisa lanjut.
  await maybeCompleteParent(organizationId, task.parentTaskId);
  if (task.agentId) {
    await setAgentStatus(organizationId, task.agentId, 'IDLE', null);
    await logActivity(organizationId, task.agentId, 'EXECUTING_TASK', task.title, true);
    running.delete(taskId);
  }
  return taskId;
}

/** Ulangi tugas FAILED/CANCELLED. */
export async function retryTask(organizationId: string, taskId: string, userId?: string) {
  const task = await prisma.agentTask.findFirst({ where: { id: taskId, organizationId } });
  if (!task) throw new Error('Tugas tidak ditemukan.');
  // Wave 16 — riwayat per-user: hanya pemilik tugas yang bisa mengulangnya
  // (bila userId diberikan; tugas lama tanpa createdById tetap bisa).
  if (userId && task.createdById && task.createdById !== userId) throw new Error('Tugas tidak ditemukan.');
  if (!['FAILED', 'CANCELLED'].includes(task.status)) throw new Error('Hanya tugas gagal/dibatalkan yang bisa diulang.');
  // P0-3 — bersihkan resultPayload supaya tugas yang diulang menjalankan
  // tool segar dari awal (tanpa penanda toolExecuted dari percobaan lama).
  await setTask(organizationId, taskId, { status: 'QUEUED', progress: 0, errorMessage: null, attempts: 0, resultPayload: null });
  await enqueueTask(organizationId, taskId);
  return taskId;
}

/** Pengguna menyetujui / menolak approval. */
export async function reviewApproval(organizationId: string, approvalId: string, userId: string, approve: boolean) {
  const ap = await prisma.approval.findFirst({
    where: { id: approvalId, organizationId, status: 'PENDING' },
    include: { task: { include: { agent: true } } },
  });
  if (!ap) throw new Error('Pengajuan tidak ditemukan / sudah diproses.');
  await prisma.approval.update({
    where: { id: ap.id },
    data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedById: userId, reviewedAt: new Date() },
  });
  const task = ap.task;
  if (approve) {
    await prisma.agentTask.update({ where: { id: task.id }, data: { requiresApproval: false } });
    // P0-3 — JANGAN membersihkan resultPayload di sini: bila approval di
    // TENGAH (tool sudah jalan, hasil parsial + penanda toolExecuted
    // tersimpan), executeTask harus memakai hasil itu tanpa tool.run() lagi.
    await addEvent(organizationId, task.id, 'progress', 'Disetujui pengguna — lanjut eksekusi.');
    // lanjutkan: set QUEUED agar worker mengeksekusi ulang sisa langkah
    await setTask(organizationId, task.id, { status: 'QUEUED', progress: Math.max(task.progress, 60) });
    await enqueueTask(organizationId, task.id);
  } else {
    await setTask(organizationId, task.id, { status: 'CANCELLED', completedAt: new Date() }, 'cancelled', 'Ditolak pengguna pada tahap persetujuan.');
    if (task.agentId) {
      await setAgentStatus(organizationId, task.agentId, 'IDLE', null);
      await logActivity(organizationId, task.agentId, 'EXECUTING_TASK', task.title, true);
    }
  }
  await publishAgentEvent(organizationId, 'task.progress', { taskId: task.id, status: approve ? 'QUEUED' : 'CANCELLED' });
  return ap.id;
}

/**
 * P0-4 — Sapu tugas yatim saat server start (idempotent, aman dijalankan
 * dua kali): tugas yang masih RUNNING pasti terhenti oleh restart VM —
 * scheduler in-process tidak punya proses lain yang bisa melanjutkannya.
 * (a) RUNNING -> FAILED, (b) agent EXECUTING_TASK atas tugas itu -> IDLE,
 * (c) tutup AgentActivity EXECUTING_TASK yang masih terbuka milik agent itu.
 */
export async function sweepOrphanedTasks(): Promise<number> {
  // Pass legacy dulu (tanpa konteks → proxy jatuh ke woork_saas), lalu tiap
  // tenant ACTIVE. Sebelum perbaikan ini (Phase 4) hanya legacy yang
  // disapu — tugas RUNNING milik tenant yang yatim akibat restart VM tidak
  // pernah ditandai FAILED dan agent-nya tampil "Bekerja" selamanya.
  let total = await sweepOrphanedTasksForOrg(false);
  let tenants: Array<{ id: string; tenantCode: string }> = [];
  try {
    tenants = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      select: { id: true, tenantCode: true },
    });
  } catch {
    console.log('[agents] orphan sweep: daftar tenant tidak bisa dibaca — hanya legacy yang disapu');
  }
  for (const t of tenants) {
    try {
      total += await withOrgContext(t.id, () => sweepOrphanedTasksForOrg(true));
    } catch (e: any) {
      console.log(`[agents] orphan sweep: tenant ${t.tenantCode} gagal — ${String(e?.message ?? e).slice(0, 120)}`);
    }
  }
  return total;
}

async function sweepOrphanedTasksForOrg(withParentAdvance = false): Promise<number> {
  const now = new Date();
  const orphaned = await prisma.agentTask.findMany({
    where: { status: 'RUNNING' },
    // withParentAdvance HANYA true untuk pass tenant: kolom delegasi
    // (`parentTaskId`, migrasi Fase 1) TIDAK ADA di DB legacy — select
    // `parentTaskId` di pass legacy melempar P2022 dan menggagalkan
    // SELURUH sweep (insiden 2026-12-10 saat server start).
    select: { id: true, organizationId: true, agentId: true, title: true, ...(withParentAdvance ? { parentTaskId: true } : {}) },
  });
  // COMPLETED tertinggal: agent yang selesai ≤4 detik sebelum restart tidak
  // pernah sampai ke setTimeout IDLE — tanpa ini ia tampil "Bekerja"
  // selamanya di snapshot (pemetaan COMPLETED -> Working di /api/kantor/office).
  // Aman: COMPLETED + currentTaskId null hanya berarti "baru selesai".
  const stuckCompleted = await prisma.agent.updateMany({
    where: { currentStatus: 'COMPLETED', currentTaskId: null },
    data: { currentStatus: 'IDLE' },
  });
  if (stuckCompleted.count > 0) {
    console.log(`[agents] orphan sweep: ${stuckCompleted.count} agent COMPLETED tertinggal → IDLE`);
  }
  // ERROR/THINKING/WORKING tertinggal: agent yang tugasnya sudah FAILED
  // tidak pernah direset scheduler — Arif menggantung ERROR sejak
  // 2026-11-28. Pulihkan bila tugasnya sudah terminal (FAILED /
  // COMPLETED / CANCELLED), tidak ada lagi, atau termasuk tugas RUNNING
  // yatim yang ditandai FAILED di bawah. JANGAN sentuh bila tugasnya
  // masih aktif (QUEUED/RUNNING/WAITING_APPROVAL — mis. agent sedang
  // jeda retry).
  const orphanedIdSet = new Set(orphaned.map((t) => t.id));
  const staleAgents = await prisma.agent.findMany({
    where: { currentStatus: { in: ['ERROR', 'THINKING', 'WORKING'] } },
    select: { id: true, currentTaskId: true },
  });
  let recoveredStale = 0;
  for (const a of staleAgents) {
    let active = false;
    if (a.currentTaskId && !orphanedIdSet.has(a.currentTaskId)) {
      const t = await prisma.agentTask.findUnique({ where: { id: a.currentTaskId }, select: { status: true } });
      active = !!t && ['QUEUED', 'RUNNING', 'WAITING_APPROVAL'].includes(t.status);
    }
    if (!active) {
      await prisma.agent.update({ where: { id: a.id }, data: { currentStatus: 'IDLE', currentTaskId: null } });
      recoveredStale += 1;
    }
  }
  if (recoveredStale > 0) {
    console.log(`[agents] orphan sweep: ${recoveredStale} agent ERROR/THINKING/WORKING tertinggal → IDLE`);
  }
  if (orphaned.length === 0) {
    console.log('[agents] orphan sweep: 0 tugas RUNNING → FAILED');
    return 0;
  }
  const orphanedIds = orphaned.map((t) => t.id);
  for (const t of orphaned) {
    await prisma.agentTask.update({
      where: { id: t.id },
      data: { status: 'FAILED', errorMessage: 'Tugas terhenti karena server restart.', completedAt: now },
    });
    await addEvent(t.organizationId, t.id, 'failed', 'Tugas terhenti karena server restart.').catch(() => {});
    // Backstop rantai (2026-12-10): subtask yang FAILED dihitung terminal
    // (Fase 2) — induk yang menunggu HARUS lanjut, bukan menggantung.
    // Jalur FAILED normal (executeTask catch) sudah memanggil ini; sweep
    // yatim sebelumnya tidak, jadi induk bisa macet WAITING_SUBTASKS
    // selamanya setelah restart. maybeCompleteParent idempotent +
    // ter-guard (no-op bila induk bukan WAITING_SUBTASKS / masih ada
    // subtask belum terminal); kegagalan di sini tidak boleh menggagalkan
    // sweep. Hanya di pass tenant (legacy tidak punya parentTaskId).
    if (withParentAdvance && t.parentTaskId) {
      await maybeCompleteParent(t.organizationId, t.parentTaskId).catch(() => {});
    }
  }
  // (b) agent yang menunjuk tugas yang baru di-FAILED-kan -> IDLE
  const agents = await prisma.agent.findMany({
    where: { currentStatus: 'EXECUTING_TASK', currentTaskId: { in: orphanedIds } },
    select: { id: true },
  });
  const agentIds = agents.map((a) => a.id);
  if (agentIds.length > 0) {
    await prisma.agent.updateMany({
      where: { id: { in: agentIds } },
      data: { currentStatus: 'IDLE', currentTaskId: null },
    });
    // (c) tutup aktivitas EXECUTING_TASK yang masih terbuka milik agent itu
    await prisma.agentActivity.updateMany({
      where: { agentId: { in: agentIds }, activityType: 'EXECUTING_TASK', endedAt: null },
      data: { endedAt: now },
    });
  }
  console.log(`[agents] orphan sweep: ${orphaned.length} tugas RUNNING → FAILED`);
  return orphaned.length;
}

/**
 * Pastikan 5 agent bawaan ada untuk organisasi ini (idempotent).
 *
 * Wave 13 — CREATE-ONLY: agent yang sudah ada di DB TIDAK di-update.
 * Konfigurasi lewat UI Kelola Agent (/kantor/agents) adalah sumber
 * kebenaran; bila seed menimpa tiap perintah, semua edit pengguna
 * (termasuk nonaktifkan) akan hilang. Perubahan registry yang memang
 * harus dipaksakan ke DB dijalankan manual lewat
 * `npx tsx scripts/seed-agent-config.ts` (force-sync).
 */
export async function ensureAgents(organizationId: string) {
  const { AGENT_DEFINITIONS } = await import('./registry');
  for (const def of AGENT_DEFINITIONS) {
    const existing = await prisma.agent.findUnique({
      where: { organizationId_name: { organizationId, name: def.name } },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.agent.create({
      data: {
        organizationId,
        name: def.name,
        role: def.role,
        description: def.description,
        avatarColor: def.avatarColor,
        skills: JSON.stringify(def.skills),
        systemInstructions: def.systemInstructions,
        tools: JSON.stringify(def.tools),
      },
    });
  }
  const agents = await prisma.agent.findMany({ where: { organizationId }, select: { id: true, name: true } });
  for (const a of agents) {
    await publishAgentEvent(organizationId, 'agent.connected', { agentId: a.id, name: a.name });
  }
}
