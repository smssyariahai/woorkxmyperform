// Verifikasi Fase 5 alur delegasi tugas berjenjang — peran & kepala divisi.
// Service-level (tanpa HTTP: route handler butuh sesi login; logika yang
// diuji SAMA dengan yang dipakai route/helper).
//
// Kasus:
//  1. Pemetaan peran default di registry: nama agent bawaan TIDAK berubah;
//     Aria=Agent Manager, Bima=Operational Manager, Citra=Kepala Divisi IT,
//     Dian=Kepala Divisi Keuangan, Eko tetap staf; tools tiap agent tidak
//     berubah (semua tetap memegang delegasi_tugas); instruksi Aria tetap
//     memerintahkan pecah 2-5 subtask + delegasi; isBuiltinAgent tetap
//     berbasis nama.
//  2. Aturan puncak Fase 2 dengan peran baru (sintetis + DB WOORK):
//     Aria (Agent Manager) → rule 'aria'; tanpa Aria, Bima
//     (Operational Manager) root → 'manager-root'; tanpa keduanya,
//     Citra/Dian (Kepala Divisi …) root → 'oldest-root' — mendokumentasikan
//     bahwa "Kepala Divisi" tidak cocok regex /manager|ceo/i, sama seperti
//     "Manajer IT" sebelumnya; resolveTopAgent WOORK tetap memilih Aria.
//  3. ensureAgents create-only: tidak membuat duplikat agent bawaan;
//     TIDAK menimpa role agent yang sudah diedit manual (diuji dengan
//     menukar sementara role Aria lalu memastikan seed tidak
//     mengembalikannya ke registry, lalu dipulihkan di finally).
//  4. Kepala divisi (Department.headAgentId): validateHeadAgentId menerima
//     agent org sama + null, menolak id tak dikenal dan agent org lain;
//     set → terbaca, ganti → terbaca yang baru; satu agent BOLEH menjadi
//     kepala dua divisi; hapus divisi → headAgentId ikut hilang bersama
//     baris (tanpa FK, tanpa yatim); nama kepala ter-resolve seperti
//     pemetaan GET /api/admin/departments.
//  5. Seed vs data lama (dokumentasi lewat assert): agent WOORK yang
//     sudah ada mempertahankan role DB-nya — registry hanya default
//     untuk agent bawaan yang baru di-seed (lihat 3b).
//
// Semua data uji dibersihkan di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase5.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { AGENT_DEFINITIONS } from '../lib/agents/registry';
import { BUILTIN_AGENT_NAMES, isBuiltinAgent, validateHeadAgentId } from '../lib/agents/manage';
import { ensureAgents } from '../lib/agents/scheduler';
import {
  pickTopAgent,
  resolveTopAgent,
  type HierarchyAgentRow,
} from '../lib/agents/hierarchy';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiF5${tag}-${stamp}`;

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

const cand = (
  name: string,
  role: string,
  reportsToId: string | null,
  isEnabled = true,
  createdAt = new Date('2026-01-01T00:00:00Z'),
): HierarchyAgentRow => ({
  id: `id-${name}`,
  name,
  role,
  reportsToId,
  isEnabled,
  createdAt,
  tools: '[]',
});

const EXPECTED_ROLES: Record<string, string> = {
  Aria: 'Agent Manager',
  Bima: 'Operational Manager',
  Citra: 'Kepala Divisi IT',
  Dian: 'Kepala Divisi Keuangan',
  Eko: 'Staf teknis virtual',
};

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
  // Role asli Aria — dipulihkan di finally bila uji 3b sempat menukarnya.
  let ariaOriginalRole: string | null = null;
  let ariaRoleSwapped = false;

  const mkAgent = async (name: string) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji Fase 5 (data uji, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: '[]',
        systemInstructions: '',
        isEnabled: true,
        reportsToId: null,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };

  try {
    // --- 1. pemetaan peran default di registry ---
    const defNames = AGENT_DEFINITIONS.map((d) => d.name);
    check(
      '1a. nama agent bawaan TIDAK berubah (Aria/Bima/Citra/Dian/Eko)',
      JSON.stringify(defNames) === JSON.stringify(['Aria', 'Bima', 'Citra', 'Dian', 'Eko']),
      defNames.join(','),
    );
    const roleOk = AGENT_DEFINITIONS.every((d) => EXPECTED_ROLES[d.name] === d.role);
    check(
      '1b. peran default: Aria=Agent Manager, Bima=Operational Manager, Citra=Kepala Divisi IT, Dian=Kepala Divisi Keuangan, Eko=staf',
      roleOk,
      AGENT_DEFINITIONS.map((d) => `${d.name}=${d.role}`).join(' | '),
    );
    const toolsOk = AGENT_DEFINITIONS.every((d) => {
      const t: string[] = d.tools as unknown as string[];
      return Array.isArray(t) && t.includes('delegasi_tugas');
    });
    check('1c. semua agent bawaan tetap memegang tool delegasi_tugas', toolsOk);
    const ariaDef = AGENT_DEFINITIONS.find((d) => d.name === 'Aria')!;
    check(
      '1d. instruksi Aria tetap: pecah 2-5 subtask + delegasikan',
      ariaDef.systemInstructions.includes('2-5 subtask') &&
        ariaDef.systemInstructions.includes('delegasi_tugas'),
    );
    check(
      '1e. isBuiltinAgent tetap berbasis nama (5 bawaan true, nama uji false)',
      BUILTIN_AGENT_NAMES.length === 5 &&
        ['Aria', 'Bima', 'Citra', 'Dian', 'Eko'].every((n) => isBuiltinAgent(n)) &&
        !isBuiltinAgent('Aria2') &&
        !isBuiltinAgent(mkName('X')),
      BUILTIN_AGENT_NAMES.join(','),
    );

    // --- 2. aturan puncak Fase 2 dengan peran baru ---
    const r2a = pickTopAgent([
      cand('Bima', 'Operational Manager', 'id-Aria'),
      cand('Aria', 'Agent Manager', null),
    ]);
    check(
      '2a. Aria (Agent Manager) aktif → puncak (rule aria)',
      r2a.agent?.name === 'Aria' && r2a.rule === 'aria',
      JSON.stringify(r2a),
    );
    const r2b = pickTopAgent([
      cand('Citra', 'Kepala Divisi IT', null, true, new Date('2026-01-01T00:00:00Z')),
      cand('Bima', 'Operational Manager', null, true, new Date('2026-01-02T00:00:00Z')),
    ]);
    check(
      '2b. tanpa Aria, Bima (Operational Manager) root → manager-root',
      r2b.agent?.name === 'Bima' && r2b.rule === 'manager-root',
      JSON.stringify(r2b),
    );
    const r2c = pickTopAgent([
      cand('Dian', 'Kepala Divisi Keuangan', null, true, new Date('2026-01-02T00:00:00Z')),
      cand('Citra', 'Kepala Divisi IT', null, true, new Date('2026-01-01T00:00:00Z')),
    ]);
    check(
      '2c. tanpa Aria/Bima, kepala divisi root → oldest-root ("Kepala Divisi" tidak cocok /manager|ceo/i — sama seperti "Manajer" sebelumnya)',
      r2c.agent?.name === 'Citra' && r2c.rule === 'oldest-root',
      JSON.stringify(r2c),
    );
    const topDb = await runWithTenant(WOORK_CODE, () => resolveTopAgent(WOORK_ORG));
    check(
      '2d. resolveTopAgent WOORK (DB) tetap memilih Aria (rule aria)',
      topDb.agent?.name === 'Aria' && topDb.rule === 'aria',
      `${topDb.agent?.name ?? 'null'} / ${topDb.rule}`,
    );

    // --- 3. ensureAgents create-only ---
    const ariaBefore = await woork.agent.findFirst({
      where: { organizationId: WOORK_ORG, name: 'Aria' },
      select: { id: true, role: true },
    });
    if (!ariaBefore) {
      check('3a. prasyarat: Aria ada di WOORK', false, 'Aria tidak ditemukan');
    } else {
      ariaOriginalRole = ariaBefore.role;
      const countBefore = await woork.agent.count({
        where: { organizationId: WOORK_ORG, name: 'Aria' },
      });
      await runWithTenant(WOORK_CODE, () => ensureAgents(WOORK_ORG));
      const countAfter = await woork.agent.count({
        where: { organizationId: WOORK_ORG, name: 'Aria' },
      });
      const ariaAfterSeed = await woork.agent.findFirst({
        where: { id: ariaBefore.id },
        select: { role: true },
      });
      check(
        '3a. ensureAgents tidak membuat duplikat Aria',
        countBefore === 1 && countAfter === 1,
        `sebelum=${countBefore} sesudah=${countAfter}`,
      );
      check(
        '3b. ensureAgents tidak menimpa role DB yang sudah ada (seed ≠ sumber kebenaran)',
        ariaAfterSeed?.role === ariaOriginalRole,
        `role DB=${ariaAfterSeed?.role} (registry=${EXPECTED_ROLES.Aria})`,
      );
      // 3c. edit manual dipertahankan: tukar role Aria sementara, seed
      // lagi, pastikan TIDAK dikembalikan ke registry, lalu pulihkan.
      const markerRole = `Peran edit manual uji ${stamp}`;
      await woork.agent.update({ where: { id: ariaBefore.id }, data: { role: markerRole } });
      ariaRoleSwapped = true;
      await runWithTenant(WOORK_CODE, () => ensureAgents(WOORK_ORG));
      const ariaAfterEdit = await woork.agent.findFirst({
        where: { id: ariaBefore.id },
        select: { role: true },
      });
      check(
        '3c. role yang diedit manual TIDAK ditimpa seed (tetap seperti editan)',
        ariaAfterEdit?.role === markerRole,
        `role=${ariaAfterEdit?.role}`,
      );
      await woork.agent.update({ where: { id: ariaBefore.id }, data: { role: ariaOriginalRole } });
      ariaRoleSwapped = false;
      const ariaRestored = await woork.agent.findFirst({
        where: { id: ariaBefore.id },
        select: { role: true },
      });
      check('3d. role Aria dipulihkan ke nilai semula setelah uji', ariaRestored?.role === ariaOriginalRole);
    }

    // --- 4. kepala divisi (Department.headAgentId) ---
    const headAId = await mkAgent(mkName('HeadA'));
    const headBId = await mkAgent(mkName('HeadB'));
    // 4a. validasi helper (dipakai POST/PATCH /api/admin/departments).
    const vSame = await validateHeadAgentId(woork as any, WOORK_ORG, headAId);
    const vNull = await validateHeadAgentId(woork as any, WOORK_ORG, null);
    const vUnknown = await validateHeadAgentId(woork as any, WOORK_ORG, 'id-tidak-ada');
    const vOtherOrg = await validateHeadAgentId(woork as any, 'org-lain-yang-tidak-ada', headAId);
    check('4a. validateHeadAgentId: agent org sama OK', vSame.ok === true, JSON.stringify(vSame));
    check('4b. validateHeadAgentId: null OK (lepas kepala)', vNull.ok === true, JSON.stringify(vNull));
    check(
      '4c. validateHeadAgentId: id tak dikenal DITOLAK',
      vUnknown.ok === false,
      JSON.stringify(vUnknown),
    );
    check(
      '4d. validateHeadAgentId: agent org lain DITOLAK',
      vOtherOrg.ok === false,
      JSON.stringify(vOtherOrg),
    );
    // 4e. set → terbaca; ganti → terbaca yang baru.
    const dept1 = await woork.department.create({
      data: { organizationId: WOORK_ORG, name: `Divisi Uji F5-1 ${stamp}`, headAgentId: headAId },
      select: { id: true, headAgentId: true },
    });
    createdDeptIds.push(dept1.id);
    const read1 = await woork.department.findUnique({
      where: { id: dept1.id },
      select: { headAgentId: true },
    });
    check('4e. headAgentId di-set → terbaca kembali', read1?.headAgentId === headAId, read1?.headAgentId ?? 'null');
    await woork.department.update({ where: { id: dept1.id }, data: { headAgentId: headBId } });
    const read2 = await woork.department.findUnique({
      where: { id: dept1.id },
      select: { headAgentId: true },
    });
    check('4f. headAgentId diganti → terbaca yang baru', read2?.headAgentId === headBId, read2?.headAgentId ?? 'null');
    // 4g. satu agent boleh mengepalai dua divisi.
    const dept2 = await woork.department.create({
      data: { organizationId: WOORK_ORG, name: `Divisi Uji F5-2 ${stamp}`, headAgentId: headAId },
      select: { id: true, headAgentId: true },
    });
    createdDeptIds.push(dept2.id);
    const both = await woork.department.findMany({
      where: { id: { in: [dept1.id, dept2.id] } },
      select: { id: true, headAgentId: true },
    });
    check(
      '4g. satu agent BOLEH menjadi kepala dua divisi',
      both.length === 2 && both.some((d) => d.id === dept2.id && d.headAgentId === headAId),
      JSON.stringify(both),
    );
    // 4h. nama kepala ter-resolve seperti pemetaan GET /api/admin/departments.
    const headRow = await woork.agent.findFirst({
      where: { id: headAId, organizationId: WOORK_ORG },
      select: { name: true },
    });
    check(
      '4h. nama kepala divisi ter-resolve dari Agent org sama',
      headRow?.name === mkName('HeadA'),
      headRow?.name ?? 'null',
    );
    // 4i. hapus divisi → headAgentId ikut hilang bersama baris (tanpa FK).
    await woork.department.delete({ where: { id: dept2.id } });
    createdDeptIds.splice(createdDeptIds.indexOf(dept2.id), 1);
    const gone = await woork.department.findUnique({ where: { id: dept2.id } });
    const agentStillThere = await woork.agent.findUnique({
      where: { id: headAId },
      select: { id: true },
    });
    check(
      '4i. hapus divisi → baris (+headAgentId) hilang, agent kepala tetap ada',
      gone === null && agentStillThere?.id === headAId,
      `dept=${gone ? 'masih ada' : 'hilang'} agent=${agentStillThere ? 'ada' : 'hilang'}`,
    );
    // 4j. lepas kepala (null) → terbaca null.
    await woork.department.update({ where: { id: dept1.id }, data: { headAgentId: null } });
    const read3 = await woork.department.findUnique({
      where: { id: dept1.id },
      select: { headAgentId: true },
    });
    check('4j. headAgentId dilepas (null) → terbaca null', read3?.headAgentId === null, String(read3?.headAgentId));
  } finally {
    // --- bersih-bersih ---
    if (ariaRoleSwapped && ariaOriginalRole !== null) {
      await woork.agent
        .updateMany({ where: { organizationId: WOORK_ORG, name: 'Aria' }, data: { role: ariaOriginalRole } })
        .catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    await woork.department
      .deleteMany({ where: { organizationId: WOORK_ORG, name: { contains: stamp } } })
      .catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiF5' } },
    });
    const leftoverDepts = await woork.department.count({
      where: { organizationId: WOORK_ORG, name: { contains: stamp } },
    });
    const ariaFinal = await woork.agent.findFirst({
      where: { organizationId: WOORK_ORG, name: 'Aria' },
      select: { role: true },
    });
    console.log(
      `INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverDepts} divisi (harap 0, 0); role Aria akhir=${ariaFinal?.role ?? 'null'} (semula=${ariaOriginalRole ?? '?'})`,
    );
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-fase5] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase5] GAGAL:', e?.message ?? e);
  process.exit(1);
});
