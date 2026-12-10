// Verifikasi Fase 1 alur delegasi tugas berjenjang — service-level
// (tanpa HTTP: route handler butuh sesi login; logika yang diuji SAMA
// dengan yang dipakai scheduler/tool: TOOLS.delegasi_tugas,
// TASK_STATUSES/TASK_STATUS_LABEL, KANTOR_KANBAN_MAP).
//
// Kasus:
//  1. Registry status mengenal DELIVERED + WAITING_SUBTASKS (+ label +
//     pemetaan Kanban) — inilah yang membuat setTask/addEvent "mengenal"
//     status baru: keduanya meneruskan string apa pun ke DB, dan daftar
//     kanonik inilah yang dipakai semua pembaca status. setTask/addEvent
//     sendiri privat di scheduler.ts (tidak diekspor); perilakunya
//     diuji lewat operasi Prisma yang identik (update status + create
//     TaskEvent) pada kasus 5.
//  2. delegasi_tugas tanpa parentTaskId eksplisit → subtask.parentTaskId
//     = ctx.taskId (tugas yang sedang dijalankan pendelegasi) +
//     assignedByAgentId = ctx.agentId; relasi parent.subtasks terbaca.
//  3. args.parentTaskId eksplisit yang valid → dipakai.
//  4. args.parentTaskId tidak ada / beda org → delegasi DITOLAK.
//  5. Status DELIVERED (dengan deliveredAt + deliveredToAgentId) dan
//     WAITING_SUBTASKS bisa ditulis + dibaca kembali (setTask passthrough);
//     TaskEvent 'delivered' bisa ditulis (addEvent passthrough).
//  6. Department.headAgentId tersimpan + terbaca.
//  7. Hapus tugas induk → subtask.parentTaskId jadi NULL (FK ON DELETE
//     SET NULL), subtask TIDAK ikut terhapus.
//  8. depth >= 2 tetap ditolak (perilaku lama tidak berubah).
//
// Semua data uji dihapus di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-fase1.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { TOOLS } from '../lib/agents/tools';
import { TASK_STATUSES, TASK_STATUS_LABEL } from '../lib/agents/types';
import { KANTOR_KANBAN_MAP } from '../lib/kantor/types';

const WOORK_CODE = 'woork_t_7862d085';
const OMEGA_CODE = 'woork_t_af9d7975';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiDlg${tag}-${stamp}`;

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
  const createdTaskIds: string[] = [];
  const createdDeptIds: string[] = [];
  let omegaTaskId = '';

  const mkAgent = async (name: string) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role: 'Penguji delegasi (data uji Fase 1, dihapus otomatis)',
        description: '',
        skills: '[]',
        tools: '[]',
        systemInstructions: '',
        isEnabled: true,
      },
      select: { id: true },
    });
    createdAgentIds.push(a.id);
    return a.id;
  };
  const mkTask = async (agentId: string, title: string) => {
    const t = await woork.agentTask.create({
      data: { organizationId: WOORK_ORG, title, agentId, status: 'RUNNING' },
      select: { id: true },
    });
    createdTaskIds.push(t.id);
    return t.id;
  };

  try {
    // 1. Registry status.
    check(
      '1a. TASK_STATUSES mengenal DELIVERED + WAITING_SUBTASKS',
      (TASK_STATUSES as readonly string[]).includes('DELIVERED') &&
        (TASK_STATUSES as readonly string[]).includes('WAITING_SUBTASKS'),
      TASK_STATUSES.join(','),
    );
    check(
      '1b. TASK_STATUS_LABEL punya label keduanya',
      Boolean(TASK_STATUS_LABEL.DELIVERED) && Boolean(TASK_STATUS_LABEL.WAITING_SUBTASKS),
      `${TASK_STATUS_LABEL.DELIVERED} / ${TASK_STATUS_LABEL.WAITING_SUBTASKS}`,
    );
    check(
      '1c. KANTOR_KANBAN_MAP memetakan keduanya (tanpa fallback todo)',
      KANTOR_KANBAN_MAP.DELIVERED === 'review' && KANTOR_KANBAN_MAP.WAITING_SUBTASKS === 'running',
      `DELIVERED=${KANTOR_KANBAN_MAP.DELIVERED} WAITING_SUBTASKS=${KANTOR_KANBAN_MAP.WAITING_SUBTASKS}`,
    );

    // --- setup: 2 agent uji + 1 tugas induk OMEGA (untuk uji lintas org) ---
    const delegatorId = await mkAgent(mkName('Pemberi'));
    const targetId = await mkAgent(mkName('Penerima'));
    const delegatorName = mkName('Pemberi');
    const targetName = mkName('Penerima');
    const parentId = await mkTask(delegatorId, `Tugas induk uji ${stamp}`);
    const omegaTask = await omega.agentTask.create({
      data: { organizationId: OMEGA_ORG, title: `Tugas OMEGA uji ${stamp}`, status: 'RUNNING' },
      select: { id: true },
    });
    omegaTaskId = omegaTask.id;

    const delegate = (ctxTaskId: string, args: Record<string, any>) =>
      runWithTenant(WOORK_CODE, () =>
        TOOLS.delegasi_tugas.run(
          { organizationId: WOORK_ORG, agentId: delegatorId, agentName: delegatorName, taskId: ctxTaskId },
          args,
        ),
      );

    // 2. Tanpa parentTaskId eksplisit → induk = ctx.taskId.
    const out2 = await delegate(parentId, { agentName: targetName, title: `Subtask uji ${stamp}` });
    const subId = String((out2.data as any)?.subtaskId ?? '');
    createdTaskIds.push(subId);
    const sub2 = await woork.agentTask.findUnique({
      where: { id: subId },
      select: { parentTaskId: true, assignedByAgentId: true, status: true },
    });
    check(
      '2a. subtask.parentTaskId = ctx.taskId (induk)',
      sub2?.parentTaskId === parentId,
      `parentTaskId=${sub2?.parentTaskId}`,
    );
    check(
      '2b. subtask.assignedByAgentId = agent pemberi',
      sub2?.assignedByAgentId === delegatorId,
      `assignedByAgentId=${sub2?.assignedByAgentId}`,
    );
    check('2c. subtask baru QUEUED', sub2?.status === 'QUEUED', `status=${sub2?.status}`);
    const parentWithSubs = await woork.agentTask.findUnique({
      where: { id: parentId },
      select: { subtasks: { select: { id: true } } },
    });
    check(
      '2d. relasi parent.subtasks terbaca',
      (parentWithSubs?.subtasks ?? []).some((s) => s.id === subId),
      `subtasks=${JSON.stringify(parentWithSubs?.subtasks)}`,
    );
    // Pesan dlg- tetap tercatat (perilaku lama).
    const dlgMsg = await woork.agentMessage.count({
      where: { conversationId: `dlg-${parentId}`, taskId: subId },
    });
    check('2e. AgentMessage dlg- tetap tercatat', dlgMsg === 1, `count=${dlgMsg}`);

    // 3. parentTaskId eksplisit yang valid → dipakai.
    const out3 = await delegate(parentId, {
      agentName: targetName,
      title: `Subtask eksplisit ${stamp}`,
      parentTaskId: parentId,
    });
    const sub3Id = String((out3.data as any)?.subtaskId ?? '');
    createdTaskIds.push(sub3Id);
    const sub3 = await woork.agentTask.findUnique({ where: { id: sub3Id }, select: { parentTaskId: true } });
    check(
      '3. args.parentTaskId valid dipakai',
      sub3?.parentTaskId === parentId && (out3.data as any)?.parentTaskId === parentId,
      `parentTaskId=${sub3?.parentTaskId}`,
    );

    // 4. parentTaskId tidak ada / beda org → ditolak.
    let err4a = '';
    try {
      await delegate(parentId, { agentName: targetName, title: 'x', parentTaskId: 'tidak-ada' });
    } catch (e: any) {
      err4a = String(e?.message ?? e);
    }
    check('4a. parentTaskId tidak ada ditolak', err4a.includes('tidak ditemukan'), err4a);
    let err4b = '';
    try {
      await delegate(parentId, { agentName: targetName, title: 'x', parentTaskId: omegaTaskId });
    } catch (e: any) {
      err4b = String(e?.message ?? e);
    }
    check('4b. parentTaskId beda org ditolak', err4b.includes('tidak ditemukan'), err4b);

    // 5. Status baru lewat jalur tulis setTask/addEvent (operasi Prisma
    //    yang identik: agentTask.update + taskEvent.create).
    const now = new Date();
    const delivered = await woork.agentTask.update({
      where: { id: subId },
      data: { status: 'DELIVERED', deliveredAt: now, deliveredToAgentId: delegatorId, completedAt: now },
      select: { status: true, deliveredAt: true, deliveredToAgentId: true },
    });
    check(
      '5a. status DELIVERED + deliveredAt + deliveredToAgentId tersimpan',
      delivered.status === 'DELIVERED' &&
        delivered.deliveredToAgentId === delegatorId &&
        delivered.deliveredAt !== null,
      JSON.stringify(delivered),
    );
    const ev = await woork.taskEvent.create({
      data: {
        organizationId: WOORK_ORG,
        taskId: subId,
        eventType: 'delivered',
        message: 'Hasil diantar ke atasan.',
        payload: '{}',
      },
      select: { id: true, eventType: true },
    });
    check('5b. TaskEvent delivered tercatat (addEvent passthrough)', ev.eventType === 'delivered');
    const waiting = await woork.agentTask.update({
      where: { id: parentId },
      data: { status: 'WAITING_SUBTASKS' },
      select: { status: true },
    });
    check('5c. status WAITING_SUBTASKS tersimpan di induk', waiting.status === 'WAITING_SUBTASKS');
    const back = await woork.agentTask.findFirst({
      where: { organizationId: WOORK_ORG, status: { in: ['DELIVERED', 'WAITING_SUBTASKS'] } },
      select: { id: true, status: true },
    });
    check('5d. query status baru terbaca kembali', back !== null, back ? `${back.id}:${back.status}` : 'null');

    // 6. Department.headAgentId.
    const dept = await woork.department.create({
      data: { organizationId: WOORK_ORG, name: `DIV-UJI-DLG-${stamp}`, headAgentId: targetId },
      select: { id: true },
    });
    createdDeptIds.push(dept.id);
    const deptRow = await woork.department.findUnique({
      where: { id: dept.id },
      select: { headAgentId: true },
    });
    check('6. headAgentId tersimpan + terbaca', deptRow?.headAgentId === targetId, `headAgentId=${deptRow?.headAgentId}`);

    // 7. Hapus induk → subtask jadi mandiri (SET NULL), tidak terhapus.
    //    (pakai subtask kasus 3 agar kasus 2 tetap utuh untuk bersih-bersih)
    await woork.agentTask.delete({ where: { id: parentId } });
    createdTaskIds.splice(createdTaskIds.indexOf(parentId), 1);
    const orphan = await woork.agentTask.findUnique({
      where: { id: sub3Id },
      select: { parentTaskId: true },
    });
    check('7a. hapus induk → subtask.parentTaskId NULL', orphan?.parentTaskId === null, `parentTaskId=${orphan?.parentTaskId}`);
    const orphanAlive = await woork.agentTask.count({ where: { id: sub3Id } });
    check('7b. subtask TIDAK ikut terhapus', orphanAlive === 1, `count=${orphanAlive}`);

    // 8. depth >= 2 tetap ditolak.
    let err8 = '';
    try {
      await delegate(subId, { agentName: targetName, title: 'x', depth: 2 });
    } catch (e: any) {
      err8 = String(e?.message ?? e);
    }
    check('8. depth >= 2 tetap ditolak', err8.includes('Batas kedalaman'), err8);
  } finally {
    // --- bersih-bersih: kembalikan staging seperti semula ---
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    for (const id of createdTaskIds) {
      await woork.agentTask.deleteMany({ where: { id } }).catch(() => undefined);
    }
    if (omegaTaskId) {
      await omega.agentTask.deleteMany({ where: { id: omegaTaskId } }).catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiDlg' } },
    });
    const leftoverTasks = await woork.agentTask.count({
      where: { organizationId: WOORK_ORG, title: { contains: stamp } },
    });
    const leftoverDept = await woork.department.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'DIV-UJI-DLG-' } },
    });
    console.log(`INFO  sisa data uji WOORK: ${leftoverAgents} agent, ${leftoverTasks} tugas, ${leftoverDept} divisi (harap 0, 0, 0)`);
    await woork.$disconnect().catch(() => undefined);
    await omega.$disconnect().catch(() => undefined);
  }

  console.log(`[verify-task-delegation-fase1] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-fase1] GAGAL:', e?.message ?? e);
  process.exit(1);
});
