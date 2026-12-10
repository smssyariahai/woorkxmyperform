// Pengantaran fisik 3D — Fase 4 alur delegasi berjenjang (2026-12-10).
//
// Saat subtask selesai dikerjakan dan hasilnya diserahkan ke atasan
// (status DELIVERED, Fase 3), pelaksana BERJALAN ke meja atasan di
// Kantor Virtual untuk menyerahkan hasil secara fisik — lalu kembali
// ke mejanya sendiri. BUKAN perintah "pergi ke X": seperti salat /
// briefing / istirahat, pengantaran adalah SESI + STATE OVERRIDE di
// snapshot (AgentActivityState `Delivering` + endsAt); client 3D
// menganimasikan jalan + antre lift otomatis saat placement berubah.
//
// Desain (keputusan Fase 4):
// - Durasi sesi: DELIVERY_DURATION_MINUTES = 3 menit (dalam rentang
//   2–5 menit yang diminta user: cukup untuk jalan lintas lantai +
//   serah terima singkat, cukup pendek untuk tidak memblokir agent).
// - Pemicu: `deliverSubtaskResult` (Fase 3, lib/agents/scheduler.ts)
//   memanggil `maybeStartDelivery` tepat setelah subtask masuk
//   DELIVERED — satu jalur yang sama dipakai penyerahan langsung
//   (executeTask) maupun rantai naik (maybeCompleteParent).
// - Atasan tidak di meja (salat / briefing / istirahat): pengantaran
//   DITUNDA, bukan dilewati — dicatat satu event `delivery_deferred`
//   per subtask, lalu tick rutinitas 1 menit (`retryDeferredDeliveries`,
//   scripts/kantor-routine-scheduler.ts) mencoba lagi sampai
//   DELIVERY_DEFER_WINDOW_MINUTES = 30 menit setelah DELIVERED. Lewat
//   dari itu pengantaran dianggap kedaluwarsa (hasil tetap DELIVERED
//   dan menunggu konfirmasi Terima — pengantaran fisik hanya pelengkap
//   visual, bukan syarat penerimaan).
// - Recovery state basi (pola salat/briefing/rest): sesi hidup di
//   AgentActivityState dengan endsAt; tick rutinitas menutup baris
//   kedaluwarsa via recoverStaleActivityStates, dan snapshot
//   (applyDeliveryOverride) SELALU mengabaikan sesi yang sudah lewat
//   endsAt-nya — jadi reset VM tidak pernah membuat agent nyangkut di
//   ruangan atasan, walau tick belum sempat jalan.
// - Akhir sesi: review (Terima / Minta revisi) memanggil
//   endDeliverySession — agent langsung kembali ke mejanya, tidak
//   menunggu endsAt. Tugas baru juga menang: tick rutinitas menghapus
//   baris Delivering bila agent mendapat tugas aktif (cabang domain
//   tugas yang sudah ada), dan snapshot tidak meng-override agent yang
//   punya tugas aktif.
import { prisma } from '@/lib/db';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { publishAgentEvent } from '../agents/events';
import {
  clearActivityState,
  getCurrentActivityStates,
  transitionActivity,
} from './activity-state';
import { getBriefingState } from './briefing-session';
import { getPrayerState } from './prayer-session';
import { getRestingAgents } from './rest';
import type { KantorStation } from './types';

/** Durasi sesi pengantaran (menit) — dalam rentang 2–5 menit. */
export const DELIVERY_DURATION_MINUTES = 3;

/**
 * Jendela coba-ulang pengantaran yang ditunda (menit sejak DELIVERED).
 * Atasan yang tidak di mejanya lebih lama dari ini tidak lagi didatangi
 * — hasilnya tetap menunggu konfirmasi seperti biasa.
 */
export const DELIVERY_DEFER_WINDOW_MINUTES = 30;

/** Fase briefing yang berarti atasan sedang di ruang meeting. */
const BRIEFING_ACTIVE_PHASES = ['PREPARING', 'AGENTS_MOVING', 'GATHERING', 'IN_PROGRESS', 'CLOSING'];

/**
 * State aktivitas yang berarti atasan TIDAK ada di mejanya (salat /
 * briefing / istirahat / tidur / pulang / di luar jam kerja / transit
 * lift / error). Selain ini (Available / Working / Reviewing /
 * Collaborating) ATAU tanpa baris state (domain tugas menghapus baris
 * saat agent bekerja) = atasan dianggap di mejanya.
 */
const NOT_AT_DESK_ACTIVITY = new Set([
  'Praying', 'Briefing', 'Resting', 'Sleeping', 'AtResidence', 'GoingHome',
  'AfterWork', 'Idle', 'Restroom', 'Drinking', 'Lunch',
  'WaitingElevator', 'InElevator', 'Error', 'Offline', 'Unknown',
]);

/** State snapshot atasan yang berarti ia ada di mejanya. */
const SUPERIOR_AT_DESK_STATES = new Set(['Working', 'Reviewing', 'Available']);

export interface DeliveryStartResult {
  started: boolean;
  /** 'started' | 'already-delivering' | 'superior-not-at-desk' | 'blocked: ...' | 'error: ...' | alasan lain. */
  reason: string;
  /** Kapan sesi berakhir (bila started / already-delivering). */
  endsAt?: Date;
  /** Alasan rinci (mis. kenapa atasan dianggap tidak di meja). */
  detail?: string;
}

/**
 * Apakah atasan sedang ada di mejanya (boleh didatangi)?
 * Gerbang berlapis — sesi dulu (sumber kebenaran salat/briefing/
 * istirahat), lalu baris aktivitas terakhir sebagai jaring pengaman.
 */
export async function isSuperiorAtDesk(
  client: TenantPrismaClient,
  organizationId: string,
  superiorId: string,
  now: Date = new Date(),
): Promise<{ atDesk: boolean; reason: string }> {
  // 1. Sesi istirahat berjalan (kasur mess).
  const resting = await getRestingAgents(client);
  if (resting.has(superiorId)) return { atDesk: false, reason: 'atasan sedang istirahat (sesi RESTING)' };
  // 2. Sesi salat aktif + atasan pesertanya.
  const prayer = await getPrayerState(organizationId);
  if (prayer.active && prayer.sessionId) {
    const parts = await prisma.prayerSessionParticipant.findMany({
      where: { sessionId: prayer.sessionId, status: { not: 'SKIPPED' } },
      select: { agentId: true },
    });
    if (parts.some((p) => p.agentId === superiorId)) {
      return { atDesk: false, reason: `atasan sedang salat ${prayer.prayerLabel ?? ''}`.trim() };
    }
  }
  // 3. Sesi briefing aktif + atasan pesertanya.
  const briefing = await getBriefingState(organizationId);
  if (briefing.active && briefing.sessionId && briefing.phase && BRIEFING_ACTIVE_PHASES.includes(briefing.phase)) {
    const parts = await prisma.briefingParticipant.findMany({
      where: { sessionId: briefing.sessionId, status: { not: 'SKIPPED' } },
      select: { agentId: true },
    });
    if (parts.some((p) => p.agentId === superiorId)) {
      return { atDesk: false, reason: 'atasan sedang Morning Briefing' };
    }
  }
  // 4. Baris aktivitas terakhir (jaring pengaman — mis. rutinitas
  //    sudah menulis Resting/Sleeping/AfterWork). Baris basi (endsAt
  //    lewat) diabaikan — recovery tick yang akan menghapusnya.
  const row = await client.agentActivityState.findUnique({
    where: { agentId: superiorId },
    select: { activity: true, endsAt: true },
  });
  if (row && !(row.endsAt && row.endsAt <= now) && NOT_AT_DESK_ACTIVITY.has(row.activity)) {
    return { atDesk: false, reason: `atasan sedang ${row.activity}` };
  }
  return { atDesk: true, reason: 'atasan di mejanya' };
}

/**
 * Mulai sesi pengantaran: pelaksana -> state Delivering dengan endsAt
 * (metadata membawa taskId + atasan tujuan untuk snapshot).
 * Idempotent: sesi yang masih berjalan dikembalikan apa adanya.
 * TIDAK PERNAH melempar — kegagalan dilaporkan lewat `reason` supaya
 * penyerahan tugas (DELIVERED) tidak pernah gagal gara-gara sesi 3D.
 */
export async function startDeliverySession(
  client: TenantPrismaClient,
  organizationId: string,
  executorId: string,
  superiorId: string,
  superiorName: string,
  taskId: string,
  now: Date = new Date(),
): Promise<DeliveryStartResult> {
  try {
    const current = await client.agentActivityState.findUnique({ where: { agentId: executorId } });
    if (current?.activity === 'Delivering' && current.endsAt && current.endsAt > now) {
      return { started: false, reason: 'already-delivering', endsAt: current.endsAt };
    }
    if (current?.activity === 'Delivering') {
      // Sesi basi tertinggal (tick recovery belum jalan) — hapus dulu
      // supaya transisi ke sesi baru tidak tertahan 'same'.
      await clearActivityState(client, executorId, now);
    }
    const desk = await isSuperiorAtDesk(client, organizationId, superiorId, now);
    if (!desk.atDesk) {
      return { started: false, reason: 'superior-not-at-desk', detail: desk.reason };
    }
    const endsAt = new Date(now.getTime() + DELIVERY_DURATION_MINUTES * 60 * 1000);
    const res = await transitionActivity(client, organizationId, executorId, {
      activity: 'Delivering',
      room: null,
      roomPosition: null,
      endsAt,
      source: 'session',
      metadata: { kind: 'delivery', taskId, deliveredToAgentId: superiorId, deliveredToName: superiorName },
    }, now);
    if (!res.changed) return { started: false, reason: res.reason ?? 'blocked' };
    return { started: true, reason: 'started', endsAt };
  } catch (e) {
    return { started: false, reason: `error: ${(e as Error).message}` };
  }
}

/** Jejak event pengantaran di TaskEvent + SSE (pola addEvent scheduler). */
async function addDeliveryEvent(
  client: TenantPrismaClient,
  organizationId: string,
  taskId: string,
  eventType: 'delivery_started' | 'delivery_deferred',
  message: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  try {
    const ev = await client.taskEvent.create({
      data: { organizationId, taskId, eventType, message, payload: JSON.stringify(payload) },
    });
    await publishAgentEvent(organizationId, `task.${eventType}`, {
      taskId, message, payload, at: ev.createdAt.toISOString(),
    });
  } catch {
    // Jejak gagal ditulis — pengantaran tetap jalan; bukan kegagalan.
  }
}

/**
 * Coba mulai pengantaran untuk satu subtask yang sudah DELIVERED.
 * Dipanggil dari deliverSubtaskResult (Fase 3) dan dari tick rutinitas
 * (coba-ulang yang ditunda). TIDAK PERNAH melempar.
 */
export async function maybeStartDelivery(
  client: TenantPrismaClient,
  organizationId: string,
  taskId: string,
  now: Date = new Date(),
): Promise<DeliveryStartResult> {
  try {
    const task = await client.agentTask.findUnique({
      where: { id: taskId },
      select: { id: true, organizationId: true, title: true, status: true, agentId: true, deliveredToAgentId: true },
    });
    if (!task || task.organizationId !== organizationId) {
      return { started: false, reason: 'tugas tidak ditemukan' };
    }
    if (task.status !== 'DELIVERED') {
      return { started: false, reason: `tugas berstatus ${task.status} (bukan DELIVERED)` };
    }
    if (!task.agentId || !task.deliveredToAgentId) {
      return { started: false, reason: 'pelaksana/atasan tidak diketahui' };
    }
    const superior = await client.agent.findUnique({
      where: { id: task.deliveredToAgentId },
      select: { id: true, name: true },
    });
    if (!superior) return { started: false, reason: 'atasan tidak ditemukan' };
    const res = await startDeliverySession(
      client, organizationId, task.agentId, superior.id, superior.name, task.id, now,
    );
    if (res.started) {
      await addDeliveryEvent(client, organizationId, task.id, 'delivery_started',
        `Mengantar hasil "${task.title}" ke meja ${superior.name}.`,
        { agentId: task.agentId, deliveredToAgentId: superior.id, endsAt: res.endsAt?.toISOString() ?? null });
    } else if (res.reason === 'superior-not-at-desk' || res.reason.startsWith('blocked')) {
      // Ditunda — catat SEKALI per subtask (dedup) supaya tick 1 menit
      // tidak membanjiri TaskEvent selama atasan belum kembali.
      const already = await client.taskEvent.count({
        where: { taskId: task.id, eventType: 'delivery_deferred' },
      });
      if (already === 0) {
        await addDeliveryEvent(client, organizationId, task.id, 'delivery_deferred',
          `Pengantaran hasil "${task.title}" ditunda — ${res.detail ?? res.reason}. Dicoba lagi saat ${superior.name} kembali ke mejanya.`,
          { agentId: task.agentId, deliveredToAgentId: superior.id, detail: res.detail ?? res.reason });
      }
    }
    return res;
  } catch (e) {
    return { started: false, reason: `error: ${(e as Error).message}` };
  }
}

/**
 * Akhiri sesi pengantaran pelaksana (dipanggil review Terima / Minta
 * revisi — agent langsung kembali ke mejanya, tidak menunggu endsAt).
 * No-op bila agent tidak sedang mengantar. TIDAK PERNAH melempar.
 */
export async function endDeliverySession(
  client: TenantPrismaClient,
  agentId: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const current = await client.agentActivityState.findUnique({
      where: { agentId },
      select: { activity: true },
    });
    if (current?.activity !== 'Delivering') return false;
    return clearActivityState(client, agentId, now);
  } catch {
    return false;
  }
}

/**
 * Coba-ulang pengantaran yang ditunda (dipanggil tick rutinitas 1 menit,
 * scripts/kantor-routine-scheduler.ts): subtask yang masih DELIVERED
 * dan deliveredAt-nya dalam jendela tunda, tanpa sesi berjalan.
 */
export async function retryDeferredDeliveries(
  client: TenantPrismaClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<{ checked: number; started: number; deferred: number }> {
  const since = new Date(now.getTime() - DELIVERY_DEFER_WINDOW_MINUTES * 60 * 1000);
  const tasks = await client.agentTask.findMany({
    where: { organizationId, status: 'DELIVERED', deliveredAt: { gte: since } },
    select: { id: true },
    orderBy: { deliveredAt: 'asc' },
  });
  let started = 0;
  let deferred = 0;
  for (const t of tasks) {
    const res = await maybeStartDelivery(client, organizationId, t.id, now);
    if (res.started) started += 1;
    else if (res.reason !== 'already-delivering') deferred += 1;
  }
  return { checked: tasks.length, started, deferred };
}

// ---------------------------------------------------------------------------
// Snapshot override (murni — tanpa DB, supaya bisa diuji langsung).
// Dipakai GET /api/kantor/office setelah override salat/briefing dan
// sebelum override rutinitas (rutinitas hanya menyentuh Available/Idle,
// jadi Delivering tidak pernah tertimpa di sana).
// ---------------------------------------------------------------------------

/** Baris state pengantaran dari getCurrentActivityStates (metadata ikut). */
export interface DeliveryActivityRow {
  activity: string;
  endsAt: Date | null;
  metadata?: unknown;
}

/**
 * Terapkan override pengantaran ke daftar station snapshot (in-place).
 * Aturan per station:
 * - Ada baris `Delivering` yang endsAt-nya belum lewat (basi diabaikan —
 *   recovery tick yang menghapus barisnya; snapshot tidak pernah
 *   menampilkan sesi kedaluwarsa).
 * - Pengantar tidak sedang salat/briefing (sesi menang) dan tidak punya
 *   tugas aktif baru (tugas menang — tick akan menghapus barisnya).
 * - Atasan ditemukan di snapshot DAN state snapshot-nya Working /
 *   Reviewing / Available (benar-benar di mejanya saat ini — bila ia
 *   pergi salat di tengah pengantaran, pengantar tetap di mejanya
 *   sendiri sampai atasan kembali / sesi berakhir).
 * Mengembalikan jumlah station yang di-override.
 */
export function applyDeliveryOverride(
  stations: KantorStation[],
  activityStates: Map<string, DeliveryActivityRow>,
  agentsWithActiveTask: Set<string>,
  now: Date,
): number {
  const byId = new Map(stations.map((s) => [s.id, s]));
  let count = 0;
  for (const station of stations) {
    const row = activityStates.get(station.id);
    if (!row || row.activity !== 'Delivering') continue;
    if (row.endsAt && row.endsAt <= now) continue;
    if (station.state === 'Praying' || station.state === 'Briefing') continue;
    if (agentsWithActiveTask.has(station.id)) continue;
    const meta = (row.metadata ?? null) as Record<string, unknown> | null;
    const deliveredTo = typeof meta?.deliveredToAgentId === 'string' ? meta.deliveredToAgentId : null;
    if (!deliveredTo) continue;
    const superior = byId.get(deliveredTo);
    if (!superior) continue;
    if (!SUPERIOR_AT_DESK_STATES.has(superior.state)) continue;
    station.state = 'Delivering';
    station.room = superior.room;
    station.roomPosition = 'desk';
    station.activity = `Mengantar hasil ke ${superior.name}`;
    station.deliveryTo = { agentId: superior.id, name: superior.name, seat: superior.seat };
    count += 1;
  }
  return count;
}

/** Re-export untuk pemakaian ulang (mis. skrip verify). */
export { getCurrentActivityStates };
