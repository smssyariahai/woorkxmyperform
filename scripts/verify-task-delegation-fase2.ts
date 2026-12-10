// Verifikasi Fase 2 alur delegasi tugas berjenjang — service-level
// (tanpa HTTP: route handler butuh sesi login; logika yang diuji SAMA
// dengan yang dipakai route/tool/scheduler).
//
// Kasus:
//  1. pickTopAgent (murni, data sintetis): Aria aktif → aria; tanpa
//     Aria, root ber-role Manager/CEO → manager-root; tanpa itu, root
//     terlama → oldest-root; tanpa root aktif → null.
//  2. resolveTopAgent (DB WOORK): Aria sungguhan → rule 'aria'.
//  3. resolveCommandTargetAgent + adjustToolKeyForTop: perintah tanpa
//     nama agent → puncak (Aria); perintah menyebut Dian → TETAP puncak
//     (routedToTop) dengan namedAgent tercatat; tool topik yang tidak
//     dipegang puncak (rekap_keuangan) dikosongkan, tool yang dipegang
//     (laporan_kinerja) dipertahankan.
//  4. delegasi_tugas: ke bawahan langsung DITERIMA; ke cucu / ke root
//     lain / ke atas DITOLAK; depth >= 3 tetap ditolak.
//  5. delegateToSubordinate (delegasi manual Command Center): dari tugas
//     RUNNING ke bawahan langsung diterima (subtask QUEUED + parentTaskId
//     + pesan dlg-); ke bukan-bawahan ditolak; dari tugas COMPLETED
//     ditolak; kedalaman: rantai 0→1→2→3 diterima, ke-4 ditolak (batas
//     baru 3, dinaikkan dari 2 pada 2026-12-10 agar rantai 4 level
//     puncak→OM→kepala divisi→staff bisa dibuat).
//  6. Gerbang induk: hasPendingSubtasks true saat subtask QUEUED;
//     maybeCompleteParent no-op saat subtask belum terminal / induk
//     bukan WAITING_SUBTASKS; induk WAITING_SUBTASKS → COMPLETED saat
//     subtask terakhir COMPLETED atau FAILED. (Fase 3 mengubah 6e/6g:
//     DELIVERED TIDAK LAGI dihitung selesai — menahan induk sampai
//     diterima; lihat verify-task-delegation-fase3.ts.)
//  7. Rantai parent→subtask terbaca (include subtasks + parent).
//  8. getTaskDepth: 0 / 1 / 2 sepanjang rantai.
//
// CATATAN race: delegateToSubordinate me-enqueue subtask (scheduler
// in-process di proses tsx ini ikut jalan). Subtask uji dibuat untuk
// agent tanpa tool sehingga worker akan menggagalkannya setelah retry —
// karena itu status subtask hasil enqueue HANYA di-assert longgar
// (QUEUED/RUNNING) saat dibaca ulang dari DB; snapshot baris yang
// dikembalikan create-lah yang di-assert ketat. Semua data uji dihapus
// di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase2.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { TOOLS } from '../lib/agents/tools';
import {
  pickTopAgent,
  resolveTopAgent,
  resolveCommandTargetAgent,
  adjustToolKeyForTop,
  type HierarchyAgentRow,
} from '../lib/agents/hierarchy';
import { parseCommand } from '../lib/agents/intent';
import {
  SUBTASK_DONE_STATUSES,
  hasPendingSubtasks,
  maybeCompleteParent,
  delegateToSubordinate,
  getTaskDepth,
} from '../lib/agents/scheduler';

const WOORK_CODE = 'woork_t_7862d085';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiF2${tag}-${stamp}`;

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

async function main() {
  const woork = await getTenantClientForCode(WOORK_CODE);
  const woorkAny = await woork.agent.findFirst({ select: { organizationId: true } });
  if (!woorkAny) {
    console.log('FAIL  prasyarat: WOORK butuh minimal 1 agent — batal');
    process.exit(1);
  }
  const WOORK_ORG = woorkAny.organizationId;

  const createdAgentIds: string[] = [];
  const createdTaskIds: string[] = [];

  const mkAgent = async (name: string, reportsToId: string | null) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji delegasi Fase 2 (data uji, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: '[]',
        systemInstructions: '',
        isEnabled: true,
        reportsToId,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };
  const mkTask = async (agentId: string, title: string, status = 'RUNNING') => {
    const t = await woork.agentTask.create({
      data: { organizationId: WOORK_ORG, title, agentId, status },
      select: { id: true },
    });
    createdTaskIds.push(t.id);
    return t.id;
  };

  try {
    // --- 1. pickTopAgent (murni) ---
    const ariaRow = cand('Aria', 'Virtual CEO', null);
    const bimaRow = cand('Bima', 'Virtual COO', 'id-Aria');
    const r1 = pickTopAgent([bimaRow, ariaRow]);
    check('1a. Aria aktif → puncak (rule aria)', r1.agent?.name === 'Aria' && r1.rule === 'aria', JSON.stringify(r1));
    const mgr = cand('Mira', 'Operational Manager', null, true, new Date('2026-01-02T00:00:00Z'));
    const staff = cand('Sari', 'Staf', null, true, new Date('2026-01-01T00:00:00Z'));
    const r2 = pickTopAgent([staff, mgr]);
    check(
      '1b. tanpa Aria, root Manager/CEO → puncak (rule manager-root)',
      r2.agent?.name === 'Mira' && r2.rule === 'manager-root',
      JSON.stringify(r2),
    );
    const r3 = pickTopAgent([staff, cand('Tono', 'Staf', null, true, new Date('2026-01-03T00:00:00Z'))]);
    check(
      '1c. tanpa role Manager/CEO, root terlama → puncak (rule oldest-root)',
      r3.agent?.name === 'Sari' && r3.rule === 'oldest-root',
      JSON.stringify(r3),
    );
    const r4 = pickTopAgent([cand('X', 'Staf', 'id-Aria'), cand('Y', 'Manager', 'id-Aria', false)]);
    check('1d. tanpa root aktif → null (fallback perilaku lama)', r4.agent === null && r4.rule === null, JSON.stringify(r4));

    // --- 2. resolveTopAgent (DB WOORK) ---
    const topDb = await runWithTenant(WOORK_CODE, () => resolveTopAgent(WOORK_ORG));
    check(
      '2. resolveTopAgent WOORK → Aria (rule aria)',
      topDb.agent?.name === 'Aria' && topDb.rule === 'aria',
      `${topDb.agent?.name ?? 'null'} / ${topDb.rule}`,
    );
    const ariaTools = topDb.agent?.tools ?? '[]';

    // --- 3. routing perintah ke puncak ---
    const agentNames = (await woork.agent.findMany({
      where: { organizationId: WOORK_ORG },
      select: { name: true },
    })).map((r) => r.name);
    const intentPlain = parseCommand('buatkan laporan kinerja minggu ini', agentNames);
    const tgtPlain = await runWithTenant(WOORK_CODE, () =>
      resolveCommandTargetAgent(WOORK_ORG, intentPlain),
    );
    check(
      '3a. perintah tanpa nama agent → puncak (Aria, routedToTop)',
      tgtPlain.agent?.name === 'Aria' && tgtPlain.routedToTop === true,
      `${tgtPlain.agent?.name} routedToTop=${tgtPlain.routedToTop}`,
    );
    const intentDian = parseCommand('Dian, rekap keuangan bulan September', agentNames);
    const tgtDian = await runWithTenant(WOORK_CODE, () =>
      resolveCommandTargetAgent(WOORK_ORG, intentDian),
    );
    check(
      '3b. perintah menyebut Dian → TETAP puncak (routedToTop, namedAgent=Dian)',
      tgtDian.agent?.name === 'Aria' && tgtDian.routedToTop === true && tgtDian.namedAgent === 'Dian',
      `${tgtDian.agent?.name} routedToTop=${tgtDian.routedToTop} named=${tgtDian.namedAgent}`,
    );
    check(
      '3c. tool topik bukan milik puncak dikosongkan (rekap_keuangan → null)',
      adjustToolKeyForTop(ariaTools, 'rekap_keuangan') === null,
      `tools Aria: ${ariaTools}`,
    );
    check(
      '3d. tool milik puncak dipertahankan (laporan_kinerja)',
      adjustToolKeyForTop(ariaTools, 'laporan_kinerja') === 'laporan_kinerja',
      `tools Aria: ${ariaTools}`,
    );
    check('3e. toolKey null tetap null', adjustToolKeyForTop(ariaTools, null) === null);

    // --- setup hierarki uji: Top → Mid → Staff → Junior → Trainee; Other root ---
    const topName = mkName('Top');
    const midName = mkName('Mid');
    const staffName = mkName('Staff');
    const juniorName = mkName('Junior');
    const traineeName = mkName('Trainee');
    const otherName = mkName('Other');
    const topId = await mkAgent(topName, null);
    const midId = await mkAgent(midName, topId);
    const staffId = await mkAgent(staffName, midId);
    const juniorId = await mkAgent(juniorName, staffId);
    const traineeId = await mkAgent(traineeName, juniorId);
    const otherId = await mkAgent(otherName, null);
    const parentId = await mkTask(topId, `Tugas induk uji ${stamp}`);

    const delegate = (ctxTaskId: string, ctxAgentId: string, ctxAgentName: string, args: Record<string, any>) =>
      runWithTenant(WOORK_CODE, () =>
        TOOLS.delegasi_tugas.run(
          { organizationId: WOORK_ORG, agentId: ctxAgentId, agentName: ctxAgentName, taskId: ctxTaskId },
          args,
        ),
      );

    // --- 4. delegasi_tugas hanya ke bawahan langsung ---
    const out4a = await delegate(parentId, topId, topName, { agentName: midName, title: `Subtask uji ${stamp}` });
    const sub4aId = String((out4a.data as any)?.subtaskId ?? '');
    createdTaskIds.push(sub4aId);
    const sub4a = await woork.agentTask.findUnique({
      where: { id: sub4aId },
      select: { parentTaskId: true, assignedByAgentId: true, status: true },
    });
    check(
      '4a. Top→Mid (bawahan langsung) DITERIMA',
      sub4a?.parentTaskId === parentId && sub4a?.assignedByAgentId === topId && sub4a?.status === 'QUEUED',
      JSON.stringify(sub4a),
    );
    let err4b = '';
    try {
      await delegate(parentId, topId, topName, { agentName: staffName, title: 'x' });
    } catch (e: any) {
      err4b = String(e?.message ?? e);
    }
    check('4b. Top→Staff (cucu, bukan bawahan langsung) DITOLAK', err4b.includes('bukan bawahan langsung'), err4b);
    let err4c = '';
    try {
      await delegate(parentId, topId, topName, { agentName: otherName, title: 'x' });
    } catch (e: any) {
      err4c = String(e?.message ?? e);
    }
    check('4c. Top→Other (root lain, tanpa atasan) DITOLAK', err4c.includes('bukan bawahan langsung'), err4c);
    const out4d = await delegate(parentId, midId, midName, { agentName: staffName, title: `Subtask Mid uji ${stamp}` });
    const sub4dId = String((out4d.data as any)?.subtaskId ?? '');
    createdTaskIds.push(sub4dId);
    check('4d. Mid→Staff (bawahan langsung) DITERIMA', Boolean(sub4dId), `subtaskId=${sub4dId}`);
    let err4e = '';
    try {
      await delegate(parentId, staffId, staffName, { agentName: topName, title: 'x' });
    } catch (e: any) {
      err4e = String(e?.message ?? e);
    }
    check('4e. Staff→Top (ke atas) DITOLAK', err4e.includes('bukan bawahan langsung'), err4e);
    let err4f = '';
    try {
      await delegate(parentId, topId, topName, { agentName: midName, title: 'x', depth: 3 });
    } catch (e: any) {
      err4f = String(e?.message ?? e);
    }
    check('4f. depth >= 3 tetap ditolak', err4f.includes('Batas kedalaman'), err4f);
    const out4g = await delegate(parentId, topId, topName, {
      agentName: midName,
      title: `Subtask depth2 uji ${stamp}`,
      depth: 2,
    });
    const sub4gId = String((out4g.data as any)?.subtaskId ?? '');
    createdTaskIds.push(sub4gId);
    check('4g. depth = 2 DITERIMA (batas baru 3)', Boolean(sub4gId), `subtaskId=${sub4gId}`);

    // --- 5. delegateToSubordinate (manual Command Center) ---
    const manualParentId = await mkTask(topId, `Tugas manual uji ${stamp}`);
    const sub5 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, manualParentId, { agentId: midId, title: `Subtask manual ${stamp}` }),
    );
    createdTaskIds.push(sub5.id);
    check(
      '5a. manual Top→Mid DITERIMA (QUEUED + parentTaskId + assignedByAgentId)',
      sub5.status === 'QUEUED' && sub5.parentTaskId === manualParentId && sub5.assignedByAgentId === topId,
      JSON.stringify({ status: sub5.status, parentTaskId: sub5.parentTaskId }),
    );
    const dlgMsg = await woork.agentMessage.count({
      where: { conversationId: `dlg-${manualParentId}`, taskId: sub5.id },
    });
    check('5b. pesan dlg- tercatat untuk delegasi manual', dlgMsg === 1, `count=${dlgMsg}`);
    let err5c = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        delegateToSubordinate(WOORK_ORG, manualParentId, { agentId: staffId, title: 'x' }),
      );
    } catch (e: any) {
      err5c = String(e?.message ?? e);
    }
    check('5c. manual Top→Staff (bukan bawahan) DITOLAK', err5c.includes('bukan bawahan langsung'), err5c);
    // Kedalaman (batas baru 3): manualParent(Top, depth 0) → sub1(Mid, depth 1) → sub2(Staff, depth 2) → sub3(Junior, depth 3) OK; sub3 → Trainee (depth 4) ditolak.
    const sub1 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, manualParentId, { agentId: midId, title: `Rantai 1 ${stamp}` }),
    );
    createdTaskIds.push(sub1.id);
    const sub2 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, sub1.id, { agentId: staffId, title: `Rantai 2 ${stamp}` }),
    );
    createdTaskIds.push(sub2.id);
    check(
      '5d. rantai manual depth 1→2 DITERIMA',
      sub1.parentTaskId === manualParentId && sub2.parentTaskId === sub1.id,
      `sub1.parent=${sub1.parentTaskId} sub2.parent=${sub2.parentTaskId}`,
    );
    const sub3 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, sub2.id, { agentId: juniorId, title: `Rantai 3 ${stamp}` }),
    );
    createdTaskIds.push(sub3.id);
    check(
      '5d2. rantai manual depth 2→3 DITERIMA (batas baru 3)',
      sub3.parentTaskId === sub2.id && sub3.assignedByAgentId === staffId,
      `sub3.parent=${sub3.parentTaskId} assignedBy=${sub3.assignedByAgentId}`,
    );
    let err5e = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        delegateToSubordinate(WOORK_ORG, sub3.id, { agentId: traineeId, title: 'x' }),
      );
    } catch (e: any) {
      err5e = String(e?.message ?? e);
    }
    check('5e. rantai manual depth 4 DITOLAK (maks 3)', err5e.includes('Batas kedalaman'), err5e);
    // Tugas final tidak bisa didelegasikan.
    const doneParentId = await mkTask(topId, `Tugas selesai uji ${stamp}`, 'COMPLETED');
    let err5f = '';
    try {
      await runWithTenant(WOORK_CODE, () =>
        delegateToSubordinate(WOORK_ORG, doneParentId, { agentId: midId, title: 'x' }),
      );
    } catch (e: any) {
      err5f = String(e?.message ?? e);
    }
    check('5f. delegasi dari tugas COMPLETED DITOLAK', err5f.includes('sudah final'), err5f);
    check(
      '5g. getTaskDepth: induk 0, sub1 1, sub2 2, sub3 3',
      (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, manualParentId))) === 0 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, sub1.id))) === 1 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, sub2.id))) === 2 &&
        (await runWithTenant(WOORK_CODE, () => getTaskDepth(WOORK_ORG, sub3.id))) === 3,
      '',
    );

    // --- 6. gerbang induk WAITING_SUBTASKS ---
    // Subtask gerbang dibuat RUNNING (bukan QUEUED): QUEUED akan diambil
    // worker scheduler yang ikut jalan di proses tsx ini (karena
    // delegateToSubordinate me-enqueue), sehingga statusnya bisa berubah
    // di tengah uji. RUNNING tidak pernah diambil worker.
    const gateParentId = await mkTask(topId, `Induk gerbang uji ${stamp}`);
    const gateSubId = await mkTask(midId, `Subtask gerbang uji ${stamp}`, 'RUNNING');
    await woork.agentTask.update({ where: { id: gateSubId }, data: { parentTaskId: gateParentId } });
    const pending = await runWithTenant(WOORK_CODE, () => hasPendingSubtasks(WOORK_ORG, gateParentId));
    check('6a. hasPendingSubtasks true saat subtask RUNNING', pending === true);
    const noop1 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, gateParentId));
    const stillWaiting = await woork.agentTask.findUnique({
      where: { id: gateParentId },
      select: { status: true },
    });
    check(
      '6b. maybeCompleteParent no-op bila induk bukan WAITING_SUBTASKS',
      noop1 === false && stillWaiting?.status === 'RUNNING',
      `ret=${noop1} status=${stillWaiting?.status}`,
    );
    await woork.agentTask.update({ where: { id: gateParentId }, data: { status: 'WAITING_SUBTASKS' } });
    const noop2 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, gateParentId));
    check('6c. maybeCompleteParent no-op saat subtask masih RUNNING', noop2 === false);
    await woork.agentTask.update({ where: { id: gateSubId }, data: { status: 'COMPLETED', completedAt: new Date() } });
    const done1 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, gateParentId));
    const gateParent1 = await woork.agentTask.findUnique({
      where: { id: gateParentId },
      select: { status: true, completedAt: true },
    });
    check(
      '6d. subtask COMPLETED → induk WAITING_SUBTASKS jadi COMPLETED',
      done1 === true && gateParent1?.status === 'COMPLETED' && gateParent1?.completedAt !== null,
      `ret=${done1} status=${gateParent1?.status}`,
    );
    // Fase 3 (menyempurnakan keputusan Fase 2): DELIVERED TIDAK LAGI
    // dihitung selesai — subtask yang sudah diantar tapi belum diterima
    // MENAHAN induk di WAITING_SUBTASKS sampai Terima (kembali COMPLETED)
    // lewat reviewTaskResult. Uji Fase 3 menutup rantai penerimaan ini.
    const gateParent2Id = await mkTask(topId, `Induk gerbang 2 uji ${stamp}`);
    const gateSub2Id = await mkTask(midId, `Subtask gerbang 2 uji ${stamp}`, 'DELIVERED');
    await woork.agentTask.update({
      where: { id: gateSub2Id },
      data: { parentTaskId: gateParent2Id, deliveredAt: new Date(), deliveredToAgentId: topId },
    });
    await woork.agentTask.update({ where: { id: gateParent2Id }, data: { status: 'WAITING_SUBTASKS' } });
    const done2 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, gateParent2Id));
    const gateParent2 = await woork.agentTask.findUnique({
      where: { id: gateParent2Id },
      select: { status: true },
    });
    check(
      '6e. subtask DELIVERED MENAHAN induk (Fase 3) → induk tetap WAITING_SUBTASKS',
      done2 === false && gateParent2?.status === 'WAITING_SUBTASKS',
      `ret=${done2} status=${gateParent2?.status}`,
    );
    // FAILED dihitung terminal (keputusan Fase 2 — induk tidak menggantung).
    const gateParent3Id = await mkTask(topId, `Induk gerbang 3 uji ${stamp}`);
    const gateSub3Id = await mkTask(midId, `Subtask gerbang 3 uji ${stamp}`, 'FAILED');
    await woork.agentTask.update({ where: { id: gateSub3Id }, data: { parentTaskId: gateParent3Id } });
    await woork.agentTask.update({ where: { id: gateParent3Id }, data: { status: 'WAITING_SUBTASKS' } });
    const done3 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, gateParent3Id));
    const gateParent3 = await woork.agentTask.findUnique({
      where: { id: gateParent3Id },
      select: { status: true },
    });
    check(
      '6f. subtask FAILED dihitung terminal → induk COMPLETED',
      done3 === true && gateParent3?.status === 'COMPLETED',
      `ret=${done3} status=${gateParent3?.status}`,
    );
    check(
      '6g. SUBTASK_DONE_STATUSES memuat COMPLETED/FAILED/CANCELLED (Fase 3: DELIVERED tidak lagi dihitung selesai)',
      (SUBTASK_DONE_STATUSES as readonly string[]).includes('COMPLETED') &&
        !(SUBTASK_DONE_STATUSES as readonly string[]).includes('DELIVERED') &&
        (SUBTASK_DONE_STATUSES as readonly string[]).includes('FAILED') &&
        (SUBTASK_DONE_STATUSES as readonly string[]).includes('CANCELLED'),
      SUBTASK_DONE_STATUSES.join(','),
    );

    // --- 7. rantai terbaca (query yang dipakai GET /api/agent-tasks + /api/kantor/tasks) ---
    const chain = await woork.agentTask.findUnique({
      where: { id: manualParentId },
      select: {
        id: true,
        subtasks: { select: { id: true, title: true, status: true, agent: { select: { name: true } } } },
      },
    });
    check(
      '7a. parent.subtasks terbaca (2 subtask manual)',
      (chain?.subtasks ?? []).length === 2,
      `count=${chain?.subtasks.length}`,
    );
    const child = await woork.agentTask.findUnique({
      where: { id: sub2.id },
      select: { parent: { select: { id: true, title: true } } },
    });
    check(
      '7b. subtask.parent terbaca (rantai naik)',
      child?.parent?.id === sub1.id,
      `parent=${child?.parent?.id}`,
    );
  } finally {
    // --- bersih-bersih ---
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    for (const id of createdTaskIds) {
      await woork.agentTask.deleteMany({ where: { id } }).catch(() => undefined);
    }
    // Tugas gerbang dibuat di dalam try tapi tidak semuanya masuk createdTaskIds
    // (dibuat lewat mkTask — semuanya masuk; pengaman tambahan by title):
    await woork.agentTask.deleteMany({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    }).catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiF2' } },
    });
    const leftoverTasks = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverTasks} tugas (harap 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-fase2] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase2] GAGAL:', e?.message ?? e);
  process.exit(1);
});
