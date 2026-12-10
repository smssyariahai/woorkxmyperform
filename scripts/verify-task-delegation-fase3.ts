// Verifikasi Fase 3 alur delegasi tugas berjenjang — penyerahan hasil
// (Terima / Minta revisi) — service-level (tanpa HTTP: route handler
// butuh sesi login; logika yang diuji SAMA dengan yang dipakai route /
// scheduler; route POST /api/agent-tasks/[id]/review hanya memanggil
// reviewTaskResult yang diuji di sini).
//
// Kasus:
//  1. SUBTASK_DONE_STATUSES tidak lagi memuat DELIVERED (Fase 3).
//  2. E2E scheduler: subtask QUEUED (tool daftar_tugas, tanpa AI) →
//     dieksekusi worker in-process → DELIVERED + deliveredAt +
//     deliveredToAgentId = atasan + AgentMessage dlv- ke atasan +
//     event `delivered`; induk tetap WAITING_SUBTASKS (menahan).
//  3. Terima: reviewTaskResult accept → subtask COMPLETED +
//     resultPayload.acceptedAt + event `accepted` + pesan atasan→
//     pelaksana + induk WAITING_SUBTASKS jadi COMPLETED.
//  4. Minta revisi → kerjakan ulang: subtask DELIVERED → reject (catatan
//     wajib) → QUEUED + attempts 0 + resultPayload null + deliveredAt
//     null + revisionNotes[0] + event `revision_requested` + pesan ke
//     pelaksana; scheduler mengeksekusi ulang → DELIVERED lagi (pesan
//     dlv- ke-2); Terima → COMPLETED + induk COMPLETED.
//  5. Penjaga review: review pada tugas bukan DELIVERED ditolak; Minta
//     revisi tanpa catatan ditolak.
//  6. Rantai 2 level: induk tengah (subtask dari kakek) yang semua
//     subtask-nya diterima → DELIVERED ke atas (bukan COMPLETED);
//     kakek tetap WAITING_SUBTASKS; Terima induk tengah → kakek COMPLETED.
//  7. DELIVERED menahan induk: maybeCompleteParent no-op saat subtask
//     masih DELIVERED.
//
// CATATAN notifikasi: `notification.created` (TASK_DELIVERED /
// TASK_ACCEPTED / TASK_REVISION_REQUESTED) dikirim lewat SSE in-memory
// (lib/agents/events.ts) — tidak ada jejak DB-nya, sama seperti
// TASK_COMPLETED yang sudah ada. Yang di-assert di sini adalah efek
// DB-nya (AgentMessage + TaskEvent + status + tag receiverAgentId di
// payload yang sama); tampilan notifikasi di browser perlu cek visual.
//
// CATATAN race: review reject me-enqueue subtask (scheduler in-process
// ikut jalan). Status hasil reject di-assert dari BARIS YANG
// DIKEMBALIKAN reviewTaskResult (diambil sebelum enqueue), bukan dari
// baca ulang DB — baca ulang bisa sudah RUNNING/DELIVERED lagi.
// Semua data uji dihapus di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase3.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import {
  SUBTASK_DONE_STATUSES,
  hasPendingSubtasks,
  maybeCompleteParent,
  deliverSubtaskResult,
  reviewTaskResult,
  enqueueTask,
} from '../lib/agents/scheduler';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiF3${tag}-${stamp}`;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const woork = await getTenantClientForCode(WOORK_CODE);
  const woorkAny = await woork.agent.findFirst({ select: { organizationId: true } });
  if (!woorkAny) {
    console.log('FAIL  prasyarat: WOORK butuh minimal 1 agent — batal');
    process.exit(1);
  }
  const WOORK_ORG = woorkAny.organizationId;
  const USER_ID = 'uji-fase3';

  const createdAgentIds: string[] = [];
  const createdTaskIds: string[] = [];

  const mkAgent = async (name: string, reportsToId: string | null, tools: string[] = []) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji delegasi Fase 3 (data uji, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: JSON.stringify(tools),
        systemInstructions: '',
        isEnabled: true,
        reportsToId,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };
  const mkTask = async (
    agentId: string,
    title: string,
    status = 'RUNNING',
    extra: Record<string, any> = {},
  ) => {
    const t = await woork.agentTask.create({
      data: { organizationId: WOORK_ORG, title, agentId, status, ...extra },
      select: { id: true },
    });
    createdTaskIds.push(t.id);
    return t.id;
  };
  /** Tunggu status tugas mencapai salah satu yang diharapkan (poll 1 dtk). */
  const waitStatus = async (taskId: string, wanted: string[], timeoutMs = 40000) => {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
      const t = await woork.agentTask.findUnique({ where: { id: taskId }, select: { status: true } });
      last = t?.status ?? '';
      if (wanted.includes(last)) return last;
      await sleep(1000);
    }
    return last;
  };

  try {
    // --- 1. DELIVERED tidak lagi dihitung selesai ---
    check(
      '1. SUBTASK_DONE_STATUSES = COMPLETED/FAILED/CANCELLED (tanpa DELIVERED)',
      (SUBTASK_DONE_STATUSES as readonly string[]).includes('COMPLETED') &&
        !(SUBTASK_DONE_STATUSES as readonly string[]).includes('DELIVERED') &&
        (SUBTASK_DONE_STATUSES as readonly string[]).includes('FAILED') &&
        (SUBTASK_DONE_STATUSES as readonly string[]).includes('CANCELLED'),
      SUBTASK_DONE_STATUSES.join(','),
    );

    // --- setup hierarki uji: Top → Mid → Staff ---
    const topId = await mkAgent(mkName('Top'), null);
    const midId = await mkAgent(mkName('Mid'), topId, ['daftar_tugas']);
    const staffId = await mkAgent(mkName('Staff'), midId, ['daftar_tugas']);

    // --- 2. E2E scheduler: subtask selesai → DELIVERED ---
    const parent1Id = await mkTask(topId, `Induk terima uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub1Id = await mkTask(midId, `Subtask terima uji ${stamp}`, 'QUEUED', {
      parentTaskId: parent1Id,
      assignedByAgentId: topId,
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await runWithTenant(WOORK_CODE, () => enqueueTask(WOORK_ORG, sub1Id));
    const sub1Status = await waitStatus(sub1Id, ['DELIVERED']);
    check('2a. subtask QUEUED dieksekusi scheduler → DELIVERED', sub1Status === 'DELIVERED', `status=${sub1Status}`);
    const sub1 = await woork.agentTask.findUnique({
      where: { id: sub1Id },
      select: { status: true, deliveredAt: true, deliveredToAgentId: true, resultPayload: true },
    });
    check(
      '2b. DELIVERED membawa deliveredAt + deliveredToAgentId = atasan (Top)',
      sub1?.status === 'DELIVERED' && sub1?.deliveredAt !== null && sub1?.deliveredToAgentId === topId,
      JSON.stringify({ deliveredAt: sub1?.deliveredAt, deliveredToAgentId: sub1?.deliveredToAgentId }),
    );
    const msg1 = await woork.agentMessage.count({
      where: { conversationId: `dlv-${sub1Id}`, senderAgentId: midId, receiverAgentId: topId, taskId: sub1Id },
    });
    check('2c. AgentMessage dlv- ke atasan tercatat (Mid → Top)', msg1 === 1, `count=${msg1}`);
    const ev1 = await woork.taskEvent.count({
      where: { taskId: sub1Id, eventType: 'delivered' },
    });
    check('2d. TaskEvent delivered tercatat', ev1 === 1, `count=${ev1}`);
    const p1StillWaiting =
      (await woork.agentTask.findUnique({ where: { id: parent1Id }, select: { status: true } }))?.status ===
      'WAITING_SUBTASKS';
    const p1Pending = await runWithTenant(WOORK_CODE, () => hasPendingSubtasks(WOORK_ORG, parent1Id));
    check(
      '2e. induk tetap WAITING_SUBTASKS saat subtask DELIVERED (menahan)',
      p1StillWaiting && p1Pending === true,
      `status induk=${p1StillWaiting ? 'WAITING_SUBTASKS' : 'lain'} pending=${p1Pending}`,
    );
    const noopDelivered = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, parent1Id));
    check('2f. maybeCompleteParent no-op saat subtask masih DELIVERED', noopDelivered === false);

    // --- 3. Terima → subtask COMPLETED + induk COMPLETED ---
    const accepted = await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, sub1Id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 3' }),
    );
    let rp1: any = {};
    try {
      rp1 = JSON.parse(accepted.resultPayload || '{}');
    } catch {
      rp1 = {};
    }
    check(
      '3a. Terima → subtask COMPLETED + resultPayload.acceptedAt terisi',
      accepted.status === 'COMPLETED' && typeof rp1.acceptedAt === 'string' && rp1.acceptedByUserId === USER_ID,
      `status=${accepted.status} acceptedAt=${rp1.acceptedAt}`,
    );
    const ev3 = await woork.taskEvent.count({ where: { taskId: sub1Id, eventType: 'accepted' } });
    check('3b. TaskEvent accepted tercatat', ev3 === 1, `count=${ev3}`);
    const msg3 = await woork.agentMessage.count({
      where: { conversationId: `dlv-${sub1Id}`, senderAgentId: topId, receiverAgentId: midId, taskId: sub1Id },
    });
    check('3c. AgentMessage atasan→pelaksana tercatat (Top → Mid)', msg3 === 1, `count=${msg3}`);
    const p1Done = await woork.agentTask.findUnique({
      where: { id: parent1Id },
      select: { status: true, completedAt: true },
    });
    check(
      '3d. semua subtask diterima → induk COMPLETED',
      p1Done?.status === 'COMPLETED' && p1Done?.completedAt !== null,
      `status=${p1Done?.status}`,
    );

    // --- 4. Minta revisi → kerjakan ulang → DELIVERED lagi → Terima ---
    const parent2Id = await mkTask(topId, `Induk revisi uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub2Id = await mkTask(midId, `Subtask revisi uji ${stamp}`, 'QUEUED', {
      parentTaskId: parent2Id,
      assignedByAgentId: topId,
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await runWithTenant(WOORK_CODE, () => enqueueTask(WOORK_ORG, sub2Id));
    const sub2First = await waitStatus(sub2Id, ['DELIVERED']);
    check('4a. subtask revisi dieksekusi → DELIVERED (ke-1)', sub2First === 'DELIVERED', `status=${sub2First}`);
    const note = `Tolong tambahkan rincian per agent ${stamp}`;
    const rejected = await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, sub2Id, USER_ID, {
        accept: false,
        note,
        reviewerName: 'Penguji Fase 3',
      }),
    );
    let ip2: any = {};
    try {
      ip2 = JSON.parse(rejected.inputPayload || '{}');
    } catch {
      ip2 = {};
    }
    check(
      '4b. Minta revisi → QUEUED + attempts 0 + resultPayload null + deliveredAt null',
      rejected.status === 'QUEUED' &&
        (rejected as any).attempts === 0 &&
        rejected.resultPayload === null &&
        (rejected as any).deliveredAt === null,
      `status=${rejected.status} attempts=${(rejected as any).attempts}`,
    );
    check(
      '4c. catatan revisi tersimpan di inputPayload.revisionNotes (revisionCount 1)',
      Array.isArray(ip2.revisionNotes) &&
        ip2.revisionNotes.length === 1 &&
        ip2.revisionNotes[0].note === note &&
        ip2.revisionCount === 1,
      JSON.stringify(ip2.revisionNotes),
    );
    const ev4 = await woork.taskEvent.count({ where: { taskId: sub2Id, eventType: 'revision_requested' } });
    check('4d. TaskEvent revision_requested tercatat', ev4 === 1, `count=${ev4}`);
    const msg4 = await woork.agentMessage.count({
      where: { conversationId: `dlv-${sub2Id}`, senderAgentId: topId, receiverAgentId: midId },
    });
    check('4e. AgentMessage revisi ke pelaksana tercatat (isi catatan)', msg4 >= 1, `count=${msg4}`);
    // Scheduler mengeksekusi ulang (inputPayload masih punya toolKey
    // daftar_tugas; attempts 0 + resultPayload null = budget fresh).
    const sub2Second = await waitStatus(sub2Id, ['DELIVERED']);
    check('4f. subtask yang ditolak dikerjakan ulang scheduler → DELIVERED (ke-2)', sub2Second === 'DELIVERED', `status=${sub2Second}`);
    const msg4b = await woork.agentMessage.count({
      where: { conversationId: `dlv-${sub2Id}`, senderAgentId: midId, receiverAgentId: topId },
    });
    check('4g. penyerahan ke-2 mengirim AgentMessage dlv- baru (total 2)', msg4b === 2, `count=${msg4b}`);
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, sub2Id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 3' }),
    );
    const p2Done = await woork.agentTask.findUnique({ where: { id: parent2Id }, select: { status: true } });
    check('4h. setelah revisi diterima → induk COMPLETED', p2Done?.status === 'COMPLETED', `status=${p2Done?.status}`);

    // --- 5. Penjaga review ---
    let err5a = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        reviewTaskResult(WOORK_ORG, parent2Id, USER_ID, { accept: true }),
      );
    } catch (e: any) {
      err5a = String(e?.message ?? e);
    }
    check('5a. review pada tugas bukan DELIVERED DITOLAK', err5a.includes('DELIVERED'), err5a);
    const parent5Id = await mkTask(topId, `Induk jaga uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub5Id = await mkTask(midId, `Subtask jaga uji ${stamp}`, 'RUNNING', {
      parentTaskId: parent5Id,
      assignedByAgentId: topId,
    });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub5Id));
    let err5b = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        reviewTaskResult(WOORK_ORG, sub5Id, USER_ID, { accept: false, note: '   ' }),
      );
    } catch (e: any) {
      err5b = String(e?.message ?? e);
    }
    check('5b. Minta revisi tanpa catatan DITOLAK', err5b.includes('Catatan revisi wajib'), err5b);
    const sub5Still = await woork.agentTask.findUnique({ where: { id: sub5Id }, select: { status: true } });
    check('5c. subtask tetap DELIVERED setelah penolakan revisi kosong', sub5Still?.status === 'DELIVERED', `status=${sub5Still?.status}`);

    // --- 6. Rantai 2 level: induk tengah diserahkan ke atas ---
    const gpId = await mkTask(topId, `Kakek rantai uji ${stamp}`, 'WAITING_SUBTASKS');
    const mid6Id = await mkTask(midId, `Induk tengah uji ${stamp}`, 'WAITING_SUBTASKS', {
      parentTaskId: gpId,
      assignedByAgentId: topId,
    });
    const leaf6Id = await mkTask(staffId, `Daun rantai uji ${stamp}`, 'RUNNING', {
      parentTaskId: mid6Id,
      assignedByAgentId: midId,
    });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, leaf6Id));
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, leaf6Id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 3' }),
    );
    const mid6 = await woork.agentTask.findUnique({
      where: { id: mid6Id },
      select: { status: true, deliveredAt: true, deliveredToAgentId: true },
    });
    check(
      '6a. induk tengah (semua subtask diterima) → DELIVERED ke atas, bukan COMPLETED',
      mid6?.status === 'DELIVERED' && mid6?.deliveredAt !== null && mid6?.deliveredToAgentId === topId,
      `status=${mid6?.status} deliveredTo=${mid6?.deliveredToAgentId}`,
    );
    const gpStill = await woork.agentTask.findUnique({ where: { id: gpId }, select: { status: true } });
    check('6b. kakek tetap WAITING_SUBTASKS saat induk tengah DELIVERED', gpStill?.status === 'WAITING_SUBTASKS', `status=${gpStill?.status}`);
    const msg6 = await woork.agentMessage.count({
      where: { conversationId: `dlv-${mid6Id}`, senderAgentId: midId, receiverAgentId: topId },
    });
    check('6c. AgentMessage penyerahan induk tengah ke atasan tercatat', msg6 === 1, `count=${msg6}`);
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, mid6Id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 3' }),
    );
    const gpDone = await woork.agentTask.findUnique({ where: { id: gpId }, select: { status: true } });
    check('6d. Terima induk tengah → kakek COMPLETED', gpDone?.status === 'COMPLETED', `status=${gpDone?.status}`);
  } finally {
    // --- bersih-bersih ---
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, message: { contains: stamp } } }).catch(() => undefined);
    await woork.agentTask.deleteMany({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    }).catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiF3' } },
    });
    const leftoverTasks = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverTasks} tugas (harap 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-fase3] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase3] GAGAL:', e?.message ?? e);
  process.exit(1);
});
