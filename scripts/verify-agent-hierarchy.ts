// Verifikasi Fase 1 hierarki agent — service-level (tanpa HTTP: route
// handler butuh sesi login; logika yang diuji SAMA dengan yang dipakai
// route API: validateAgentInput + validateReportsToId +
// validateDepartmentId di lib/agents/manage.ts, dan perilaku FK
// ON DELETE SET NULL di DB).
//
// Kasus:
//  1. Atasan beda org ditolak            6. departmentId valid tersimpan
//  2. Diri sendiri ditolak               7. departmentId beda org ditolak
//  3. Siklus ditolak (B→A; C→A menutup rantai A→B→C)   8. Root default (tanpa atasan = NULL)
//  4. Atasan valid diterima + tersimpan  9. Agent bawaan tetap tanpa atasan
//  5. Hapus atasan → anak jadi root      10. Atasan dinonaktifkan: relasi tetap
// 11. validateAgentInput: reportsToId/departmentId lolos + dipertahankan
//     saat PATCH tanpa field itu; tipe bukan string ditolak.
// Plus (read-only): hitung AgentWorkstationAssignment.departmentId yang
// basi vs Agent.departmentId — temuan Fase 1, BUKAN bagian uji lolos/gagal.
//
// Semua data uji dihapus di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-agent-hierarchy.ts
import { getTenantClientForCode } from '../lib/tenant/resolver';
import {
  validateAgentInput,
  validateDepartmentId,
  validateReportsToId,
} from '../lib/agents/manage';
import { BUILTIN_AGENT_NAMES } from '../lib/agents/manage';

const WOORK_CODE = 'woork_t_7862d085';
const OMEGA_CODE = 'woork_t_af9d7975';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiHier${tag}-${stamp}`;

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
  const omega = await getTenantClientForCode(OMEGA_CODE);

  // --- org id diturunkan dari data nyata (bukan hardcode) ---
  const woorkAny = await woork.agent.findFirst({ select: { organizationId: true } });
  const omegaAny = await omega.agent.findFirst({ select: { organizationId: true } });
  if (!woorkAny || !omegaAny) {
    console.log('FAIL  prasyarat: WOORK/OMEGA butuh minimal 1 agent — batal');
    process.exit(1);
  }
  const WOORK_ORG = woorkAny.organizationId;
  const OMEGA_ORG = omegaAny.organizationId;

  const createdAgentIds: string[] = [];
  const createdDeptIds: string[] = [];
  const createdOmegaAgentIds: string[] = [];
  const createdOmegaDeptIds: string[] = [];

  const mkAgent = async (
    client: typeof woork,
    orgId: string,
    name: string,
    extra: { reportsToId?: string | null; departmentId?: string | null; isEnabled?: boolean } = {},
  ) => {
    const a = await client.agent.create({
      data: {
        organizationId: orgId,
        name,
        role: 'Penguji hierarki (data uji Fase 1, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: '[]',
        systemInstructions: '',
        isEnabled: extra.isEnabled ?? false,
        reportsToId: extra.reportsToId ?? null,
        departmentId: extra.departmentId ?? null,
      },
      select: { id: true },
    });
    return a.id;
  };

  try {
    // --- setup: divisi uji WOORK + OMEGA ---
    const deptW = await woork.department.create({
      data: { organizationId: WOORK_ORG, name: `DIV-UJI-HIER-${stamp}` },
      select: { id: true },
    });
    createdDeptIds.push(deptW.id);
    const deptO = await omega.department.create({
      data: { organizationId: OMEGA_ORG, name: `DIV-UJI-HIER-X-${stamp}` },
      select: { id: true },
    });
    createdOmegaDeptIds.push(deptO.id);

    // Agen OMEGA untuk uji lintas org (dipakai apa adanya, lalu dihapus).
    const omegaAgentId = await mkAgent(omega, OMEGA_ORG, mkName('Omega'));
    createdOmegaAgentIds.push(omegaAgentId);

    const aId = await mkAgent(woork, WOORK_ORG, mkName('A'));
    const bId = await mkAgent(woork, WOORK_ORG, mkName('B'));
    const cId = await mkAgent(woork, WOORK_ORG, mkName('C'));
    createdAgentIds.push(aId, bId, cId);

    // 1. Atasan beda org ditolak.
    const cross = await validateReportsToId(woork, WOORK_ORG, aId, omegaAgentId);
    check('1. atasan beda org ditolak', !cross.ok, cross.ok ? 'diterima' : cross.message);

    // 2. Diri sendiri ditolak.
    const self = await validateReportsToId(woork, WOORK_ORG, aId, aId);
    check('2. diri sendiri ditolak', !self.ok, self.ok ? 'diterima' : self.message);

    // 3. Siklus ditolak: bangun A→B→C, lalu B→A dan A→C harus ditolak.
    const ab = await validateReportsToId(woork, WOORK_ORG, aId, bId);
    check('3a. A→B valid', ab.ok, ab.ok ? '' : ab.message);
    if (ab.ok) await woork.agent.update({ where: { id: aId }, data: { reportsToId: bId } });
    const bc = await validateReportsToId(woork, WOORK_ORG, bId, cId);
    check('3b. B→C valid', bc.ok, bc.ok ? '' : bc.message);
    if (bc.ok) await woork.agent.update({ where: { id: bId }, data: { reportsToId: cId } });
    const ba = await validateReportsToId(woork, WOORK_ORG, bId, aId);
    check('3c. B→A (siklus langsung) ditolak', !ba.ok, ba.ok ? 'diterima' : ba.message);
    // Rantai saat ini A→B→C (C root). C→A menutup siklus C→A→B→C.
    const ca = await validateReportsToId(woork, WOORK_ORG, cId, aId);
    check('3d. C→A (C→keturunannya) ditolak', !ca.ok, ca.ok ? 'diterima' : ca.message);

    // 4. Atasan valid diterima + tersimpan.
    const aRow = await woork.agent.findUnique({ where: { id: aId }, select: { reportsToId: true } });
    check('4. atasan valid tersimpan (A.reportsToId = B)', aRow?.reportsToId === bId, `reportsToId=${aRow?.reportsToId}`);

    // 5. Hapus atasan → anak jadi root (FK ON DELETE SET NULL).
    //    Hapus C (root rantai): B harus jadi root; lalu hapus B: A jadi root.
    await woork.agent.delete({ where: { id: cId } });
    const bRow = await woork.agent.findUnique({ where: { id: bId }, select: { reportsToId: true } });
    check('5a. hapus C → B jadi root', bRow?.reportsToId === null, `reportsToId=${bRow?.reportsToId}`);
    await woork.agent.delete({ where: { id: bId } });
    const aRow2 = await woork.agent.findUnique({ where: { id: aId }, select: { reportsToId: true } });
    check('5b. hapus B → A jadi root', aRow2?.reportsToId === null, `reportsToId=${aRow2?.reportsToId}`);

    // 6. departmentId valid tersimpan (+ nama divisi ikut terbaca).
    const deptOk = await validateDepartmentId(woork, WOORK_ORG, deptW.id);
    check('6a. departmentId se-org diterima', deptOk.ok, deptOk.ok ? '' : deptOk.message);
    await woork.agent.update({ where: { id: aId }, data: { departmentId: deptW.id } });
    const aDept = await woork.agent.findUnique({
      where: { id: aId },
      select: { departmentId: true, department: { select: { name: true } } },
    });
    check(
      '6b. departmentId tersimpan + nama divisi terbaca',
      aDept?.departmentId === deptW.id && aDept.department?.name === `DIV-UJI-HIER-${stamp}`,
      `departmentId=${aDept?.departmentId} name=${aDept?.department?.name}`,
    );

    // 7. departmentId beda org ditolak.
    const deptCross = await validateDepartmentId(woork, WOORK_ORG, deptO.id);
    check('7. departmentId beda org ditolak', !deptCross.ok, deptCross.ok ? 'diterima' : deptCross.message);

    // 8. Root default: agent baru tanpa reportsToId = NULL.
    const dId = await mkAgent(woork, WOORK_ORG, mkName('D'));
    createdAgentIds.push(dId);
    const dRow = await woork.agent.findUnique({ where: { id: dId }, select: { reportsToId: true } });
    check('8. agent baru tanpa atasan = root (NULL)', dRow?.reportsToId === null, `reportsToId=${dRow?.reportsToId}`);

    // 9. Agent bawaan tetap tanpa atasan (read-only).
    const builtins = await woork.agent.findMany({
      where: { organizationId: WOORK_ORG, name: { in: BUILTIN_AGENT_NAMES } },
      select: { name: true, reportsToId: true },
    });
    check(
      `9. ${builtins.length} agent bawaan tetap tanpa atasan`,
      builtins.length === 5 && builtins.every((b) => b.reportsToId === null),
      builtins.map((b) => `${b.name}:${b.reportsToId}`).join(', '),
    );

    // 10. Atasan dinonaktifkan: relasi anak tetap.
    const mId = await mkAgent(woork, WOORK_ORG, mkName('M'), { isEnabled: true });
    const kId = await mkAgent(woork, WOORK_ORG, mkName('K'), { reportsToId: mId });
    createdAgentIds.push(mId, kId);
    await woork.agent.update({ where: { id: mId }, data: { isEnabled: false } });
    const kRow = await woork.agent.findUnique({ where: { id: kId }, select: { reportsToId: true } });
    check('10. atasan dinonaktifkan → anak tetap melapor', kRow?.reportsToId === mId, `reportsToId=${kRow?.reportsToId}`);

    // 11. validateAgentInput: field baru lolos + dipertahankan saat PATCH.
    const vCreate = validateAgentInput({
      name: 'X', role: 'R', reportsToId: mId, departmentId: deptW.id,
    });
    check(
      '11a. validateAgentInput terima reportsToId/departmentId',
      vCreate.ok && vCreate.data?.reportsToId === mId && vCreate.data?.departmentId === deptW.id,
      vCreate.message ?? '',
    );
    const vBadType = validateAgentInput({ name: 'X', role: 'R', reportsToId: 123 });
    check('11b. validateAgentInput tolak reportsToId bukan string', !vBadType.ok, vBadType.message ?? '');
    const vKeep = validateAgentInput(
      { name: 'X', role: 'R' },
      { existing: { ...(vCreate.data as NonNullable<typeof vCreate.data>) } },
    );
    check(
      '11c. PATCH tanpa field hierarki pertahankan nilai lama',
      vKeep.ok && vKeep.data?.reportsToId === mId && vKeep.data?.departmentId === deptW.id,
      vKeep.message ?? '',
    );
    const vClear = validateAgentInput(
      { name: 'X', role: 'R', reportsToId: null, departmentId: '' },
      { existing: { ...(vCreate.data as NonNullable<typeof vCreate.data>) } },
    );
    check(
      '11d. PATCH reportsToId null / departmentId kosong = lepas',
      vClear.ok && vClear.data?.reportsToId === null && vClear.data?.departmentId === null,
      vClear.message ?? '',
    );

    // Temuan (read-only, bukan PASS/FAIL): workstation assignment basi?
    const assignments = await woork.agentWorkstationAssignment.findMany({
      where: { organizationId: WOORK_ORG },
      select: { agentId: true, departmentId: true },
    });
    const agentsById = new Map(
      (await woork.agent.findMany({
        where: { organizationId: WOORK_ORG },
        select: { id: true, departmentId: true },
      })).map((a) => [a.id, a.departmentId ?? null] as const),
    );
    const stale = assignments.filter((w) => agentsById.has(w.agentId) && (w.departmentId ?? null) !== (agentsById.get(w.agentId) ?? null));
    console.log(`INFO  workstation assignment: ${assignments.length} baris, ${stale.length} departmentId basi vs Agent.departmentId`);
  } finally {
    // --- bersih-bersih: kembalikan staging seperti semula ---
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdOmegaAgentIds) {
      await omega.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdOmegaDeptIds) {
      await omega.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftover = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiHier' } },
    });
    const leftoverDept = await woork.department.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'DIV-UJI-HIER-' } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftover} agent, ${leftoverDept} divisi (harap 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
    await omega.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-agent-hierarchy] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-agent-hierarchy] GAGAL:', e?.message ?? e);
  process.exit(1);
});
