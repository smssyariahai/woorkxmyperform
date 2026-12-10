// Verifikasi terima otomatis hasil subtask (keputusan user 2026-12-10):
// subtask DELIVERED yang sudah lewat deliveredAt + 3 menit dan belum
// diputuskan user DITERIMA OTOMATIS oleh sweep tick rutinitas —
// service-level (tanpa HTTP; logika yang diuji SAMA dengan yang dipakai
// tick scripts/kantor-routine-scheduler.ts).
//
// ANTI-RACE dengan tick cron 1 menit: fixture dibuat dengan deliveredAt
// di MASA DEPAN relatif jam nyata (realNow + 10 mnt), dan sweep fixture
// dipanggil dengan `now` = realNow + 15 mnt — jadi tick nyata (jam
// nyata) tidak pernah menyentuh fixture, sementara sweep uji melihat
// fixture sebagai "lewat jendela". Kasus E (data nyata user) memakai
// jam nyata dan jalan PALING DULU supaya tidak mengotori hitungan
// sweep fixture.
//
// Kasus:
//  A1. DELIVERED segar (deliveredAt = testNow - 1 mnt) TIDAK diterima.
//  A2. DELIVERED lewat jendela (deliveredAt = testNow - 5 mnt) →
//      COMPLETED + resultPayload.acceptedBy='auto' + event `accepted`
//      payload {auto:true} + AgentMessage + induk WAITING_SUBTASKS →
//      COMPLETED.
//  B.  Minta revisi dalam jendela → subtask QUEUED lagi (di-assert dari
//      baris yang dikembalikan reviewTaskResult, sebelum worker
//      in-process sempat mengeksekusi ulang) → sweep TIDAK menerima.
//  C.  Terima manual dalam jendela → COMPLETED + tepat 1 event
//      `accepted` (manual) → sweep TIDAK double-accept (accepted: 0).
//  D.  Delivery ditunda (DELIVERED tanpa sesi pengantaran — dibuat
//      langsung via DB, atasan tidak di meja) → tetap auto-accept
//      setelah deliveredAt + 3 menit (pemicu deliveredAt, bukan sesi).
//  E.  Rantai user 2026-12-10 15:44 yang sedang macet: 2 subtask Eko
//      (DELIVERED 15:45:44 + 15:47:02, belum diterima) ikut
//      terselesaikan sweep → COMPLETED auto; induk Citra keluar dari
//      WAITING_SUBTASKS (finalize → DELIVERED ke Aria). Bila keduanya
//      sudah diterima manual / sudah dibereskan tick cron sebelum skrip
//      jalan, kasus ini lolos dengan catatan (rantai sudah beres).
//  F.  Idempotensi: sweep kedua langsung setelah yang pertama →
//      accepted: 0, tidak ada event `accepted` ganda.
//
// Semua data uji (fixture) dihapus di finally; staging kembali seperti
// semula — KECUALI kasus E yang memang bertujuan membereskan rantai
// user yang macet (itu perilaku fitur yang diminta).
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-autoaccept.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { prisma as legacyPrisma } from '../lib/db';
import {
  AUTO_ACCEPT_AFTER_MINUTES,
  STALE_RUNNING_MINUTES,
  STUCK_QUEUED_MINUTES,
  autoAcceptExpiredDeliveries,
  drainStuckQueuedTasks,
  recoverStaleRunningTasks,
  reviewTaskResult,
  sweepOrphanedTasks,
} from '../lib/agents/scheduler';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiAA${tag}-${stamp}`;

let pass = 0;
let fail = 0;
let skipped = 0;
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
  const USER_ID = 'uji-autoaccept';

  const createdAgentIds: string[] = [];
  const createdTaskIds: string[] = [];

  const mkAgent = async (name: string, reportsToId: string | null, tools: string[] = []) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji auto-accept (data uji, dihapus otomatis)',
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
  const getTask = (id: string) =>
    woork.agentTask.findUnique({
      where: { id },
      select: { id: true, status: true, resultPayload: true, deliveredAt: true },
    });
  const countEvents = (taskId: string, eventType: string) =>
    woork.taskEvent.count({ where: { taskId, eventType } });

  // Jendela auto-accept = 3 menit (sama dengan sesi pengantaran).
  check('0. AUTO_ACCEPT_AFTER_MINUTES = 3', AUTO_ACCEPT_AFTER_MINUTES === 3, String(AUTO_ACCEPT_AFTER_MINUTES));

  // Jam uji fixture: 15 menit di depan jam nyata (lihat header).
  const realNow = Date.now();
  const testNow = new Date(realNow + 15 * 60 * 1000);
  const sweepTest = () => runWithTenant(WOORK_CODE, () => autoAcceptExpiredDeliveries(WOORK_ORG, testNow));
  const sweepReal = () => runWithTenant(WOORK_CODE, () => autoAcceptExpiredDeliveries(WOORK_ORG, new Date()));

  const topId = await mkAgent(mkName('Top'), null);
  const midId = await mkAgent(mkName('Mid'), topId, ['daftar_tugas']);

  try {
    // --- E (jalan dulu, data nyata). Rantai user 15:44 yang macet ---
    // Baca dulu keadaan macetnya, BARU sweep — supaya tidak ada
    // subtask DELIVERED kedaluwarsa lain yang tersisa dan mengotori
    // hitungan sweep fixture (A1/A2/D/F).
    const eko = await woork.agent.findFirst({ where: { name: 'Eko' }, select: { id: true } });
    const citraTask = await woork.agentTask.findFirst({
      where: { organizationId: WOORK_ORG, title: 'Laporan Kinerja Teknis Mingguan', status: 'WAITING_SUBTASKS' },
      select: { id: true, status: true },
      orderBy: { createdAt: 'desc' },
    });
    const ekoStuck = eko
      ? await woork.agentTask.findMany({
          where: {
            organizationId: WOORK_ORG, agentId: eko.id, status: 'DELIVERED',
            title: { in: ['Pemeriksaan Status Sistem', 'Pemeriksaan Daftar Tugas Teknis'] },
          },
          select: { id: true, title: true, status: true, deliveredAt: true },
          orderBy: { deliveredAt: 'asc' },
        })
      : [];
    const rE0 = await sweepReal();
    if (ekoStuck.length === 0) {
      const ekoDone = eko
        ? await woork.agentTask.findMany({
            where: {
              organizationId: WOORK_ORG, agentId: eko.id, status: 'COMPLETED',
              title: { in: ['Pemeriksaan Status Sistem', 'Pemeriksaan Daftar Tugas Teknis'] },
            },
            select: { id: true },
          })
        : [];
      check(
        'E. Rantai 15:44 sudah beres sebelum skrip (2 subtask Eko COMPLETED)',
        ekoDone.length === 2,
        `COMPLETED=${ekoDone.length}/2, sweepAwalAccepted=${rE0.accepted}`,
      );
    } else {
      const rE = rE0;
      const afterE = await woork.agentTask.findMany({
        where: { id: { in: ekoStuck.map((t) => t.id) } },
        select: { id: true, status: true, resultPayload: true },
      });
      const allAuto = afterE.every((t) => {
        try { return JSON.parse(t.resultPayload || '{}').acceptedBy === 'auto'; } catch { return false; }
      });
      check(
        `E. Sweep membereskan ${ekoStuck.length} subtask Eko yang macet → COMPLETED auto`,
        afterE.length === ekoStuck.length && afterE.every((t) => t.status === 'COMPLETED') && allAuto && rE.accepted >= ekoStuck.length,
        `status=${afterE.map((t) => t.status).join(',')}, sweepAccepted=${rE.accepted}`,
      );
      // Induk Citra harus keluar dari WAITING_SUBTASKS (finalize →
      // DELIVERED ke Aria via worker in-process; tunggu sampai 60 dtk).
      if (citraTask) {
        let citraStatus = 'WAITING_SUBTASKS';
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          const c = await woork.agentTask.findUnique({ where: { id: citraTask.id }, select: { status: true } });
          citraStatus = c?.status ?? '';
          if (citraStatus !== 'WAITING_SUBTASKS') break;
          await sleep(2000);
        }
        check(
          'E2. Induk Citra keluar dari WAITING_SUBTASKS (finalize → diserahkan ke Aria)',
          citraStatus !== 'WAITING_SUBTASKS',
          `status=${citraStatus}`,
        );
      } else {
        check('E2. Induk Citra ditemukan (WAITING_SUBTASKS)', false, 'tidak ditemukan');
      }
    }

    // --- A1. DELIVERED segar TIDAK diterima ---
    // deliveredAt = testNow - 1 mnt (di dalam jendela 3 menit).
    const parentA1 = await mkTask(topId, `Induk segar uji ${stamp}`, 'WAITING_SUBTASKS');
    const freshId = await mkTask(midId, `Subtask segar uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentA1,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 1 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 1 * 60 * 1000),
    });
    const rA1 = await sweepTest();
    const freshAfter = await getTask(freshId);
    check(
      'A1. DELIVERED segar (dalam jendela) TIDAK diterima sweep',
      freshAfter?.status === 'DELIVERED' && rA1.accepted === 0,
      `status=${freshAfter?.status}, accepted=${rA1.accepted}`,
    );

    // --- A2. DELIVERED lewat jendela → auto-accept + induk lanjut ---
    const parentA2 = await mkTask(topId, `Induk lewat-jendela uji ${stamp}`, 'WAITING_SUBTASKS');
    const staleId = await mkTask(midId, `Subtask lewat-jendela uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentA2,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 5 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 5 * 60 * 1000),
    });
    const rA2 = await sweepTest();
    const staleAfter = await getTask(staleId);
    let rpA2: Record<string, any> = {};
    try { rpA2 = JSON.parse(staleAfter?.resultPayload || '{}'); } catch { rpA2 = {}; }
    const evA2 = await woork.taskEvent.findMany({
      where: { taskId: staleId, eventType: 'accepted' },
      select: { payload: true },
    });
    let payloadA2: Record<string, any> = {};
    try { payloadA2 = JSON.parse(evA2[0]?.payload || '{}'); } catch { payloadA2 = {}; }
    const parentA2After = await getTask(parentA2);
    check(
      'A2. DELIVERED lewat jendela → COMPLETED + acceptedBy=auto',
      staleAfter?.status === 'COMPLETED' && rpA2.acceptedBy === 'auto' && typeof rpA2.acceptedAt === 'string',
      `status=${staleAfter?.status}, acceptedBy=${rpA2.acceptedBy}`,
    );
    check(
      'A2b. Event accepted berpenanda auto',
      evA2.length === 1 && payloadA2.auto === true && payloadA2.acceptedBy === 'auto',
      `events=${evA2.length}, payload=${JSON.stringify(payloadA2)}`,
    );
    check(
      'A2c. Induk WAITING_SUBTASKS lanjut → COMPLETED (semua subtask diterima)',
      parentA2After?.status === 'COMPLETED',
      `status=${parentA2After?.status}`,
    );
    check('A2d. Sweep menerima yang lewat jendela (≥1)', rA2.accepted >= 1, `accepted=${rA2.accepted}`);

    // --- B. Minta revisi dalam jendela → TIDAK auto-accept ---
    const parentB = await mkTask(topId, `Induk revisi uji ${stamp}`, 'WAITING_SUBTASKS');
    const revId = await mkTask(midId, `Subtask revisi uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentB,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 5 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 5 * 60 * 1000),
    });
    // Di-assert dari baris yang dikembalikan reviewTaskResult (diambil
    // sebelum enqueue — worker in-process bisa mengeksekusi ulang
    // subtask QUEUED kapan saja; pola yang sama dengan Fase 3).
    const rejected = await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, revId, USER_ID, { accept: false, note: 'kurang detail', reviewerName: 'Penguji' }),
    );
    const evAcceptedB = await countEvents(revId, 'accepted');
    check(
      'B. Minta revisi dalam jendela → subtask QUEUED lagi, tanpa event accepted',
      (rejected as any).status === 'QUEUED' && evAcceptedB === 0,
      `status=${(rejected as any).status}, acceptedEvents=${evAcceptedB}`,
    );
    const beforeSweepB = await getTask(revId);
    const rB = await sweepTest();
    check(
      'B2. Sweep tidak menerima subtask yang sedang revisi',
      beforeSweepB?.status !== 'QUEUED' || rB.accepted === 0,
      `statusSaatSweep=${beforeSweepB?.status}, sweepAccepted=${rB.accepted}`,
    );

    // --- C. Terima manual dalam jendela → TIDAK double-accept ---
    const parentC = await mkTask(topId, `Induk manual uji ${stamp}`, 'WAITING_SUBTASKS');
    const manId = await mkTask(midId, `Subtask manual uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentC,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 5 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 5 * 60 * 1000),
    });
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, manId, USER_ID, { accept: true, reviewerName: 'Penguji' }),
    );
    const rC = await sweepTest();
    const manAfter = await getTask(manId);
    const evAcceptedC = await countEvents(manId, 'accepted');
    let rpC: Record<string, any> = {};
    try { rpC = JSON.parse(manAfter?.resultPayload || '{}'); } catch { rpC = {}; }
    check(
      'C. Terima manual → COMPLETED + tepat 1 event accepted (manual), sweep tidak double-accept',
      manAfter?.status === 'COMPLETED' && evAcceptedC === 1 && rpC.acceptedByUserId === USER_ID,
      `status=${manAfter?.status}, acceptedEvents=${evAcceptedC}, acceptedByUserId=${rpC.acceptedByUserId}, sweepAccepted=${rC.accepted}`,
    );

    // --- D. Delivery ditunda (tanpa sesi) → tetap auto-accept ---
    // Subtask dibuat langsung via DB (tidak lewat deliverSubtaskResult,
    // jadi tidak ada sesi Delivering / event delivery_started) —
    // membuktikan pemicu adalah deliveredAt, bukan sesi.
    const parentD = await mkTask(topId, `Induk tunda uji ${stamp}`, 'WAITING_SUBTASKS');
    const defId = await mkTask(midId, `Subtask tunda uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentD,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 10 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 10 * 60 * 1000),
    });
    const rD = await sweepTest();
    const defAfter = await getTask(defId);
    check(
      'D. Delivery ditunda (tanpa sesi) → tetap auto-accept setelah deliveredAt+3 mnt',
      defAfter?.status === 'COMPLETED' && rD.accepted >= 1,
      `status=${defAfter?.status}, accepted=${rD.accepted}`,
    );

    // --- F. Idempotensi: drain dulu, lalu sweep kedua → accepted 0 ---
    await sweepTest();
    const rF = await sweepTest();
    check('F. Sweep kedua langsung → accepted: 0 (tidak ada double-accept)', rF.accepted === 0, `accepted=${rF.accepted}`);

    // --- G. Drain antrean macet: finalize QUEUED yang diantrekan dari
    // proses tick tidak pernah jalan tanpa drain (setImmediate gugur di
    // process.exit) — drain mengeksekusinya langsung. updatedAt dibuat
    // di masa depan relatif jam nyata (seperti fixture sweep) supaya
    // tick cron nyata tidak menyentuh fixture ini.
    check('G0. STUCK_QUEUED_MINUTES = 2', STUCK_QUEUED_MINUTES === 2, String(STUCK_QUEUED_MINUTES));
    const stuckId = await mkTask(midId, `Tugas macet uji ${stamp}`, 'QUEUED', {
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await woork.agentTask.update({
      where: { id: stuckId },
      data: { updatedAt: new Date(testNow.getTime() - 5 * 60 * 1000) },
    });
    const freshAgentId = await mkAgent(mkName('Fresh'), topId, ['daftar_tugas']);
    const freshQId = await mkTask(freshAgentId, `Tugas segar QUEUED uji ${stamp}`, 'QUEUED', {
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    // Penjaga anti-race: agent tugas segar dibuat SIBUK (punya tugas
    // RUNNING dummy) — worker latar (setImmediate lanjutan
    // processQueueInner) melewati tugasnya karena agent sibuk, jadi
    // status QUEUED-nya tidak berubah di tengah uji. Dummy ini ikut
    // dihapus di finally; orphan sweep hanya jalan saat server start.
    await mkTask(freshAgentId, `Tugas RUNNING dummy uji ${stamp}`, 'RUNNING', {
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await woork.agentTask.update({
      where: { id: freshQId },
      data: { updatedAt: new Date(testNow.getTime() - 1 * 60 * 1000) },
    });
    const rG = await runWithTenant(WOORK_CODE, () => drainStuckQueuedTasks(WOORK_ORG, testNow));
    const stuckAfter = await getTask(stuckId);
    const freshQAfter = await getTask(freshQId);
    check(
      'G. Drain mengeksekusi tugas QUEUED macet (>2 mnt) → COMPLETED',
      stuckAfter?.status === 'COMPLETED' && rG.processed >= 1,
      `status=${stuckAfter?.status}, processed=${rG.processed}`,
    );
    check(
      'G2. Drain TIDAK menyentuh tugas QUEUED segar (<2 mnt, urusan server)',
      freshQAfter?.status === 'QUEUED',
      `status=${freshQAfter?.status}`,
    );

    // --- G3. Tick lewati finalize (skipFinalize): finalize induk hanya
    // dikerjakan server (interval drain) — tick pernah mati di tengah
    // sintesis AI (Citra yatim RUNNING).
    const finId = await mkTask(midId, `Finalize macet uji ${stamp}`, 'QUEUED', {
      inputPayload: JSON.stringify({ finalize: true, toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await woork.agentTask.update({
      where: { id: finId },
      data: { updatedAt: new Date(testNow.getTime() - 5 * 60 * 1000) },
    });
    const rG3 = await runWithTenant(WOORK_CODE, () => drainStuckQueuedTasks(WOORK_ORG, testNow, 3, { skipFinalize: true }));
    const finAfter = await getTask(finId);
    check(
      'G3. Drain tick (skipFinalize) TIDAK mengeksekusi finalize macet — tetap QUEUED untuk server',
      finAfter?.status === 'QUEUED',
      `status=${finAfter?.status}, processed=${rG3.processed}`,
    );

    // --- I. Defer: sweep auto-accept TIDAK mengeksekusi finalize induk
    // di proses tick (setImmediate worker yang sempat mengklaim lalu mati
    // bersama process.exit meninggalkan finalize yatim RUNNING) — induk
    // hanya diantrekan ulang (QUEUED + finalize:true) untuk interval
    // drain server.
    const parentI = await mkTask(topId, `Induk defer uji ${stamp}`, 'WAITING_SUBTASKS', {
      inputPayload: JSON.stringify({
        command: `Perintah defer uji ${stamp}`,
        useAi: false,
        decomposition: { subtaskIds: ['x'], finalizeDone: false },
      }),
    });
    const subI = await mkTask(midId, `Subtask defer uji ${stamp}`, 'DELIVERED', {
      parentTaskId: parentI,
      assignedByAgentId: topId,
      deliveredToAgentId: topId,
      deliveredAt: new Date(testNow.getTime() - 5 * 60 * 1000),
      completedAt: new Date(testNow.getTime() - 5 * 60 * 1000),
    });
    // Perbarui marker decomposition induk agar menunjuk subtask nyata.
    await woork.agentTask.update({
      where: { id: parentI },
      data: { inputPayload: JSON.stringify({
        command: `Perintah defer uji ${stamp}`,
        useAi: false,
        decomposition: { subtaskIds: [subI], finalizeDone: false },
      }) },
    });
    await sweepTest();
    const parentIAfter = await woork.agentTask.findUnique({
      where: { id: parentI },
      select: { status: true, inputPayload: true },
    });
    let ipI: Record<string, any> = {};
    try { ipI = JSON.parse(parentIAfter?.inputPayload || '{}'); } catch { ipI = {}; }
    check(
      'I. Sweep auto-accept hanya antrekan ulang finalize (QUEUED + finalize:true), TIDAK dieksekusi di proses tick',
      parentIAfter?.status === 'QUEUED' && ipI.finalize === true,
      `status=${parentIAfter?.status}, finalize=${ipI.finalize}`,
    );

    // --- J. Recover RUNNING yatim: tugas RUNNING yang updatedAt-nya
    // sudah >10 menit (proses pelaksana pasti mati) diantrekan ulang;
    // yang segar tidak disentuh. CATATAN: panggilan ini menyapu semua
    // tenant — finalize induk Aria yang yatim RUNNING sejak 16:42 ikut
    // terpulihkan di sini (itu memang pemulihan yang diinginkan).
    check('J0. STALE_RUNNING_MINUTES = 10', STALE_RUNNING_MINUTES === 10, String(STALE_RUNNING_MINUTES));
    const staleRunId = await mkTask(midId, `Tugas RUNNING yatim uji ${stamp}`, 'RUNNING', {
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await woork.agentTask.update({
      where: { id: staleRunId },
      data: { updatedAt: new Date(testNow.getTime() - 15 * 60 * 1000) },
    });
    const freshRunId = await mkTask(midId, `Tugas RUNNING segar uji ${stamp}`, 'RUNNING', {
      inputPayload: JSON.stringify({ toolKey: 'daftar_tugas', toolArgs: {}, useAi: false }),
    });
    await woork.agentTask.update({
      where: { id: freshRunId },
      data: { updatedAt: new Date(testNow.getTime() - 1 * 60 * 1000) },
    });
    const rJ = await recoverStaleRunningTasks(testNow);
    const staleRunAfter = await getTask(staleRunId);
    const freshRunAfter = await getTask(freshRunId);
    check(
      'J. Recover: RUNNING yatim (>10 mnt) → QUEUED lagi; RUNNING segar tidak disentuh',
      staleRunAfter?.status === 'QUEUED' && freshRunAfter?.status === 'RUNNING' && rJ.recovered >= 1,
      `yatim=${staleRunAfter?.status}, segar=${freshRunAfter?.status}, recovered=${rJ.recovered}`,
    );

    // --- H. Orphan sweep lanjutkan induk: subtask RUNNING yang yatim
    // (server restart) ditandai FAILED + induk WAITING_SUBTASKS lanjut
    // (sebelum perbaikan, induk macet selamanya karena sweep tidak
    // memanggil maybeCompleteParent).
    // Guard: bila ada tugas RUNNING asing di WOORK (mis. finalize yang
    // sedang ditangani) atau di legacy, SKIP — sweep menyapu semua
    // tenant + legacy, jangan ganggu tugas nyata.
    const foreignRunning = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, status: 'RUNNING', id: { notIn: createdTaskIds } },
    });
    const legacyRunning = await legacyPrisma.agentTask.count({ where: { status: 'RUNNING' } });
    if (foreignRunning > 0 || legacyRunning > 0) {
      skipped += 1;
      console.log(`SKIP  H. Orphan sweep — ada ${foreignRunning} tugas RUNNING asing di WOORK / ${legacyRunning} di legacy (dilewati supaya tidak ganggu tugas nyata)`);
    } else {
      const parentH = await mkTask(topId, `Induk yatim uji ${stamp}`, 'WAITING_SUBTASKS');
      const childH = await mkTask(midId, `Subtask yatim uji ${stamp}`, 'RUNNING', {
        parentTaskId: parentH,
        assignedByAgentId: topId,
      });
      await sweepOrphanedTasks();
      const childHAfter = await getTask(childH);
      const parentHAfter = await getTask(parentH);
      check(
        'H. Orphan sweep: subtask RUNNING yatim → FAILED + induk lanjut → COMPLETED',
        childHAfter?.status === 'FAILED' && parentHAfter?.status === 'COMPLETED',
        `subtask=${childHAfter?.status}, induk=${parentHAfter?.status}`,
      );
    }

    // Beri worker latar (setImmediate lanjutan processQueueInner) waktu
    // selesai mengeksekusi tugas QUEUED lain (mis. subtask revisi kasus
    // B) SEBELUM finally menghapus fixture — kalau tidak, penghapusan
    // bisa beradu dengan eksekusi dan melempar P2025.
    await sleep(5000);
  } finally {
    // Bersihkan HANYA data fixture (bukan rantai user kasus E).
    if (createdTaskIds.length > 0) {
      await woork.agentMessage.deleteMany({ where: { taskId: { in: createdTaskIds } } }).catch(() => {});
      await woork.taskEvent.deleteMany({ where: { taskId: { in: createdTaskIds } } }).catch(() => {});
      await woork.agentTask.deleteMany({ where: { id: { in: createdTaskIds } } }).catch(() => {});
    }
    if (createdAgentIds.length > 0) {
      await woork.agent.deleteMany({ where: { id: { in: createdAgentIds } } }).catch(() => {});
    }
  }

  console.log(`\n${pass} PASS, ${fail} FAIL, ${skipped} SKIP`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
