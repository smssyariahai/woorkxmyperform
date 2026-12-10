// Verifikasi Fase 3 edit struktur di chart — service-level (tanpa HTTP:
// route handler butuh sesi login; logika yang diuji SAMA dengan yang
// dipakai route API: validateReportsToId + syncWorkstationAssignmentDepartment
// di lib/agents/manage.ts, descendantIds di lib/kantor/org-tree.ts, dan
// perilaku FK ON DELETE SET NULL di DB).
//
// Kasus:
//  1. Pindah atasan via PATCH tersimpan + terbaca di GET (A→B, lalu A→C)
//  2. Siklus dicegah server (PATCH B→A ditolak setelah A→B)
//  3. Client: dropdown atasan tidak menawarkan keturunan sendiri
//     (descendantIds — dipakai form edit + validasi drop chart)
//  4. Divisi berubah → AgentWorkstationAssignment.departmentId tersinkron
//     (ke D2, lalu ke null); sync no-op bila agent belum punya assignment
//  5. Lepas atasan → agent jadi root
//  6. Hapus atasan → anak jadi root (FK ON DELETE SET NULL)
//  7. Hapus divisi melepaskan agent → assignment ikut tersinkron ke null
//     (logika yang sama dengan DELETE /api/admin/departments/:id)
// Plus (read-only): hitung assignment departmentId yang masih basi.
//
// Semua data uji dihapus di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-org-chart-edit.ts
import { getTenantClientForCode } from '../lib/tenant/resolver';
import {
  syncWorkstationAssignmentDepartment,
  validateReportsToId,
} from '../lib/agents/manage';
import { buildOrgTree, descendantIds } from '../lib/kantor/org-tree';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiChart${tag}-${stamp}`;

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

async function main() {
  const woork = await getTenantClientForCode(WOORK_CODE);

  const woorkAny = await woork.agent.findFirst({ select: { organizationId: true } });
  if (!woorkAny) {
    console.log('FAIL  prasyarat: WOORK butuh minimal 1 agent — batal');
    process.exit(1);
  }
  const ORG = woorkAny.organizationId;

  const createdAgentIds: string[] = [];
  const createdDeptIds: string[] = [];

  const mkAgent = async (
    name: string,
    extra: { reportsToId?: string | null; departmentId?: string | null } = {},
  ) => {
    const a = await woork.agent.create({
      data: {
        organizationId: ORG,
        name,
        role: 'Penguji chart (data uji Fase 3, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: '[]',
        systemInstructions: '',
        isEnabled: false,
        reportsToId: extra.reportsToId ?? null,
        departmentId: extra.departmentId ?? null,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };

  /** Tiruan PATCH /api/kantor/agents/[id] untuk reportsToId: validasi
   *  server yang sama + update + (bila dept berubah) sync assignment. */
  const patchReportsTo = async (agentId: string, reportsToId: string | null) => {
    const v = await validateReportsToId(woork, ORG, agentId, reportsToId);
    if (!v.ok) return { ok: false as const, message: v.message };
    await woork.agent.update({ where: { id: agentId }, data: { reportsToId } });
    return { ok: true as const };
  };

  const getAgent = (id: string) =>
    woork.agent.findUnique({
      where: { id },
      select: { reportsToId: true, departmentId: true },
    });

  try {
    // --- setup: 2 divisi uji + rantai A→B→C ---
    const dept1 = await woork.department.create({
      data: { organizationId: ORG, name: `DIV-UJI-CHART1-${stamp}` },
      select: { id: true },
    });
    const dept2 = await woork.department.create({
      data: { organizationId: ORG, name: `DIV-UJI-CHART2-${stamp}` },
      select: { id: true },
    });
    createdDeptIds.push(dept1.id, dept2.id);

    const aId = await mkAgent(mkName('A'));
    const bId = await mkAgent(mkName('B'));
    const cId = await mkAgent(mkName('C'));

    // 1. Pindah atasan via PATCH tersimpan + terbaca di GET.
    const p1 = await patchReportsTo(aId, bId);
    check('1a. PATCH A→B diterima', p1.ok, p1.ok ? '' : p1.message);
    const aRow = await getAgent(aId);
    check('1b. GET A: reportsToId = B', aRow?.reportsToId === bId, `reportsToId=${aRow?.reportsToId}`);
    const p2 = await patchReportsTo(aId, cId);
    check('1c. PATCH A→C (pindah atasan) diterima', p2.ok, p2.ok ? '' : p2.message);
    const aRow2 = await getAgent(aId);
    check('1d. GET A: reportsToId = C', aRow2?.reportsToId === cId, `reportsToId=${aRow2?.reportsToId}`);

    // 2. Siklus dicegah server: bangun A→B→C, lalu C→A harus ditolak.
    await patchReportsTo(aId, bId);
    await patchReportsTo(bId, cId);
    const cyc = await validateReportsToId(woork, ORG, cId, aId);
    check('2. PATCH C→A (siklus) ditolak server', !cyc.ok, cyc.ok ? 'diterima' : cyc.message);

    // 3. Client: dropdown atasan tidak menawarkan keturunan sendiri.
    //    Rantai saat ini A→B→C (C root). Untuk C: keturunan = {A, B}.
    const flat = await woork.agent.findMany({
      where: { organizationId: ORG },
      select: {
        id: true, name: true, role: true, avatarColor: true,
        isEnabled: true, reportsToId: true, departmentId: true,
      },
    });
    const tree = buildOrgTree(flat);
    check('3a. buildOrgTree: C root dengan rantai ke A', tree.roots.some((r) => r.agent.id === cId), '');
    const descC = descendantIds(flat, cId);
    check(
      '3b. descendantIds(C) = {A, B}',
      descC.size === 2 && descC.has(aId) && descC.has(bId),
      [...descC].join(','),
    );
    const managerOptionsForC = flat
      .filter((x) => x.id !== cId && !descC.has(x.id))
      .map((x) => x.id);
    check(
      '3c. dropdown atasan C tidak menawarkan A/B (keturunan)',
      !managerOptionsForC.includes(aId) && !managerOptionsForC.includes(bId),
      '',
    );
    const descA = descendantIds(flat, aId);
    check('3d. descendantIds(A) kosong (daun)', descA.size === 0, [...descA].join(','));

    // 4. Divisi berubah → assignment tersinkron.
    const dId = await mkAgent(mkName('D'), { departmentId: dept1.id });
    // Tiruan PUT /api/kantor/workstations: assignment ditulis dari
    // Agent.departmentId saat assign (salinan denormalisasi).
    await woork.agentWorkstationAssignment.create({
      data: {
        organizationId: ORG,
        agentId: dId,
        departmentId: dept1.id,
        building: 'office',
        floor: 1,
        room: 'Workspace',
        workstationId: `uji-chart-${stamp}`,
      },
    });
    const getAssign = () =>
      woork.agentWorkstationAssignment.findUnique({
        where: { agentId: dId },
        select: { departmentId: true },
      });
    const asg0 = await getAssign();
    check('4a. assignment awal departmentId = D1', asg0?.departmentId === dept1.id, `departmentId=${asg0?.departmentId}`);
    // Tiruan PATCH agent: ubah departmentId D1→D2 + sync helper.
    await woork.agent.update({ where: { id: dId }, data: { departmentId: dept2.id } });
    await syncWorkstationAssignmentDepartment(woork, dId, dept2.id);
    const asg1 = await getAssign();
    const dRow = await getAgent(dId);
    check(
      '4b. divisi D1→D2: GET agent + assignment sama-sama D2',
      dRow?.departmentId === dept2.id && asg1?.departmentId === dept2.id,
      `agent=${dRow?.departmentId} assignment=${asg1?.departmentId}`,
    );
    await woork.agent.update({ where: { id: dId }, data: { departmentId: null } });
    await syncWorkstationAssignmentDepartment(woork, dId, null);
    const asg2 = await getAssign();
    check('4c. divisi dilepas: assignment.departmentId = null', asg2?.departmentId === null, `departmentId=${asg2?.departmentId}`);
    // Sync no-op bila agent belum punya assignment (tidak throw).
    const eId = await mkAgent(mkName('E'));
    let noThrow = true;
    try {
      await syncWorkstationAssignmentDepartment(woork, eId, dept1.id);
    } catch {
      noThrow = false;
    }
    check('4d. sync no-op tanpa assignment (tidak throw)', noThrow, '');

    // 5. Lepas atasan → agent jadi root.
    const p5 = await patchReportsTo(aId, null);
    check('5a. PATCH A→null diterima', p5.ok, p5.ok ? '' : p5.message);
    const aRow5 = await getAgent(aId);
    check('5b. GET A: reportsToId = null (root)', aRow5?.reportsToId === null, `reportsToId=${aRow5?.reportsToId}`);

    // 6. Hapus atasan → anak jadi root (FK ON DELETE SET NULL).
    //    Rantai saat ini B→C (A sudah root). Hapus C: B jadi root.
    await woork.agent.delete({ where: { id: cId } });
    createdAgentIds.splice(createdAgentIds.indexOf(cId), 1);
    const bRow = await getAgent(bId);
    check('6. hapus C → B jadi root', bRow?.reportsToId === null, `reportsToId=${bRow?.reportsToId}`);

    // 7. Hapus divisi melepaskan agent → assignment ikut null.
    //    (Tiruan DELETE /api/admin/departments/:id: updateMany agent +
    //    sync per agent yang dilepas.)
    const fId = await mkAgent(mkName('F'), { departmentId: dept2.id });
    await woork.agentWorkstationAssignment.create({
      data: {
        organizationId: ORG,
        agentId: fId,
        departmentId: dept2.id,
        building: 'office',
        floor: 1,
        room: 'Workspace',
        workstationId: `uji-chart-f-${stamp}`,
      },
    });
    const released = await woork.agent.findMany({
      where: { organizationId: ORG, departmentId: dept2.id },
      select: { id: true },
    });
    await woork.agent.updateMany({
      where: { organizationId: ORG, departmentId: dept2.id },
      data: { departmentId: null },
    });
    for (const a of released) {
      await syncWorkstationAssignmentDepartment(woork, a.id, null);
    }
    const fAssign = await woork.agentWorkstationAssignment.findUnique({
      where: { agentId: fId },
      select: { departmentId: true },
    });
    const fRow = await getAgent(fId);
    check(
      '7. hapus divisi: agent + assignment F sama-sama null',
      fRow?.departmentId === null && fAssign?.departmentId === null,
      `agent=${fRow?.departmentId} assignment=${fAssign?.departmentId}`,
    );

    // Temuan (read-only): assignment basi yang tersisa di org ini.
    const assignments = await woork.agentWorkstationAssignment.findMany({
      where: { organizationId: ORG },
      select: { agentId: true, departmentId: true },
    });
    const agentsById = new Map(
      (await woork.agent.findMany({
        where: { organizationId: ORG },
        select: { id: true, departmentId: true },
      })).map((a) => [a.id, a.departmentId ?? null] as const),
    );
    const stale = assignments.filter(
      (w) => agentsById.has(w.agentId) && (w.departmentId ?? null) !== (agentsById.get(w.agentId) ?? null),
    );
    console.log(`INFO  workstation assignment: ${assignments.length} baris, ${stale.length} departmentId basi vs Agent.departmentId`);
  } finally {
    // --- bersih-bersih: kembalikan staging seperti semula ---
    // (Assignment ikut terhapus via FK Cascade saat agent dihapus.)
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftover = await woork.agent.count({
      where: { organizationId: ORG, name: { startsWith: 'UjiChart' } },
    });
    const leftoverDept = await woork.department.count({
      where: { organizationId: ORG, name: { startsWith: 'DIV-UJI-CHART' } },
    });
    const leftoverAsg = await woork.agentWorkstationAssignment.count({
      where: { organizationId: ORG, workstationId: { startsWith: 'uji-chart' } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftover} agent, ${leftoverDept} divisi, ${leftoverAsg} assignment (harap 0, 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-org-chart-edit] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-org-chart-edit] GAGAL:', e?.message ?? e);
  process.exit(1);
});
