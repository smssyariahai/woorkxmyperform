// Verifikasi Fase 4 alur delegasi tugas berjenjang — pengantaran fisik 3D
// (state Delivering + sesi 3 menit ke meja atasan + tunda bila atasan
// tidak di meja + recovery state basi).
//
// Service-level + murni (tanpa HTTP: route GET /api/kantor/office butuh
// sesi login; logika override yang dipakai route — applyDeliveryOverride
// — diuji langsung di sini, dan placementFor menguji penempatan 3D-nya).
//
// Kasus:
//  1. Transisi state machine Delivering (masuk/keluar + yang dilarang).
//  2. Prioritas Delivering = assignedTask (rutinitas tidak memutus,
//     salat/briefing boleh).
//  3. placementFor: pengantar berdiri di samping kursi atasan (offset
//     0,9 m, menghadap atasan, tidak duduk); fallback ke meja sendiri
//     bila kursi atasan tak dikenal / tanpa deliveryTo.
//  4. E2E: subtask RUNNING -> deliverSubtaskResult -> DELIVERED + sesi
//     Delivering 3 menit (metadata atasan) + event delivery_started.
//  5. applyDeliveryOverride (murni): override benar (state/ruangan/
//     label/deliveryTo); sesi kedaluwarsa diabaikan; atasan salat ->
//     tidak override; pengantar salat -> tidak override; pengantar
//     punya tugas aktif -> tidak override.
//  6. Atasan salat (activity Praying) -> DELIVERED tapi TIDAK ada sesi
//     + event delivery_deferred (sekali); setelah atasan kembali,
//     maybeStartDelivery memulai sesi.
//  7. Atasan istirahat (sesi RESTING nyata) -> isSuperiorAtDesk false +
//     ditunda; setelah sesi dihapus, retryDeferredDeliveries memulai sesi.
//  8. Review Terima -> sesi pengantaran berakhir (agent kembali ke meja).
//  9. Simulasi reset VM: endsAt dimundurkan (basi) -> recoverStale-
//     ActivityStates menghapus baris; tidak ada state basi tersisa.
// 10. Durasi sesi = 3 menit (dalam rentang 2-5 menit).
//
// CATATAN race: scheduler rutinitas 1 menit ikut jalan di staging.
// - Baris Delivering dilindungi guard Fase 4 di tick (tidak ditimpa
//   rutinitas); baris Praying uji diberi endsAt +10 menit supaya tick
//   mempertahankannya (resolveSwitch keep).
// - Tick bisa memulai sendiri pengantaran yang ditunda begitu atasan
//   kembali — assert di kasus 6/7 memeriksa BARIS SESI-nya, bukan
//   nilai kembalian pemanggilan eksplisit.
// Semua data uji dihapus di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase4.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { deliverSubtaskResult, reviewTaskResult } from '../lib/agents/scheduler';
import {
  canTransition,
  clearActivityState,
  recoverStaleActivityStates,
  transitionActivity,
} from '../lib/kantor/activity-state';
import { kindOfState, resolveSwitch } from '../lib/kantor/priority';
import {
  DELIVERY_DEFER_WINDOW_MINUTES,
  DELIVERY_DURATION_MINUTES,
  applyDeliveryOverride,
  endDeliverySession,
  isSuperiorAtDesk,
  maybeStartDelivery,
  retryDeferredDeliveries,
} from '../lib/kantor/delivery';
import {
  createLayout,
  placementFor,
} from '../components/kantor/scene/office3d-layout';
import type { KantorStation } from '../lib/kantor/types';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiF4${tag}-${stamp}`;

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

function mkStation(over: Partial<KantorStation> & { id: string; name: string; seat: number }): KantorStation {
  return {
    role: 'Penguji',
    avatarColor: '#888888',
    room: 'Workspace',
    roomPosition: 'desk',
    state: 'Available',
    currentTask: null,
    recentActivity: null,
    activity: null,
    skills: [],
    tools: [],
    description: null,
    systemInstructions: null,
    department: null,
    workstationId: null,
    ...over,
  };
}

async function main() {
  const woork = await getTenantClientForCode(WOORK_CODE);
  const woorkAny = await woork.agent.findFirst({ select: { organizationId: true } });
  if (!woorkAny) {
    console.log('FAIL  prasyarat: WOORK butuh minimal 1 agent — batal');
    process.exit(1);
  }
  const WOORK_ORG = woorkAny.organizationId;
  const USER_ID = 'uji-fase4';

  const createdAgentIds: string[] = [];
  const createdTaskIds: string[] = [];
  const createdSessionIds: string[] = [];

  const mkAgent = async (name: string, reportsToId: string | null, tools: string[] = []) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji delegasi Fase 4 (data uji, dihapus otomatis)',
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
  const deliveryRow = async (agentId: string) =>
    woork.agentActivityState.findUnique({ where: { agentId } });

  try {
    // --- 1. Transisi state machine ---
    check(
      '1a. masuk Delivering dari Working/Available/Returning/Idle/Resting',
      canTransition('Working', 'Delivering') &&
        canTransition('Available', 'Delivering') &&
        canTransition('Returning', 'Delivering') &&
        canTransition('Idle', 'Delivering') &&
        canTransition('Resting', 'Delivering'),
    );
    check(
      '1b. DILARANG masuk Delivering dari Praying/Briefing/Sleeping/transit lift',
      !canTransition('Praying', 'Delivering') &&
        !canTransition('Briefing', 'Delivering') &&
        !canTransition('Sleeping', 'Delivering') &&
        !canTransition('AfterWork', 'Delivering') &&
        !canTransition('WaitingElevator', 'Delivering') &&
        !canTransition('InElevator', 'Delivering'),
      'salat/briefing/tidur/lift tidak boleh disela pengantaran',
    );
    check(
      '1c. keluar Delivering ke Available/Working/Idle + sesi Praying/Briefing',
      canTransition('Delivering', 'Available') &&
        canTransition('Delivering', 'Working') &&
        canTransition('Delivering', 'Idle') &&
        canTransition('Delivering', 'Praying') &&
        canTransition('Delivering', 'Briefing'),
    );

    // --- 2. Prioritas ---
    check(
      '2a. kindOfState(Delivering) = assignedTask',
      kindOfState('Delivering') === 'assignedTask',
      kindOfState('Delivering'),
    );
    check(
      '2b. rutinitas (recreation/standby) TIDAK memutus Delivering (keep)',
      resolveSwitch('Delivering', 'recreation') === 'keep' &&
        resolveSwitch('Delivering', 'standby') === 'keep',
    );
    check(
      '2c. salat BOLEH memutus Delivering (switch)',
      resolveSwitch('Delivering', 'prayer') === 'switch',
    );

    // --- 3. placementFor (murni) ---
    const supName = mkName('Atasan3D');
    const sup3d = mkStation({ id: 'sup-3d', name: supName, seat: 1, state: 'Working' });
    const del3d = mkStation({
      id: 'del-3d', name: mkName('Antar3D'), seat: 2, state: 'Delivering', room: 'Workspace', roomPosition: 'desk',
      deliveryTo: { agentId: 'sup-3d', name: supName, seat: 1 },
    });
    const layout3d = createLayout([sup3d, del3d]);
    const chair = layout3d.deskForSeat.get(1)?.placement;
    const placed = placementFor(del3d, layout3d);
    const distToChair = chair
      ? Math.hypot(placed.position[0] - chair.position[0], placed.position[2] - chair.position[2])
      : -1;
    const expectedFacing = chair ? chair.facing - Math.PI / 2 : 0;
    check(
      '3a. placementFor Delivering: berdiri 0,9 m di samping kursi atasan, menghadap atasan, tidak duduk',
      !!chair &&
        Math.abs(distToChair - 0.9) < 0.01 &&
        Math.abs(placed.facing - expectedFacing) < 0.001 &&
        placed.seated === false &&
        placed.position[1] === chair.position[1],
      `jarak=${distToChair.toFixed(3)} facing=${placed.facing.toFixed(3)} seated=${placed.seated}`,
    );
    const ownChair = layout3d.deskForSeat.get(2)?.placement;
    const fallbackUnknown = placementFor(
      mkStation({ id: 'del-x', name: 'X', seat: 2, state: 'Delivering', deliveryTo: { agentId: 'nope', name: 'Tak ada', seat: 99 } }),
      layout3d,
    );
    check(
      '3b. kursi atasan tak dikenal -> fallback ke meja sendiri',
      !!ownChair &&
        fallbackUnknown.position[0] === ownChair.position[0] &&
        fallbackUnknown.position[2] === ownChair.position[2],
    );
    const fallbackNoTarget = placementFor(
      mkStation({ id: 'del-y', name: 'Y', seat: 2, state: 'Delivering' }),
      layout3d,
    );
    check(
      '3c. tanpa deliveryTo -> meja sendiri',
      !!ownChair &&
        fallbackNoTarget.position[0] === ownChair.position[0] &&
        fallbackNoTarget.position[2] === ownChair.position[2],
    );

    // --- setup hierarki uji: Top -> Mid -> Staff ---
    const topId = await mkAgent(mkName('Top'), null);
    const midId = await mkAgent(mkName('Mid'), topId, ['daftar_tugas']);
    const staffId = await mkAgent(mkName('Staff'), midId, ['daftar_tugas']);
    const topName = mkName('Top');
    void staffId;

    // --- 4. E2E: deliver -> sesi Delivering ---
    const parent4Id = await mkTask(topId, `Induk antar uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub4Id = await mkTask(midId, `Subtask antar uji ${stamp}`, 'RUNNING', {
      parentTaskId: parent4Id,
      assignedByAgentId: topId,
    });
    const before4 = Date.now();
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub4Id));
    const sub4 = await woork.agentTask.findUnique({ where: { id: sub4Id }, select: { status: true } });
    check('4a. subtask RUNNING diserahkan -> DELIVERED', sub4?.status === 'DELIVERED', `status=${sub4?.status}`);
    const row4 = await deliveryRow(midId);
    const endsInMin = row4?.endsAt ? (row4.endsAt.getTime() - before4) / 60000 : -1;
    let meta4: any = {};
    try { meta4 = (row4?.metadata ?? {}) as any; } catch { meta4 = {}; }
    check(
      '4b. sesi Delivering dibuat untuk pelaksana (endsAt ~3 menit, metadata atasan = Top)',
      row4?.activity === 'Delivering' &&
        endsInMin >= 2.5 && endsInMin <= 3.5 &&
        meta4.deliveredToAgentId === topId,
      `activity=${row4?.activity} endsInMin=${endsInMin.toFixed(2)} deliveredTo=${meta4.deliveredToAgentId}`,
    );
    const ev4 = await woork.taskEvent.count({ where: { taskId: sub4Id, eventType: 'delivery_started' } });
    check('4c. TaskEvent delivery_started tercatat', ev4 === 1, `count=${ev4}`);
    check('4d. DELIVERY_DURATION_MINUTES = 3 (dalam rentang 2-5 menit)', DELIVERY_DURATION_MINUTES === 3, `durasi=${DELIVERY_DURATION_MINUTES}`);
    check('4e. jendela tunda 30 menit', DELIVERY_DEFER_WINDOW_MINUTES === 30, `jendela=${DELIVERY_DEFER_WINDOW_MINUTES}`);
    // Bersihkan sesi 4 supaya tidak mengganggu kasus berikut.
    await runWithTenant(WOORK_CODE, () => endDeliverySession(woork as any, midId));

    // --- 5. applyDeliveryOverride (murni) ---
    const sup5 = mkStation({ id: topId, name: topName, seat: 1, state: 'Working', room: 'Tech Cluster', roomPosition: 'tech-desk' });
    const del5 = mkStation({ id: midId, name: mkName('Mid'), seat: 2, state: 'Available', room: 'Workspace', roomPosition: 'desk' });
    const now5 = new Date();
    const liveRow = { activity: 'Delivering', endsAt: new Date(now5.getTime() + 3 * 60000), metadata: { kind: 'delivery', taskId: sub4Id, deliveredToAgentId: topId } };
    const stations5 = [sup5, del5];
    const n5 = applyDeliveryOverride(stations5, new Map([[midId, liveRow]]), new Set(), now5);
    check(
      '5a. override: pengantar -> Delivering di ruangan atasan + label + deliveryTo',
      n5 === 1 &&
        del5.state === 'Delivering' &&
        del5.room === 'Tech Cluster' &&
        del5.roomPosition === 'desk' &&
        del5.activity === `Mengantar hasil ke ${topName}` &&
        del5.deliveryTo?.agentId === topId &&
        del5.deliveryTo?.seat === 1,
      `count=${n5} state=${del5.state} room=${del5.room} activity=${del5.activity}`,
    );
    const staleRow = { activity: 'Delivering', endsAt: new Date(now5.getTime() - 60000), metadata: { deliveredToAgentId: topId } };
    const del5b = mkStation({ id: midId, name: 'M', seat: 2, state: 'Available' });
    const n5b = applyDeliveryOverride([sup5, del5b], new Map([[midId, staleRow]]), new Set(), now5);
    check('5b. sesi kedaluwarsa (endsAt lewat) DIABAIKAN snapshot', n5b === 0 && del5b.state === 'Available', `count=${n5b} state=${del5b.state}`);
    const sup5Pray = mkStation({ id: topId, name: topName, seat: 1, state: 'Praying', room: 'Musala', roomPosition: 'musala-saf' });
    const del5c = mkStation({ id: midId, name: 'M', seat: 2, state: 'Available' });
    const n5c = applyDeliveryOverride([sup5Pray, del5c], new Map([[midId, liveRow]]), new Set(), now5);
    check('5c. atasan sedang salat -> TIDAK di-override (pengantar tetap di mejanya)', n5c === 0 && del5c.state === 'Available', `count=${n5c}`);
    const del5d = mkStation({ id: midId, name: 'M', seat: 2, state: 'Praying', room: 'Musala', roomPosition: 'musala-saf' });
    const n5d = applyDeliveryOverride([sup5, del5d], new Map([[midId, liveRow]]), new Set(), now5);
    check('5d. pengantar sedang salat -> sesi tidak di-override', n5d === 0 && del5d.state === 'Praying', `count=${n5d}`);
    const del5e = mkStation({ id: midId, name: 'M', seat: 2, state: 'Working' });
    const n5e = applyDeliveryOverride([sup5, del5e], new Map([[midId, liveRow]]), new Set([midId]), now5);
    check('5e. pengantar punya tugas aktif -> tidak di-override (tugas menang)', n5e === 0 && del5e.state === 'Working', `count=${n5e}`);

    // --- 6. Atasan salat -> ditunda, lalu dimulai saat kembali ---
    await transitionActivity(woork as any, WOORK_ORG, topId, {
      activity: 'Praying', room: 'Musala', roomPosition: 'musala-saf',
      endsAt: new Date(Date.now() + 10 * 60000), source: 'session',
    });
    const desk6 = await runWithTenant(WOORK_CODE, () => isSuperiorAtDesk(woork as any, WOORK_ORG, topId));
    check('6a. isSuperiorAtDesk false saat atasan salat', desk6.atDesk === false, desk6.reason);
    const parent6Id = await mkTask(topId, `Induk tunda salat uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub6Id = await mkTask(midId, `Subtask tunda salat uji ${stamp}`, 'RUNNING', {
      parentTaskId: parent6Id,
      assignedByAgentId: topId,
    });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub6Id));
    const row6 = await deliveryRow(midId);
    check('6b. atasan salat -> DELIVERED tapi TIDAK ada sesi pengantaran', row6?.activity !== 'Delivering', `activity=${row6?.activity ?? 'null'}`);
    const ev6 = await woork.taskEvent.count({ where: { taskId: sub6Id, eventType: 'delivery_deferred' } });
    check('6c. TaskEvent delivery_deferred tercatat (sekali)', ev6 === 1, `count=${ev6}`);
    await clearActivityState(woork as any, topId);
    await runWithTenant(WOORK_CODE, () => maybeStartDelivery(woork as any, WOORK_ORG, sub6Id));
    // Tick rutinitas 1 menit bisa mendahului — yang di-assert baris sesinya.
    await sleep(500);
    const row6b = await deliveryRow(midId);
    check(
      '6d. setelah atasan kembali ke meja -> sesi Delivering dimulai',
      row6b?.activity === 'Delivering' && row6b?.endsAt !== null,
      `activity=${row6b?.activity ?? 'null'}`,
    );
    await runWithTenant(WOORK_CODE, () => endDeliverySession(woork as any, midId));

    // --- 7. Atasan istirahat (sesi RESTING nyata) -> ditunda, lalu retry tick ---
    const bed = await woork.residenceBed.findFirst({ select: { id: true } });
    if (!bed) {
      check('7a. prasyarat kasur mess tersedia untuk sesi istirahat', false, 'tidak ada ResidenceBed');
    } else {
      const rest = await woork.agentRestSession.create({
        data: { agentId: topId, bedId: bed.id, status: 'RESTING', source: 'MANUAL' },
        select: { id: true },
      });
      createdSessionIds.push(rest.id);
      const desk7 = await runWithTenant(WOORK_CODE, () => isSuperiorAtDesk(woork as any, WOORK_ORG, topId));
      check('7a. isSuperiorAtDesk false saat atasan istirahat (sesi RESTING)', desk7.atDesk === false, desk7.reason);
      const parent7Id = await mkTask(topId, `Induk tunda istirahat uji ${stamp}`, 'WAITING_SUBTASKS');
      const sub7Id = await mkTask(midId, `Subtask tunda istirahat uji ${stamp}`, 'RUNNING', {
        parentTaskId: parent7Id,
        assignedByAgentId: topId,
      });
      await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub7Id));
      const row7 = await deliveryRow(midId);
      check('7b. atasan istirahat -> DELIVERED tapi TIDAK ada sesi pengantaran', row7?.activity !== 'Delivering', `activity=${row7?.activity ?? 'null'}`);
      await woork.agentRestSession.delete({ where: { id: rest.id } });
      createdSessionIds.splice(createdSessionIds.indexOf(rest.id), 1);
      const retry7 = await runWithTenant(WOORK_CODE, () => retryDeferredDeliveries(woork as any, WOORK_ORG));
      const row7b = await deliveryRow(midId);
      check(
        '7c. setelah istirahat berakhir -> retryDeferredDeliveries memulai sesi',
        row7b?.activity === 'Delivering',
        `retry=${JSON.stringify(retry7)} activity=${row7b?.activity ?? 'null'}`,
      );
      await runWithTenant(WOORK_CODE, () => endDeliverySession(woork as any, midId));
    }

    // --- 8. Review Terima -> sesi berakhir ---
    const parent8Id = await mkTask(topId, `Induk terima-antar uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub8Id = await mkTask(midId, `Subtask terima-antar uji ${stamp}`, 'RUNNING', {
      parentTaskId: parent8Id,
      assignedByAgentId: topId,
    });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub8Id));
    const row8Before = await deliveryRow(midId);
    check('8a. prasyarat: sesi Delivering berjalan sebelum review', row8Before?.activity === 'Delivering', `activity=${row8Before?.activity ?? 'null'}`);
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, sub8Id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 4' }),
    );
    const row8After = await deliveryRow(midId);
    check('8b. Terima -> sesi pengantaran berakhir (agent kembali ke mejanya)', row8After?.activity !== 'Delivering', `activity=${row8After?.activity ?? 'null'}`);

    // --- 9. Simulasi reset VM: sesi basi dibersihkan ---
    const parent9Id = await mkTask(topId, `Induk reset uji ${stamp}`, 'WAITING_SUBTASKS');
    const sub9Id = await mkTask(midId, `Subtask reset uji ${stamp}`, 'RUNNING', {
      parentTaskId: parent9Id,
      assignedByAgentId: topId,
    });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, sub9Id));
    const row9Before = await deliveryRow(midId);
    check('9a. prasyarat: sesi Delivering berjalan sebelum simulasi reset', row9Before?.activity === 'Delivering', `activity=${row9Before?.activity ?? 'null'}`);
    // Reset VM: endsAt lewat (sesi kedaluwarsa saat server mati).
    await woork.agentActivityState.update({
      where: { agentId: midId },
      data: { endsAt: new Date(Date.now() - 60000) },
    });
    const rec9 = await recoverStaleActivityStates(woork as any, new Date());
    const row9After = await deliveryRow(midId);
    check(
      '9b. recovery menutup state basi -> tidak ada state Delivering tersisa (agent tidak nyangkut)',
      rec9.statesClosed >= 1 && !row9After,
      `statesClosed=${rec9.statesClosed} row=${row9After ? 'masih ada' : 'hilang'}`,
    );
  } finally {
    // --- bersih-bersih ---
    await woork.agentRestSession.deleteMany({ where: { id: { in: createdSessionIds } } }).catch(() => undefined);
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, message: { contains: stamp } } }).catch(() => undefined);
    await woork.agentTask.deleteMany({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    }).catch(() => undefined);
    await woork.agentActivityLog.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    await woork.agentActivityState.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiF4' } },
    });
    const leftoverTasks = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    });
    const leftoverStates = await woork.agentActivityState.count({
      where: { agentId: { in: createdAgentIds } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverTasks} tugas, ${leftoverStates} state aktivitas (harap 0, 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-fase4] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase4] GAGAL:', e?.message ?? e);
  process.exit(1);
});
