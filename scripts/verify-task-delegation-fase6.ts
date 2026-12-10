// Verifikasi Fase 6 alur delegasi tugas berjenjang — UI rantai tugas
// (tree + filter divisi + jejak pengantaran) di Command Center.
//
// Dua lapis:
//  A. Murni (tanpa DB): mapper toChainTaskNode, buildTaskForest,
//     filterChains — rantai 4 level (puncak -> OM -> kepala divisi ->
//     staff), dua arah (induk->subtask dan subtask->induk), subtask
//     yatim (induk di luar jendela), filter divisi sisi penerima dan
//     sisi pemberi.
//  B. Service-level E2E (tanpa HTTP): hierarki uji Top -> Mid -> Head
//     di tenant WOORK; perintah puncak -> delegasi 2 level (batas
//     legal Fase 2) -> staff/kepala divisi selesai -> DELIVERED +
//     antar naik -> revisi (catatan) -> antar ulang -> diterima ->
//     induk naik satu level demi satu level -> root COMPLETED;
//     lalu readback bentuk API (mapper + forest + filter divisi).
//
// CATATAN batas kedalaman (dinaikkan 2 → 3 pada 2026-12-10, keputusan
// user — agar rantai 4 simpul puncak -> OM -> kepala divisi -> staff
// bisa dibuat lewat delegasi nyata): delegateToSubordinate kini
// menerima kedalaman 3; E2E (lapis B) di bawah memakai rantai 3
// simpul terdalam (root -> L1 -> L2) sebagai jalur utama, dan
// membuktikan batas baru lewat probe L3: delegasi Head->Staff
// (kedalaman 3) DITERIMA, delegasi Staff->Junior (kedalaman 4)
// DITOLAK. Probe L3 dibatalkan (CANCELLED) setelah uji batas supaya
// sisa E2E berjalan pada rantai 3 simpul seperti semula; bukti
// E2E 4 level penuh (antar naik level demi level sampai root)
// ada di scripts/verify-task-delegation-depth3.ts.
//
// Semua data uji dibersihkan di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase6.ts
import { readFileSync } from 'node:fs';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { pickTopAgent, type HierarchyAgentRow } from '../lib/agents/hierarchy';
import {
  delegateToSubordinate,
  deliverSubtaskResult,
  reviewTaskResult,
} from '../lib/agents/scheduler';
import {
  buildTaskForest,
  chainInvolvesDepartment,
  countTreeNodes,
  filterChains,
  toChainTaskNode,
  treeMaxDepth,
  TRACE_EVENT_TYPES,
  type ChainAgentLookup,
  type ChainRawTask,
  type ChainTaskNode,
} from '../lib/kantor/task-chain';

const WOORK_CODE = 'woork_t_7862d085';
const USER_ID = 'uji-fase6';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiF6${tag}-${stamp}`;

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

/** Simpul sintetis untuk uji murni (tanpa DB). */
function synthNode(over: Partial<ChainTaskNode> & { id: string; title: string }): ChainTaskNode {
  return {
    description: '',
    agentId: null,
    agentName: null,
    agentDepartmentId: null,
    agentDepartmentName: null,
    createdById: null,
    priority: 'NORMAL',
    status: 'QUEUED',
    kanbanStatus: 'todo',
    progress: 0,
    createdAt: new Date('2026-12-10T08:00:00Z').toISOString(),
    startedAt: null,
    completedAt: null,
    parentTaskId: null,
    parentTitle: null,
    parentAgentName: null,
    assignedByAgentId: null,
    assignedByAgentName: null,
    assignedByAgentDepartmentId: null,
    assignedByAgentDepartmentName: null,
    deliveredAt: null,
    deliveredToAgentId: null,
    deliveredToAgentName: null,
    acceptedAt: null,
    revisionNotes: [],
    events: [],
    subtasks: [],
    ...over,
  };
}

async function main() {
  // ================= A. Uji murni: mapper + forest + filter =================
  // --- A1. mapper: field jejak pengantaran terbaca dari payload/event ---
  const rawL2: ChainRawTask = {
    id: 't-l2',
    title: 'Bagian kepala divisi',
    agentId: 'a-citra',
    agent: { id: 'a-citra', name: 'Citra' },
    status: 'COMPLETED',
    createdAt: new Date('2026-12-10T08:02:00Z'),
    completedAt: new Date('2026-12-10T08:20:00Z'),
    parentTaskId: 't-l1',
    parent: { id: 't-l1', title: 'Bagian OM', agent: { id: 'a-bima', name: 'Bima' } },
    assignedByAgentId: 'a-bima',
    deliveredAt: new Date('2026-12-10T08:15:00Z'),
    deliveredToAgentId: 'a-bima',
    inputPayload: JSON.stringify({
      revisionNotes: [{ note: 'Tambahkan angka kampanye', at: '2026-12-10T08:10:00Z', byName: 'Penguji' }],
    }),
    resultPayload: JSON.stringify({ acceptedAt: '2026-12-10T08:18:00Z' }),
    events: [
      { eventType: 'progress', message: 'bukan jejak antar', createdAt: new Date('2026-12-10T08:03:00Z') },
      { eventType: 'delivered', message: 'Citra menyerahkan hasil ke Bima.', createdAt: new Date('2026-12-10T08:15:00Z') },
      { eventType: 'revision_requested', message: 'Minta revisi: Tambahkan angka kampanye', createdAt: new Date('2026-12-10T08:10:00Z') },
      { eventType: 'accepted', message: 'Penguji menerima hasil dari Citra.', createdAt: new Date('2026-12-10T08:18:00Z') },
    ],
  };
  const lookupA: ChainAgentLookup = {
    deptByAgentId: new Map([
      ['a-aria', { departmentId: null, departmentName: null }],
      ['a-bima', { departmentId: 'dept-keu', departmentName: 'Keuangan' }],
      ['a-citra', { departmentId: 'dept-it', departmentName: 'IT' }],
      ['a-eko', { departmentId: 'dept-it', departmentName: 'IT' }],
    ]),
    nameByAgentId: new Map([
      ['a-aria', 'Aria'],
      ['a-bima', 'Bima'],
      ['a-citra', 'Citra'],
      ['a-eko', 'Eko'],
    ]),
  };
  const mappedL2 = toChainTaskNode(rawL2, lookupA);
  check(
    'A1a. mapper: deliveredAt + deliveredToAgentName terbaca',
    mappedL2.deliveredAt === new Date('2026-12-10T08:15:00Z').toISOString() &&
      mappedL2.deliveredToAgentName === 'Bima',
    `deliveredAt=${mappedL2.deliveredAt} to=${mappedL2.deliveredToAgentName}`,
  );
  check(
    'A1b. mapper: acceptedAt dari resultPayload + revisionNotes dari inputPayload',
    mappedL2.acceptedAt === '2026-12-10T08:18:00Z' &&
      mappedL2.revisionNotes.length === 1 &&
      mappedL2.revisionNotes[0].note === 'Tambahkan angka kampanye',
    `acceptedAt=${mappedL2.acceptedAt} notes=${mappedL2.revisionNotes.length}`,
  );
  check(
    'A1c. mapper: events hanya jejak pengantaran (progress tersaring), urut kronologis',
    mappedL2.events.length === 3 &&
      mappedL2.events.map((e) => e.eventType).join(',') === 'revision_requested,delivered,accepted',
    mappedL2.events.map((e) => e.eventType).join(','),
  );
  check(
    'A1d. mapper: parentTitle + parentAgentName + assignedByAgentName terbaca',
    mappedL2.parentTitle === 'Bagian OM' &&
      mappedL2.parentAgentName === 'Bima' &&
      mappedL2.assignedByAgentName === 'Bima',
    `parent=${mappedL2.parentTitle}/${mappedL2.parentAgentName} assignedBy=${mappedL2.assignedByAgentName}`,
  );
  check(
    'A1e. mapper: divisi pelaksana (IT) + divisi pemberi (Keuangan) terbaca',
    mappedL2.agentDepartmentId === 'dept-it' && mappedL2.assignedByAgentDepartmentId === 'dept-keu',
    `pelaksana=${mappedL2.agentDepartmentId} pemberi=${mappedL2.assignedByAgentDepartmentId}`,
  );

  // --- A2. forest: rantai 4 level, dua arah ---
  const nRoot = synthNode({ id: 'r', title: 'Perintah puncak', agentId: 'a-aria', agentName: 'Aria', status: 'COMPLETED', createdAt: '2026-12-10T08:00:00Z' });
  const nL1 = synthNode({ id: 'l1', title: 'Bagian OM', agentId: 'a-bima', agentName: 'Bima', agentDepartmentId: 'dept-keu', agentDepartmentName: 'Keuangan', parentTaskId: 'r', parentTitle: 'Perintah puncak', parentAgentName: 'Aria', assignedByAgentId: 'a-aria', assignedByAgentName: 'Aria', status: 'COMPLETED', createdAt: '2026-12-10T08:01:00Z' });
  const nL2 = synthNode({ id: 'l2', title: 'Bagian kepala divisi', agentId: 'a-citra', agentName: 'Citra', agentDepartmentId: 'dept-it', agentDepartmentName: 'IT', parentTaskId: 'l1', parentTitle: 'Bagian OM', parentAgentName: 'Bima', assignedByAgentId: 'a-bima', assignedByAgentName: 'Bima', assignedByAgentDepartmentId: 'dept-keu', status: 'COMPLETED', createdAt: '2026-12-10T08:02:00Z' });
  const nL3 = synthNode({ id: 'l3', title: 'Bagian staff', agentId: 'a-eko', agentName: 'Eko', agentDepartmentId: 'dept-it', agentDepartmentName: 'IT', parentTaskId: 'l2', parentTitle: 'Bagian kepala divisi', parentAgentName: 'Citra', assignedByAgentId: 'a-citra', assignedByAgentName: 'Citra', assignedByAgentDepartmentId: 'dept-it', status: 'COMPLETED', createdAt: '2026-12-10T08:03:00Z' });
  // Daftar datar acak (bukan urutan hierarki) + subtasks[] hanya di root.
  const forest4 = buildTaskForest([
    { ...nL3 },
    { ...nRoot, subtasks: [{ ...nL1 }] },
    { ...nL2 },
    { ...nL1 },
  ]);
  check('A2a. forest 4 level: tepat 1 root (puncak)', forest4.length === 1 && forest4[0].node.id === 'r', `roots=${forest4.length}`);
  const root4 = forest4[0];
  check(
    'A2b. forest: rantai 4 simpul, kedalaman maks 3 (puncak=0, staff=3)',
    countTreeNodes(root4) === 4 && treeMaxDepth(root4) === 3,
    `nodes=${countTreeNodes(root4)} depth=${treeMaxDepth(root4)}`,
  );
  const chainIds = (t: (typeof root4)): string[] => [t.node.id, ...t.children.flatMap(chainIds)];
  check(
    'A2c. forest dua arah: induk->subtask (r->l1->l2->l3) terbaca menurun',
    chainIds(root4).join(',') === 'r,l1,l2,l3',
    chainIds(root4).join(','),
  );
  const staffNode = root4.children[0].children[0].children[0].node;
  check(
    'A2d. forest dua arah: subtask->induk terbaca menaik (staff.parent = kepala divisi)',
    staffNode.parentTaskId === 'l2' && staffNode.parentTitle === 'Bagian kepala divisi',
    `parent=${staffNode.parentTaskId}/${staffNode.parentTitle}`,
  );

  // --- A3. filter divisi: penerima, pemberi, dan negatif ---
  check(
    'A3a. filter IT: rantai masuk (Citra + Eko pelaksana, Citra pemberi staff)',
    filterChains(forest4, 'dept-it').length === 1 && chainInvolvesDepartment(root4, 'dept-it'),
  );
  check(
    'A3b. filter Keuangan: rantai masuk (Bima pelaksana + pemberi L2)',
    filterChains(forest4, 'dept-keu').length === 1 && chainInvolvesDepartment(root4, 'dept-keu'),
  );
  check(
    'A3c. filter divisi lain (tanpa agent di rantai): rantai TIDAK masuk',
    filterChains(forest4, 'dept-lain').length === 0 && !chainInvolvesDepartment(root4, 'dept-lain'),
  );
  check('A3d. filter null = semua rantai', filterChains(forest4, null).length === 1);
  // Pemberi saja: rantai yang divisinya hanya muncul sebagai pemberi.
  const giverOnly = synthNode({
    id: 'g1', title: 'Subtask yatim dari pemberi IT', agentId: 'a-x', agentName: 'X',
    agentDepartmentId: null, assignedByAgentId: 'a-citra', assignedByAgentName: 'Citra',
    assignedByAgentDepartmentId: 'dept-it', parentTaskId: 'induk-hilang', parentTitle: 'Induk di luar jendela',
  });
  const forestGiver = buildTaskForest([giverOnly]);
  check(
    'A3e. filter IT: rantai masuk walau divisi hanya muncul sebagai PEMBERI (bukan pelaksana)',
    forestGiver.length === 1 && chainInvolvesDepartment(forestGiver[0], 'dept-it'),
  );
  check(
    'A3f. subtask yatim: root + orphanParent (judul + nama induk di luar jendela)',
    forestGiver[0].orphanParent?.title === 'Induk di luar jendela',
    JSON.stringify(forestGiver[0].orphanParent),
  );

  // --- A4. route memakai mapper yang sama ---
  const routeSrc = readFileSync('app/api/kantor/tasks/route.ts', 'utf8');
  check(
    'A4a. GET /api/kantor/tasks memakai toChainTaskNode + TRACE_EVENT_TYPES',
    routeSrc.includes('toChainTaskNode') && routeSrc.includes('TRACE_EVENT_TYPES'),
  );
  check(
    'A4b. route menyertakan events + deliveredAt + inputPayload/resultPayload untuk subtask',
    routeSrc.includes('deliveredAt') && routeSrc.includes('inputPayload') && routeSrc.includes('resultPayload'),
  );

  // ================= B. E2E service-level (tenant WOORK) =================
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
    const deptItId = await mkDept(`Divisi IT Uji F6 ${stamp}`);
    const deptKeuId = await mkDept(`Divisi Keuangan Uji F6 ${stamp}`);
    const deptKosongId = await mkDept(`Divisi Kosong Uji F6 ${stamp}`);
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
    void staffId;
    void juniorId;

    // --- B1. perintah user selalu ke puncak ---
    const topPick = pickTopAgent([
      { id: midId, name: midName, role: 'Operational Manager', reportsToId: topId, isEnabled: true, createdAt: new Date('2026-12-10T08:00:00Z'), tools: '[]' },
      { id: topId, name: topName, role: 'Agent Manager', reportsToId: null, isEnabled: true, createdAt: new Date('2026-12-10T07:00:00Z'), tools: '[]' },
      { id: headId, name: headName, role: 'Kepala Divisi IT', reportsToId: midId, isEnabled: true, createdAt: new Date('2026-12-10T08:00:00Z'), tools: '[]' },
    ] satisfies HierarchyAgentRow[]);
    check(
      'B1. pickTopAgent atas hierarki uji -> Top (Agent Manager, root, rule manager-root)',
      topPick.agent?.id === topId && topPick.rule === 'manager-root',
      `${topPick.agent?.name ?? 'null'} / ${topPick.rule}`,
    );

    // --- B2. delegasi turun 2 level (jalur utama) + probe batas baru ---
    // Blocker RUNNING per agent pelaksana subtask: processQueue
    // melewatkan tugas QUEUED yang agentnya sibuk — tanpa ini, worker
    // antrean (setImmediate di proses skrip ini) mengklaim subtask
    // QUEUED hasil delegateToSubordinate lalu mengeksekusinya sendiri
    // (retry QUEUED saat tool gagal) dan merusak status yang dikemudi
    // skrip (temuan run pertama: L1 kembali QUEUED sebelum review).
    const blockerMidId = await mkTask(midId, `Blokir antrean uji ${stamp} (Mid)`, 'RUNNING');
    const blockerHeadId = await mkTask(headId, `Blokir antrean uji ${stamp} (Head)`, 'RUNNING');
    const blockerStaffId = await mkTask(staffId, `Blokir antrean uji ${stamp} (Staff)`, 'RUNNING');
    void blockerMidId;
    void blockerHeadId;
    void blockerStaffId;
    const rootId = await mkTask(topId, `Perintah puncak uji ${stamp}`, 'RUNNING');
    const subL1 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, rootId, { agentId: midId, title: `Bagian OM uji ${stamp}` }),
    );
    createdTaskIds.push(subL1.id);
    check(
      'B2a. delegasi Top->Mid DITERIMA (QUEUED + parent=root + assignedBy=Top)',
      subL1.status === 'QUEUED' && subL1.parentTaskId === rootId && subL1.assignedByAgentId === topId,
      JSON.stringify({ status: subL1.status, parent: subL1.parentTaskId }),
    );
    // Worker antrean punya waktu mengklaim — dengan blocker, subtask
    // TETAP QUEUED (attempts 0), bukan diklaim worker.
    await sleep(1000);
    const l1Fresh = await readTask(subL1.id);
    const l1Attempts = await woork.agentTask.findUnique({ where: { id: subL1.id }, select: { attempts: true } });
    check(
      'B2a2. worker antrean TIDAK mengklaim subtask (blocker: agent sibuk) — tetap QUEUED, attempts 0',
      l1Fresh?.status === 'QUEUED' && l1Attempts?.attempts === 0,
      `status=${l1Fresh?.status} attempts=${l1Attempts?.attempts}`,
    );
    // Induk masuk WAITING_SUBTASKS setelah bagiannya selesai (jalur
    // executeTask hasPendingSubtasks) — di sini di-set langsung seperti
    // Fase 4 (parent dibuat WAITING_SUBTASKS) supaya maybeCompleteParent
    // bisa bekerja saat subtask diterima.
    await woork.agentTask.update({ where: { id: rootId }, data: { status: 'WAITING_SUBTASKS', progress: 100 } });
    await woork.agentTask.update({ where: { id: subL1.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const subL2 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, subL1.id, { agentId: headId, title: `Bagian kepala divisi uji ${stamp}` }),
    );
    createdTaskIds.push(subL2.id);
    check(
      'B2b. delegasi Mid->Head DITERIMA (kedalaman 2, parent=L1 + assignedBy=Mid)',
      subL2.status === 'QUEUED' && subL2.parentTaskId === subL1.id && subL2.assignedByAgentId === midId,
      JSON.stringify({ status: subL2.status, parent: subL2.parentTaskId }),
    );
    await sleep(1000);
    const l2Fresh = await readTask(subL2.id);
    const l2Attempts = await woork.agentTask.findUnique({ where: { id: subL2.id }, select: { attempts: true } });
    check(
      'B2b2. worker antrean TIDAK mengklaim L2 (blocker Head) — tetap QUEUED, attempts 0',
      l2Fresh?.status === 'QUEUED' && l2Attempts?.attempts === 0,
      `status=${l2Fresh?.status} attempts=${l2Attempts?.attempts}`,
    );
    await woork.agentTask.update({ where: { id: subL1.id }, data: { status: 'WAITING_SUBTASKS', progress: 100 } });
    await woork.agentTask.update({ where: { id: subL2.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    // Probe batas baru (maks 3): delegasi Head->Staff (kedalaman 3)
    // DITERIMA; delegasi Staff->Junior (kedalaman 4) DITOLAK.
    const subL3 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, subL2.id, { agentId: staffId, title: `Bagian staff uji ${stamp}` }),
    );
    createdTaskIds.push(subL3.id);
    check(
      'B2c. delegasi Head->Staff (kedalaman 3) DITERIMA (batas baru 3, parent=L2 + assignedBy=Head)',
      subL3.status === 'QUEUED' && subL3.parentTaskId === subL2.id && subL3.assignedByAgentId === headId,
      JSON.stringify({ status: subL3.status, parent: subL3.parentTaskId }),
    );
    let errDepth = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        delegateToSubordinate(WOORK_ORG, subL3.id, { agentId: juniorId, title: 'x' }),
      );
    } catch (e: any) {
      errDepth = String(e?.message ?? e);
    }
    check(
      'B2d. delegasi Staff->Junior (kedalaman 4) DITOLAK — batas maks 3',
      errDepth.includes('Batas kedalaman'),
      errDepth,
    );
    // Probe L3 dibatalkan (CANCELLED = terminal) supaya sisa E2E
    // (B3–B6) berjalan pada rantai 3 simpul seperti semula; bukti
    // E2E 4 level penuh ada di verify-task-delegation-depth3.ts.
    await woork.agentTask.update({ where: { id: subL3.id }, data: { status: 'CANCELLED' } });

    // --- B3. penyerahan hasil L2 (Head -> Mid) + sesi antar 3D ---
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, subL2.id));
    const l2Delivered = await readTask(subL2.id);
    check(
      'B3a. L2 RUNNING diserahkan -> DELIVERED + deliveredAt + deliveredTo=Mid',
      l2Delivered?.status === 'DELIVERED' &&
        l2Delivered.deliveredAt !== null &&
        l2Delivered.deliveredToAgentId === midId,
      `status=${l2Delivered?.status} to=${l2Delivered?.deliveredToAgentId}`,
    );
    const evDelivered1 = await woork.taskEvent.count({ where: { taskId: subL2.id, eventType: 'delivered' } });
    check('B3b. TaskEvent delivered tercatat untuk L2', evDelivered1 >= 1, `count=${evDelivered1}`);
    const row3 = await deliveryRow(headId);
    check(
      'B3c. sesi Delivering 3D berjalan untuk Head (pengantar) setelah penyerahan',
      row3?.activity === 'Delivering',
      `activity=${row3?.activity ?? 'null'}`,
    );
    // Beri jeda singkat: worker antrean (setImmediate di proses ini)
    // bisa mengklaim subtask QUEUED sesaat — abort guard scheduler
    // (assertStillRunning) menutupnya bersih tanpa mengubah status akhir.
    await sleep(300);

    // --- B4. minta revisi -> antar ulang -> terima ---
    const noteRevisi = `Perbaiki ringkasan uji ${stamp}`;
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL2.id, USER_ID, { accept: false, note: noteRevisi, reviewerName: 'Penguji Fase 6' }),
    );
    const l2Revised = await readTask(subL2.id);
    let notesAfter: any[] = [];
    try {
      notesAfter = JSON.parse(l2Revised?.inputPayload || '{}').revisionNotes ?? [];
    } catch {
      notesAfter = [];
    }
    check(
      'B4a. Minta revisi: L2 kembali QUEUED + deliveredAt dikosongkan + revisionNotes berisi catatan',
      l2Revised?.status === 'QUEUED' &&
        l2Revised.deliveredAt === null &&
        notesAfter.length === 1 &&
        notesAfter[0].note === noteRevisi,
      `status=${l2Revised?.status} notes=${notesAfter.length}`,
    );
    const evRev = await woork.taskEvent.count({ where: { taskId: subL2.id, eventType: 'revision_requested' } });
    check('B4b. TaskEvent revision_requested tercatat (1×)', evRev === 1, `count=${evRev}`);
    const row4 = await deliveryRow(headId);
    check(
      'B4c. Minta revisi -> sesi pengantaran berakhir (Head kembali ke meja)',
      row4?.activity !== 'Delivering',
      `activity=${row4?.activity ?? 'null'}`,
    );
    await runWithTenant(WOORK_CODE, () => deliverSubtaskResult(WOORK_ORG, subL2.id));
    const l2Delivered2 = await readTask(subL2.id);
    check(
      'B4d. antar ulang setelah revisi -> DELIVERED lagi + deliveredAt terisi ulang',
      l2Delivered2?.status === 'DELIVERED' && l2Delivered2.deliveredAt !== null,
      `status=${l2Delivered2?.status}`,
    );
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL2.id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 6' }),
    );
    const l2Accepted = await readTask(subL2.id);
    let acceptedAt: string | null = null;
    try {
      acceptedAt = JSON.parse(l2Accepted?.resultPayload || '{}').acceptedAt ?? null;
    } catch {
      acceptedAt = null;
    }
    check(
      'B4e. Terima: L2 COMPLETED + acceptedAt di resultPayload + revisionNotes tetap tersimpan',
      l2Accepted?.status === 'COMPLETED' && acceptedAt !== null && notesAfter.length === 1,
      `status=${l2Accepted?.status} acceptedAt=${acceptedAt}`,
    );
    const evAccepted = await woork.taskEvent.count({ where: { taskId: subL2.id, eventType: 'accepted' } });
    check('B4f. TaskEvent accepted tercatat untuk L2', evAccepted === 1, `count=${evAccepted}`);
    const row4b = await deliveryRow(headId);
    check(
      'B4g. Terima -> sesi pengantaran berakhir',
      row4b?.activity !== 'Delivering',
      `activity=${row4b?.activity ?? 'null'}`,
    );

    // --- B5. rantai naik: L1 diserahkan otomatis -> diterima -> root selesai ---
    const l1After = await readTask(subL1.id);
    check(
      'B5a. L2 diterima -> maybeCompleteParent menyerahkan L1 ke Top (DELIVERED, deliveredTo=Top)',
      l1After?.status === 'DELIVERED' && l1After.deliveredToAgentId === topId,
      `status=${l1After?.status} to=${l1After?.deliveredToAgentId}`,
    );
    await runWithTenant(WOORK_CODE, () =>
      reviewTaskResult(WOORK_ORG, subL1.id, USER_ID, { accept: true, reviewerName: 'Penguji Fase 6' }),
    );
    const l1Accepted = await readTask(subL1.id);
    const rootAfter = await readTask(rootId);
    check(
      'B5b. L1 diterima -> COMPLETED',
      l1Accepted?.status === 'COMPLETED',
      `status=${l1Accepted?.status}`,
    );
    check(
      'B5c. semua subtask diterima -> root COMPLETED (rantai ujung-ke-ujung selesai)',
      rootAfter?.status === 'COMPLETED',
      `status=${rootAfter?.status}`,
    );
    const evRootCompleted = await woork.taskEvent.count({ where: { taskId: rootId, eventType: 'completed' } });
    check('B5d. TaskEvent completed tercatat untuk root', evRootCompleted === 1, `count=${evRootCompleted}`);

    // --- B6. readback bentuk API: mapper + forest + filter divisi ---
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
    const lookupB: ChainAgentLookup = { deptByAgentId: new Map(), nameByAgentId: new Map() };
    for (const a of agentRows) {
      lookupB.nameByAgentId.set(a.id, a.name);
      lookupB.deptByAgentId.set(a.id, { departmentId: a.departmentId ?? null, departmentName: a.department?.name ?? null });
    }
    const mapped = rows.map((t) => toChainTaskNode(t as unknown as ChainRawTask, lookupB));
    const myRoot = mapped.find((m) => m.id === rootId);
    const flatL1 = mapped.find((m) => m.id === subL1.id);
    const flatL2 = mapped.find((m) => m.id === subL2.id);
    const flatL3 = mapped.find((m) => m.id === subL3.id);
    check(
      'B6a. readback API: root membawa subtasks[] (L1); L2 ada di daftar datar dengan parent=L1; probe L3 (CANCELLED) dengan parent=L2',
      myRoot?.subtasks.length === 1 &&
        myRoot.subtasks[0].id === subL1.id &&
        flatL1?.parentTaskId === rootId &&
        flatL2?.parentTaskId === subL1.id &&
        flatL3?.parentTaskId === subL2.id,
      `subtasks root=${myRoot?.subtasks.length} L1.parent=${flatL1?.parentTaskId} L2.parent=${flatL2?.parentTaskId} L3.parent=${flatL3?.parentTaskId}`,
    );
    // CATATAN bentuk API: subtasks[] hanya 1 level (desain Fase 2) —
    // rantai lebih dalam direkonstruksi buildTaskForest dari daftar
    // datar (B6d); L2 dibaca dari daftar datar, bukan dari
    // root.subtasks[0].subtasks[0].
    const myL2 = flatL2;
    check(
      'B6b. readback API: L2 membawa deliveredTo=Mid + acceptedAt + revisionNotes + events lengkap',
      myL2?.deliveredToAgentName === midName &&
        myL2.acceptedAt !== null &&
        myL2.revisionNotes.length === 1 &&
        myL2.revisionNotes[0].note === noteRevisi &&
        ['delivered', 'accepted', 'revision_requested'].every((et) => myL2.events.some((e) => e.eventType === et)),
      `to=${myL2?.deliveredToAgentName} acceptedAt=${myL2?.acceptedAt} notes=${myL2?.revisionNotes.length} events=${myL2?.events.map((e) => e.eventType).join(',')}`,
    );
    check(
      'B6c. readback API: L2 parentTitle/parentAgentName (dua arah) + divisi pelaksana IT',
      (myL2?.parentTitle?.includes('Bagian OM') ?? false) &&
        myL2?.parentAgentName === midName &&
        (myL2?.agentDepartmentName?.includes('Divisi IT Uji F6') ?? false),
      `parent=${myL2?.parentTitle}/${myL2?.parentAgentName} dept=${myL2?.agentDepartmentName}`,
    );
    const forestB = buildTaskForest(mapped);
    const myTree = forestB.find((t) => t.node.id === rootId);
    check(
      'B6d. forest dari readback: rantai uji 4 simpul (probe L3 CANCELLED ikut terhitung), kedalaman 3',
      !!myTree && countTreeNodes(myTree) === 4 && treeMaxDepth(myTree) === 3,
      myTree ? `nodes=${countTreeNodes(myTree)} depth=${treeMaxDepth(myTree)}` : 'rantai tidak ditemukan',
    );
    check(
      'B6e. filter divisi IT: rantai uji masuk (Head pelaksana IT)',
      !!myTree && filterChains(forestB, deptItId).some((t) => t.node.id === rootId),
    );
    check(
      'B6f. filter divisi Keuangan: rantai uji masuk (Mid pelaksana + pemberi L2)',
      !!myTree && filterChains(forestB, deptKeuId).some((t) => t.node.id === rootId),
    );
    check(
      'B6g. filter divisi kosong (tanpa agent): rantai uji TIDAK masuk',
      !filterChains(forestB, deptKosongId).some((t) => t.node.id === rootId),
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
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiF6' } },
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

  console.log(`[verify-task-delegation-fase6] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase6] GAGAL:', e?.message ?? e);
  process.exit(1);
});
