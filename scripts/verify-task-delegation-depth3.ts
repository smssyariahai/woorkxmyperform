// Verifikasi batas kedalaman delegasi 3 — E2E rantai 4 level penuh
// (dinaikkan dari maks 2 pada 2026-12-10, keputusan user).
//
// Rantai: Top (Agent Manager) -> Mid (Operational Manager) ->
// Head (Kepala Divisi) -> Staff, lewat delegasi NYATA
// (delegateToSubordinate), lalu Staff selesai -> DELIVERED naik
// level demi level (dengan satu putaran revisi di level terdalam)
// -> setiap atasan Terima -> root COMPLETED. Delegasi ke-4
// (kedalaman 4, Staff -> Junior) tetap DITOLAK.
//
// Pola diambil dari verify-task-delegation-fase6.ts (lapis B):
// blocker RUNNING per agent pelaksana subtask supaya worker antrean
// (setImmediate di proses tsx ini) tidak mengklaim subtask QUEUED
// hasil delegateToSubordinate; status yang dikemudi skrip di-set
// langsung (WAITING_SUBTASKS / RUNNING) seperti Fase 4/6.
//
// Semua data uji dibersihkan di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-depth3.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import {
  delegateToSubordinate,
  deliverSubtaskResult,
  reviewTaskResult,
  getTaskDepth,
} from '../lib/agents/scheduler';
import {
  buildTaskForest,
  countTreeNodes,
  filterChains,
  toChainTaskNode,
  treeMaxDepth,
  TRACE_EVENT_TYPES,
  type ChainAgentLookup,
  type ChainRawTask,
} from '../lib/kantor/task-chain';

const WOORK_CODE = 'woork_t_7862d085';
const USER_ID = 'uji-depth3';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiD3${tag}-${stamp}`;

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

  const createdAgentIds: string[] = [];
  const createdDeptIds: string[] = [];
  const createdTaskIds: string[] = [];

  const mkDept = async (name: string) => {
    const d = await woork.department.create({
      data: { organizationId: WOORK_ORG, name },
      select: { id: true },
    });
    createdDeptIds.push(d.id);
    return d.id;
  };
  const mkAgent = async (
    name: string,
    role: string,
    reportsToId: string | null,
    departmentId: string | null,
    tools: string[] = ['daftar_tugas'],
  ) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role,
        description: '',
        skills: '[]',
        tools: JSON.stringify(tools),
        systemInstructions: '',
        isEnabled: true,
        reportsToId,
        departmentId,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };
  const mkTask = async (agentId: string, title: string, status = 'RUNNING', extra: Record<string, any> = {}) => {
    const t = await woork.agentTask.create({
      data: { organizationId: WOORK_ORG, title, agentId, status, ...extra },
      select: { id: true },
    });
    createdTaskIds.push(t.id);
    return t.id;
  };
  const readTask = (id: string) =>
    woork.agentTask.findUnique({
      where: { id },
      select: {
        id: true, title: true, status: true, parentTaskId: true, assignedByAgentId: true,
        deliveredAt: true, deliveredToAgentId: true, inputPayload: true, resultPayload: true,
        completedAt: true,
      },
    });
  const deliveryRow = (agentId: string) =>
    woork.agentActivityState.findUnique({ where: { agentId } });

  try {
    const deptItId = await mkDept(`Divisi IT Uji D3 ${stamp}`);
    const deptKeuId = await mkDept(`Divisi Keuangan Uji D3 ${stamp}`);
    const deptKosongId = await mkDept(`Divisi Kosong Uji D3 ${stamp}`);
    const topName = mkName('Top');
    const midName = mkName('Mid');
    const headName = mkName('Head');
    const staffName = mkName('Staff');
    const juniorName = mkName('Junior');
    const topId = await mkAgent(topName, 'Agent Manager', null, null);
    const midId = await mkAgent(midName, 'Operational Manager', topId, deptKeuId);
    const headId = await mkAgent(headName, 'Kepala Divisi IT', midId, deptItId);
    const staffId = await mkAgent(staffName, 'Staf teknis virtual', headId, deptItId);
    const juniorId = await mkAgent(juniorName, 'Staf junior virtual', staffId, deptItId);

    // Blocker RUNNING per agent pelaksana subtask (pola Fase 6).
    const blockerMidId = await mkTask(midId, `Blokir antrean uji ${stamp} (Mid)`, 'RUNNING');
    const blockerHeadId = await mkTask(headId, `Blokir antrean uji ${stamp} (Head)`, 'RUNNING');
    const blockerStaffId = await mkTask(staffId, `Blokir antrean uji ${stamp} (Staff)`, 'RUNNING');
    void blockerMidId;
    void blockerHeadId;
    void blockerStaffId;

    // --- 1. delegasi turun 3 level lewat delegateToSubordinate ---
    const rootId = await mkTask(topId, `Perintah puncak uji ${stamp}`, 'RUNNING');
    const subL1 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, rootId, { agentId: midId, title: `Bagian OM uji ${stamp}` }),
    );
    createdTaskIds.push(subL1.id);
    check(
      'D1. delegasi Top->Mid DITERIMA (QUEUED + parent=root + assignedBy=Top)',
      subL1.status === 'QUEUED' && subL1.parentTaskId === rootId && subL1.assignedByAgentId === topId,
      JSON.stringify({ status: subL1.status, parent: subL1.parentTaskId }),
    );
    await sleep(1000);
    const l1Fresh = await readTask(subL1.id);
    const l1Attempts = await woork.agentTask.findUnique({ where: { id: subL1.id }, select: { attempts: true } });
    check(
      'D2. worker antrean TIDAK mengklaim L1 (blocker: agent sibuk) — tetap QUEUED, attempts 0',
      l1Fresh?.status === 'QUEUED' && l1Attempts?.attempts === 0,
      `status=${l1Fresh?.status} attempts=${l1Attempts?.attempts}`,
    );
    await woork.agentTask.update({ where: { id: rootId }, data: { status: 'WAITING_SUBTASKS', progress: 100 } });
    await woork.agentTask.update({ where: { id: subL1.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const subL2 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, subL1.id, { agentId: headId, title: `Bagian kepala divisi uji ${stamp}` }),
    );
    createdTaskIds.push(subL2.id);
    check(
      'D3. delegasi Mid->Head DITERIMA (kedalaman 2, parent=L1 + assignedBy=Mid)',
      subL2.status === 'QUEUED' && subL2.parentTaskId === subL1.id && subL2.assignedByAgentId === midId,
      JSON.stringify({ status: subL2.status, parent: subL2.parentTaskId }),
    );
    await woork.agentTask.update({ where: { id: subL1.id }, data: { status: 'WAITING_SUBTASKS', progress: 100 } });
    await woork.agentTask.update({ where: { id: subL2.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const subL3 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, subL2.id, { agentId: staffId, title: `Bagian staff uji ${stamp}` }),
    );
    createdTaskIds.push(subL3.id);
    check(
      'D4. delegasi Head->Staff DITERIMA (kedalaman 3, parent=L2 + assignedBy=Head)',
      subL3.status === 'QUEUED' && subL3.parentTaskId === subL2.id && subL3.assignedByAgentId === headId,
      JSON.stringify({ status: subL3.status, parent: subL3.parentTaskId }),
    );
    check(
      'D5. getTaskDepth: root 0, L1 1, L2 2, L3 3',
      (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, rootId))) === 0 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, subL1.id))) === 1 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, subL2.id))) === 2 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, subL3.id))) === 3,
      '',
    );

    // --- 2. delegasi ke-4 tetap ditolak ---
    let errDepth = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        delegateToSubordinate(WOORK_ORG, subL3.id, { agentId: juniorId, title: 'x' }),
      );
    } catch (e: any) {
      errDepth = String(e?.message ?? e);
    }
    check(
      'D6. delegasi Staff->Junior (kedalaman 4) DITOLAK — batas maks 3',
      errDepth.includes('Batas kedalaman'),
      errDepth,
    );

    // --- 3. penyerahan hasil dari daun (Staff) + revisi + terima ---
    await woork.agentTask.update({ where: { id: subL2.id }, data: { status: 'WAITING_SUBTASKS', progress: 100 } });
    await woork.agentTask.update({ where: { id: subL3.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, subL3.id));
    const l3Delivered = await readTask(subL3.id);
    check(
      'D7. L3 RUNNING diserahkan -> DELIVERED + deliveredAt + deliveredTo=Head',
      l3Delivered?.status === 'DELIVERED' &&
        l3Delivered.deliveredAt !== null &&
        l3Delivered.deliveredToAgentId === headId,
      `status=${l3Delivered?.status} to=${l3Delivered?.deliveredToAgentId}`,
    );
    const evDelivered = await woork.taskEvent.count({ where: { taskId: subL3.id, eventType: 'delivered' } });
    check('D8. TaskEvent delivered tercatat untuk L3', evDelivered >= 1, `count=${evDelivered}`);
    const rowD = await deliveryRow(staffId);
    check(
      'D9. sesi Delivering 3D berjalan untuk Staff (pengantar) setelah penyerahan',
      rowD?.activity === 'Delivering',
      `activity=${rowD?.activity ?? 'null'}`,
    );
    await sleep(300);
    const noteRevisi = `Perbaiki ringkasan uji ${stamp}`;
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL3.id, USER_ID, { accept: false, note: noteRevisi, reviewerName: 'Penguji Depth3' }),
    );
    const l3Revised = await readTask(subL3.id);
    let notesAfter: any[] = [];
    try {
      notesAfter = JSON.parse(l3Revised?.inputPayload || '{}').revisionNotes ?? [];
    } catch {
      notesAfter = [];
    }
    check(
      'D10. Minta revisi: L3 kembali QUEUED + deliveredAt dikosongkan + revisionNotes berisi catatan',
      l3Revised?.status === 'QUEUED' &&
        l3Revised.deliveredAt === null &&
        notesAfter.length === 1 &&
        notesAfter[0].note === noteRevisi,
      `status=${l3Revised?.status} notes=${notesAfter.length}`,
    );
    const evRev = await woork.taskEvent.count({ where: { taskId: subL3.id, eventType: 'revision_requested' } });
    check('D11. TaskEvent revision_requested tercatat untuk L3 (1×)', evRev === 1, `count=${evRev}`);
    const rowR = await deliveryRow(staffId);
    check(
      'D12. Minta revisi -> sesi pengantaran berakhir (Staff kembali ke meja)',
      rowR?.activity !== 'Delivering',
      `activity=${rowR?.activity ?? 'null'}`,
    );
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, subL3.id));
    const l3Delivered2 = await readTask(subL3.id);
    check(
      'D13. antar ulang setelah revisi -> DELIVERED lagi + deliveredAt terisi ulang',
      l3Delivered2?.status === 'DELIVERED' && l3Delivered2.deliveredAt !== null,
      `status=${l3Delivered2?.status}`,
    );
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL3.id, USER_ID, { accept: true, reviewerName: 'Penguji Depth3' }),
    );
    const l3Accepted = await readTask(subL3.id);
    let acceptedAt: string | null = null;
    try {
      acceptedAt = JSON.parse(l3Accepted?.resultPayload || '{}').acceptedAt ?? null;
    } catch {
      acceptedAt = null;
    }
    check(
      'D14. Terima: L3 COMPLETED + acceptedAt di resultPayload + revisionNotes tetap tersimpan',
      l3Accepted?.status === 'COMPLETED' && acceptedAt !== null && notesAfter.length === 1,
      `status=${l3Accepted?.status} acceptedAt=${acceptedAt}`,
    );
    const evAccepted = await woork.taskEvent.count({ where: { taskId: subL3.id, eventType: 'accepted' } });
    check('D15. TaskEvent accepted tercatat untuk L3', evAccepted === 1, `count=${evAccepted}`);
    const rowA = await deliveryRow(staffId);
    check(
      'D16. Terima -> sesi pengantaran berakhir',
      rowA?.activity !== 'Delivering',
      `activity=${rowA?.activity ?? 'null'}`,
    );

    // --- 4. rantai naik level demi level sampai root ---
    const l2After = await readTask(subL2.id);
    check(
      'D17. L3 diterima -> maybeCompleteParent menyerahkan L2 ke Mid (DELIVERED, deliveredTo=Mid)',
      l2After?.status === 'DELIVERED' && l2After.deliveredToAgentId === midId,
      `status=${l2After?.status} to=${l2After?.deliveredToAgentId}`,
    );
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL2.id, USER_ID, { accept: true, reviewerName: 'Penguji Depth3' }),
    );
    const l2Accepted = await readTask(subL2.id);
    const l1After = await readTask(subL1.id);
    check(
      'D18. L2 diterima -> COMPLETED',
      l2Accepted?.status === 'COMPLETED',
      `status=${l2Accepted?.status}`,
    );
    check(
      'D19. L2 diterima -> maybeCompleteParent menyerahkan L1 ke Top (DELIVERED, deliveredTo=Top)',
      l1After?.status === 'DELIVERED' && l1After.deliveredToAgentId === topId,
      `status=${l1After?.status} to=${l1After?.deliveredToAgentId}`,
    );
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL1.id, USER_ID, { accept: true, reviewerName: 'Penguji Depth3' }),
    );
    const l1Accepted = await readTask(subL1.id);
    const rootAfter = await readTask(rootId);
    check(
      'D20. L1 diterima -> COMPLETED',
      l1Accepted?.status === 'COMPLETED',
      `status=${l1Accepted?.status}`,
    );
    check(
      'D21. semua subtask diterima -> root COMPLETED (rantai 4 level ujung-ke-ujung selesai)',
      rootAfter?.status === 'COMPLETED',
      `status=${rootAfter?.status}`,
    );
    const evRootCompleted = await woork.taskEvent.count({ where: { taskId: rootId, eventType: 'completed' } });
    check('D22. TaskEvent completed tercatat untuk root', evRootCompleted === 1, `count=${evRootCompleted}`);

    // --- 5. readback bentuk API: forest 4 simpul + filter divisi ---
    const rows = await woork.agentTask.findMany({
      where: { organizationId: WOORK_ORG },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        agent: { select: { id: true, name: true } },
        subtasks: {
          select: {
            id: true, title: true, status: true, description: true,
            agentId: true,
            agent: { select: { id: true, name: true } },
            createdById: true, priority: true, progress: true,
            createdAt: true, startedAt: true, completedAt: true,
            parentTaskId: true,
            assignedByAgentId: true,
            deliveredAt: true, deliveredToAgentId: true,
            inputPayload: true, resultPayload: true,
            events: {
              where: { eventType: { in: [...TRACE_EVENT_TYPES] } },
              select: { eventType: true, message: true, createdAt: true },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        parent: { select: { id: true, title: true, agent: { select: { id: true, name: true } } } },
        events: {
          where: { eventType: { in: [...TRACE_EVENT_TYPES] } },
          select: { eventType: true, message: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const involved = new Set<string>();
    for (const t of rows as any[]) {
      for (const id of [t.agentId, t.assignedByAgentId, t.deliveredToAgentId]) if (id) involved.add(id);
      for (const s of t.subtasks ?? []) {
        for (const id of [s.agentId, s.assignedByAgentId, s.deliveredToAgentId]) if (id) involved.add(id);
      }
    }
    const agentRows = await woork.agent.findMany({
      where: { id: { in: [...involved] } },
      select: { id: true, name: true, departmentId: true, department: { select: { id: true, name: true } } },
    });
    const lookup: ChainAgentLookup = { deptByAgentId: new Map(), nameByAgentId: new Map() };
    for (const a of agentRows) {
      lookup.nameByAgentId.set(a.id, a.name);
      lookup.deptByAgentId.set(a.id, { departmentId: a.departmentId ?? null, departmentName: a.department?.name ?? null });
    }
    const mapped = rows.map((t) => toChainTaskNode(t as unknown as ChainRawTask, lookup));
    const forest = buildTaskForest(mapped);
    const myTree = forest.find((t) => t.node.id === rootId);
    check(
      'D23. forest dari readback: rantai uji 4 simpul, kedalaman 3',
      !!myTree && countTreeNodes(myTree) === 4 && treeMaxDepth(myTree) === 3,
      myTree ? `nodes=${countTreeNodes(myTree)} depth=${treeMaxDepth(myTree)}` : 'rantai tidak ditemukan',
    );
    check(
      'D24a. filter divisi IT: rantai uji masuk (Head + Staff pelaksana IT)',
      !!myTree && filterChains(forest, deptItId).some((t) => t.node.id === rootId),
    );
    check(
      'D24b. filter divisi Keuangan: rantai uji masuk (Mid pelaksana)',
      !!myTree && filterChains(forest, deptKeuId).some((t) => t.node.id === rootId),
    );
    check(
      'D24c. filter divisi kosong (tanpa agent): rantai uji TIDAK masuk',
      !filterChains(forest, deptKosongId).some((t) => t.node.id === rootId),
    );
  } finally {
    // --- bersih-bersih ---
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, message: { contains: stamp } } }).catch(() => undefined);
    await woork.agentTask.deleteMany({ where: { organizationId: WOORK_ORG, title: { contains: stamp } } }).catch(() => undefined);
    await woork.agentActivityLog.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    await woork.agentActivityState.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiD3' } },
    });
    const leftoverTasks = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    });
    const leftoverDepts = await woork.department.count({
      where: { organizationId: WOORK_ORG, name: { contains: stamp } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverTasks} tugas, ${leftoverDepts} divisi (harap 0, 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-depth3] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-depth3] GAGAL:', e?.message ?? e);
  process.exit(1);
});
