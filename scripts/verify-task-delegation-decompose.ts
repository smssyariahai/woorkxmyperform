// Verifikasi pemecahan otomatis tugas (perbaikan bug 2026-12-10).
//
// BUG: delegasi hanya terjadi bila planWithAI kebetulan memilih tool
// delegasi_tugas — untuk perintah dokumen (toolKey null) scheduler jatuh
// ke jalur susun-dokumen langsung dan Aria menyelesaikan sendiri, walau
// hierarki sudah diatur (tugas cmxh7gnez000h523jqc53771b, 13:58 WIB).
//
// PERBAIKAN: executeTask memecah tugas OTOMATIS (tryDecomposeTask) sebelum
// mengerjakan apa pun bila agent punya bawahan langsung; induk yang
// memecah langsung WAITING_SUBTASKS dan difinalisasi (susun laporan akhir
// dari hasil subtask) lewat maybeCompleteParent + cabang finalize.
// Bonus: subtask kini mewarisi useAi dari induk (tanpanya worker
// mengeksekusi subtask dengan useAi=false + toolKey null -> FAILED
// permanen; bug lama yang belum pernah teruji karena skrip sebelumnya
// memakai blocker + set status manual).
//
// Bagian:
//  A. tryDecomposeTask deterministik (fake decomposer) — delegasi,
//     idempotensi, batas kedalaman, agent tanpa bawahan, tidak bisa
//     dipecah, assignee bukan bawahan, warisan useAi.
//  B. Gerbang finalize di maybeCompleteParent (deterministik).
//  C. E2E AI nyata: perintah dokumen ke Top -> pecah otomatis -> subtask
//     dieksekusi worker -> DELIVERED -> Terima -> induk finalisasi ->
//     root COMPLETED dengan laporan akhir. (Dilewati bila 9Router nonaktif.)
//
// Semua data uji dibersihkan di finally; staging kembali seperti semula.
//
// Dijalankan:
//   npx tsx --env-file=.env scripts/verify-task-delegation-decompose.ts
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import {
  delegateToSubordinate,
  reviewTaskResult,
  tryDecomposeTask,
  maybeCompleteParent,
  enqueueTask,
  cancelTask,
} from '../lib/agents/scheduler';
import { getNineRouterConfig } from '../lib/bot/ninerouter';
import type { AgentAiProfile, DecomposeResult, DirectReportInfo } from '../lib/agents/ai';
import * as fs from 'fs';
import * as path from 'path';

const WOORK_CODE = 'woork_t_7862d085';
const USER_ID = 'uji-decompose';

const stamp = Date.now().toString(36);
const mkName = (tag: string) => `UjiDec${tag}-${stamp}`;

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
function skip(name: string, detail = '') {
  skipped += 1;
  console.log(`SKIP  ${name}${detail ? ` — ${detail}` : ''}`);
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
  const createdReportFiles: string[] = [];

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
  ) => {
    const a = await woork.agent.create({
      data: {
        organizationId: WOORK_ORG,
        name,
        role,
        description: '',
        skills: '[]',
        tools: JSON.stringify(['daftar_tugas']),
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
  const agentRow = (id: string) => woork.agent.findUnique({ where: { id } });
  const mkTask = async (
    agentId: string,
    title: string,
    status = 'RUNNING',
    extra: Record<string, any> = {},
  ) => {
    const t = await woork.agentTask.create({
      data: {
        organizationId: WOORK_ORG,
        title,
        agentId,
        status,
        inputPayload: JSON.stringify({ useAi: true, reportFormat: 'pdf' }),
        ...extra,
      },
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
        inputPayload: true, resultPayload: true, completedAt: true, deliveredAt: true,
      },
    });
  const readPayload = async (id: string) => {
    const t = await readTask(id);
    try {
      return JSON.parse(t?.inputPayload || '{}');
    } catch {
      return {};
    }
  };
  const readResultPayload = async (id: string) => {
    const t = await readTask(id);
    try {
      return JSON.parse(t?.resultPayload || '{}');
    } catch {
      return {};
    }
  };

  // Fake decomposer deterministik: pecah berdasar nama agent pelaksana.
  const fakeCalledFor: string[] = [];
  const fakeDecomposer = async (
    _command: string,
    agent: AgentAiProfile,
    _reports: DirectReportInfo[],
  ): Promise<DecomposeResult | null> => {
    fakeCalledFor.push(agent.name);
    const byName = (n: string) => n;
    if (agent.name === mkName('Top')) {
      return {
        subtasks: [
          { title: `Bagian OM uji ${stamp}`, description: 'Susun bagian operasional.', assigneeName: byName(mkName('Mid')) },
          { title: `Bagian keuangan uji ${stamp}`, description: 'Susun bagian keuangan.', assigneeName: byName(mkName('HeadKeu')) },
        ],
        reasoning: 'Dua bagian untuk dua bawahan langsung.',
      };
    }
    if (agent.name === mkName('Mid')) {
      return {
        subtasks: [{ title: `Bagian kepala divisi uji ${stamp}`, description: 'Susun bagian divisi.', assigneeName: byName(mkName('Head')) }],
        reasoning: 'Satu bagian untuk kepala divisi.',
      };
    }
    if (agent.name === mkName('Head')) {
      return {
        subtasks: [{ title: `Bagian staff uji ${stamp}`, description: 'Susun bagian staff.', assigneeName: byName(mkName('Staff')) }],
        reasoning: 'Satu bagian untuk staff.',
      };
    }
    if (agent.name === mkName('Staff')) {
      return {
        subtasks: [{ title: `Bagian junior uji ${stamp}`, description: 'Susun bagian junior.', assigneeName: byName(mkName('Junior')) }],
        reasoning: 'Satu bagian untuk junior.',
      };
    }
    return { subtasks: [], reasoning: 'Tidak ada bagian untuk agent ini.' };
  };
  const fakeEmpty = async (): Promise<DecomposeResult | null> => ({
    subtasks: [],
    reasoning: 'Perintah terlalu sederhana untuk dipecah.',
  });
  const fakeInvalidAssignee = async (): Promise<DecomposeResult | null> => ({
    subtasks: [{ title: `Bagian salah alamat uji ${stamp}`, description: 'x', assigneeName: mkName('Staff') }],
    reasoning: 'Assignee bukan bawahan langsung Top.',
  });

  try {
    const deptItId = await mkDept(`Divisi IT Uji Dec ${stamp}`);
    const deptKeuId = await mkDept(`Divisi Keuangan Uji Dec ${stamp}`);
    const topName = mkName('Top');
    const midName = mkName('Mid');
    const headName = mkName('Head');
    const staffName = mkName('Staff');
    const juniorName = mkName('Junior');
    const headKeuName = mkName('HeadKeu');
    const loneName = mkName('Lone');
    const topId = await mkAgent(topName, 'Agent Manager', null, null);
    const midId = await mkAgent(midName, 'Operational Manager', topId, deptKeuId);
    const headId = await mkAgent(headName, 'Kepala Divisi IT', midId, deptItId);
    const staffId = await mkAgent(staffName, 'Staf teknis virtual', headId, deptItId);
    const juniorId = await mkAgent(juniorName, 'Staf junior virtual', staffId, deptItId);
    const headKeuId = await mkAgent(headKeuName, 'Kepala Divisi Keuangan', topId, deptKeuId);
    // Kepala Divisi IT sebagai bawahan LANGSUNG Top (cermin hierarki
    // asli WOORK.ID: Citra -> Aria) — supaya E2E Bagian C dengan perintah
    // divisi IT punya assignee yang masuk akal. Tanpa ini AI menjawab
    // subtasks: [] karena tak ada bawahan divisi IT (terbukti 2026-12-10).
    const headItName = mkName('HeadIT');
    const headItId = await mkAgent(headItName, 'Kepala Divisi IT', topId, deptItId);
    const loneId = await mkAgent(loneName, 'Staf mandiri virtual', null, null);
    void juniorId;

    // Blocker RUNNING per agent yang akan menerima subtask QUEUED
    // (pola Fase 6): worker antrean tidak boleh mengklaim subtask itu
    // selama Bagian A/B — eksekusi dikemudi skrip, bukan worker.
    const blockerMidId = await mkTask(midId, `Blokir antrean uji ${stamp} (Mid)`, 'RUNNING');
    const blockerHeadId = await mkTask(headId, `Blokir antrean uji ${stamp} (Head)`, 'RUNNING');
    const blockerStaffId = await mkTask(staffId, `Blokir antrean uji ${stamp} (Staff)`, 'RUNNING');
    const blockerHeadKeuId = await mkTask(headKeuId, `Blokir antrean uji ${stamp} (HeadKeu)`, 'RUNNING');
    const blockerHeadItId = await mkTask(headItId, `Blokir antrean uji ${stamp} (HeadIT)`, 'RUNNING');
    const blockerTopId = await mkTask(topId, `Blokir antrean uji ${stamp} (Top)`, 'RUNNING');
    void blockerMidId;
    void blockerHeadId;
    void blockerStaffId;
    void blockerHeadKeuId;
    void blockerHeadItId;
    void blockerTopId;

    const topRow: any = await agentRow(topId);
    const midRow: any = await agentRow(midId);
    const headRow: any = await agentRow(headId);
    const staffRow: any = await agentRow(staffId);
    const loneRow: any = await agentRow(loneId);

    // ============ BAGIAN A: tryDecomposeTask deterministik ============
    const taskTopId = await mkTask(topId, `Perintah puncak uji ${stamp}`, 'RUNNING');
    const decA1 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskTopId, topRow, 'buatkan daftar tugas mingguan divisi IT', {
        decomposer: fakeDecomposer as any,
      }),
    );
    for (const id of decA1.created) createdTaskIds.push(id);
    check(
      'A1. Top dipecah otomatis -> 2 subtask (Mid + HeadKeu), reason delegated',
      decA1.created.length === 2 && decA1.reason === 'delegated',
      `created=${decA1.created.length} reason=${decA1.reason}`,
    );
    const subA1 = await Promise.all(decA1.created.map((id) => readTask(id)));
    check(
      'A2. subtask berkait ke induk + assignedBy=Top + QUEUED',
      subA1.every((s) => s?.parentTaskId === taskTopId && s?.assignedByAgentId === topId && s?.status === 'QUEUED'),
      JSON.stringify(subA1.map((s) => ({ parent: s?.parentTaskId, by: s?.assignedByAgentId, status: s?.status }))),
    );
    const subPayloads = await Promise.all(decA1.created.map((id) => readPayload(id)));
    check(
      'A3. subtask MEWARISI useAi=true + reportFormat pdf dari induk (bug lama: dulu useAi hilang -> FAILED)',
      subPayloads.every((p) => p.useAi === true && p.reportFormat === 'pdf' && typeof p.command === 'string'),
      JSON.stringify(subPayloads.map((p) => ({ useAi: p.useAi, fmt: p.reportFormat }))),
    );
    const evDecomposed = await woork.taskEvent.count({ where: { taskId: taskTopId, eventType: 'decomposed' } });
    check('A4. TaskEvent decomposed tercatat untuk induk', evDecomposed === 1, `count=${evDecomposed}`);
    const markerA1 = (await readPayload(taskTopId)).decomposition;
    check(
      'A5. penanda decomposition mode auto + 2 subtaskIds tersimpan di inputPayload',
      markerA1?.mode === 'auto' && Array.isArray(markerA1?.subtaskIds) && markerA1.subtaskIds.length === 2,
      JSON.stringify(markerA1),
    );
    const decA2 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskTopId, topRow, 'buatkan daftar tugas mingguan divisi IT', {
        decomposer: fakeDecomposer as any,
      }),
    );
    check(
      'A6. panggilan kedua pada tugas yang sama -> already-decomposed, 0 subtask baru (idempotent)',
      decA2.created.length === 0 && decA2.reason === 'already-decomposed',
      `created=${decA2.created.length} reason=${decA2.reason}`,
    );

    const taskMidId = await mkTask(midId, `Perintah OM uji ${stamp}`, 'RUNNING');
    const decA3 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskMidId, midRow, 'susun bagian operasional', {
        decomposer: fakeDecomposer as any,
      }),
    );
    for (const id of decA3.created) createdTaskIds.push(id);
    check(
      'A7. Mid dipecah otomatis -> 1 subtask ke Head (kaskade level 2)',
      decA3.created.length === 1 && decA3.reason === 'delegated',
      `created=${decA3.created.length} reason=${decA3.reason}`,
    );
    const taskHeadId = await mkTask(headId, `Perintah kepala divisi uji ${stamp}`, 'RUNNING');
    const decA4 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskHeadId, headRow, 'susun bagian divisi', {
        decomposer: fakeDecomposer as any,
      }),
    );
    for (const id of decA4.created) createdTaskIds.push(id);
    check(
      'A8. Head dipecah otomatis -> 1 subtask ke Staff (kaskade level 3)',
      decA4.created.length === 1 && decA4.reason === 'delegated',
      `created=${decA4.created.length} reason=${decA4.reason}`,
    );

    // Rantai kedalaman 3 untuk uji batas: root2 Top -> Mid -> Head -> Staff.
    const root2Id = await mkTask(topId, `Perintah rantai dalam uji ${stamp}`, 'RUNNING');
    const chainL1 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, root2Id, { agentId: midId, title: `Rantai L1 uji ${stamp}` }),
    );
    createdTaskIds.push(chainL1.id);
    await woork.agentTask.update({ where: { id: chainL1.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const chainL2 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, chainL1.id, { agentId: headId, title: `Rantai L2 uji ${stamp}` }),
    );
    createdTaskIds.push(chainL2.id);
    await woork.agentTask.update({ where: { id: chainL2.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const chainL3 = await runWithTenant(WOORK_CODE, () =>
      delegateToSubordinate(WOORK_ORG, chainL2.id, { agentId: staffId, title: `Rantai L3 uji ${stamp}` }),
    );
    createdTaskIds.push(chainL3.id);
    await woork.agentTask.update({ where: { id: chainL3.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    const callsBefore = fakeCalledFor.length;
    const decA5 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, chainL3.id, staffRow, 'susun bagian junior', {
        decomposer: fakeDecomposer as any,
      }),
    );
    check(
      'A9. tugas di kedalaman 3 -> depth-limit, 0 subtask, AI TIDAK dipanggil',
      decA5.created.length === 0 && decA5.reason === 'depth-limit' && fakeCalledFor.length === callsBefore,
      `created=${decA5.created.length} reason=${decA5.reason} fakeCalls=${fakeCalledFor.length - callsBefore}`,
    );

    const taskLoneId = await mkTask(loneId, `Perintah mandiri uji ${stamp}`, 'RUNNING');
    const callsBeforeLone = fakeCalledFor.length;
    const decA6 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskLoneId, loneRow, 'kerjakan sendiri', {
        decomposer: fakeDecomposer as any,
      }),
    );
    check(
      'A10. agent tanpa bawahan -> no-reports, 0 subtask, AI TIDAK dipanggil, tanpa penanda',
      decA6.created.length === 0 &&
        decA6.reason === 'no-reports' &&
        fakeCalledFor.length === callsBeforeLone &&
        (await readPayload(taskLoneId)).decomposition === undefined,
      `created=${decA6.created.length} reason=${decA6.reason}`,
    );

    const taskMid2Id = await mkTask(midId, `Perintah sederhana uji ${stamp}`, 'RUNNING');
    const decA7 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskMid2Id, midRow, 'siapa namamu?', {
        decomposer: fakeEmpty as any,
      }),
    );
    check(
      "A11. AI menilai tidak bisa dipecah -> not-decomposable, 0 subtask, penanda mode 'none'",
      decA7.created.length === 0 &&
        decA7.reason === 'not-decomposable' &&
        (await readPayload(taskMid2Id)).decomposition?.mode === 'none',
      `created=${decA7.created.length} reason=${decA7.reason}`,
    );
    const decA7b = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskMid2Id, midRow, 'siapa namamu?', {
        decomposer: fakeDecomposer as any,
      }),
    );
    check(
      "A12. panggilan kedua setelah 'none' -> already-decomposed (AI tidak dipanggil ulang)",
      decA7b.created.length === 0 && decA7b.reason === 'already-decomposed',
      `created=${decA7b.created.length} reason=${decA7b.reason}`,
    );

    const taskHasChildId = await mkTask(topId, `Perintah beranak uji ${stamp}`, 'RUNNING');
    const manualChild = await woork.agentTask.create({
      data: {
        organizationId: WOORK_ORG,
        title: `Anak manual uji ${stamp}`,
        agentId: midId,
        status: 'QUEUED',
        parentTaskId: taskHasChildId,
        assignedByAgentId: topId,
      },
      select: { id: true },
    });
    createdTaskIds.push(manualChild.id);
    const decA8 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskHasChildId, topRow, 'perintah beranak', {
        decomposer: fakeDecomposer as any,
      }),
    );
    check(
      'A13. tugas yang sudah punya anak -> has-subtasks, 0 subtask baru (aman untuk retry revisi)',
      decA8.created.length === 0 && decA8.reason === 'has-subtasks',
      `created=${decA8.created.length} reason=${decA8.reason}`,
    );

    const taskBadAssigneeId = await mkTask(topId, `Perintah salah alamat uji ${stamp}`, 'RUNNING');
    const decA9 = await runWithTenant(WOORK_CODE, () =>
      tryDecomposeTask(WOORK_ORG, taskBadAssigneeId, topRow, 'perintah salah alamat', {
        decomposer: fakeInvalidAssignee as any,
      }),
    );
    check(
      'A14. assignee bukan bawahan langsung -> dilewati, 0 subtask, reason all-failed',
      decA9.created.length === 0 && decA9.reason === 'all-failed',
      `created=${decA9.created.length} reason=${decA9.reason}`,
    );

    // Bersihkan tugas Bagian A/B (subtask QUEUED + blocker) supaya
    // worker tidak mengklaimnya saat Bagian C berjalan (worker hanya
    // mengambil QUEUED pertama; bila agennya sibuk ia berhenti).
    const sectionABTaskIds = [...createdTaskIds];
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, taskId: { in: sectionABTaskIds } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, taskId: { in: sectionABTaskIds } } }).catch(() => undefined);
    await woork.agentTask.deleteMany({ where: { id: { in: sectionABTaskIds } } }).catch(() => undefined);
    createdTaskIds.length = 0;

    // ============ BAGIAN B: gerbang finalize di maybeCompleteParent ============
    const parentB1Id = await mkTask(topId, `Induk finalisasi uji ${stamp}`, 'WAITING_SUBTASKS', {
      inputPayload: JSON.stringify({
        useAi: true,
        reportFormat: 'pdf',
        decomposition: { at: new Date().toISOString(), mode: 'auto', subtaskIds: ['sementara'] },
      }),
    });
    const childB1Id = await mkTask(midId, `Subtask finalisasi uji ${stamp}`, 'COMPLETED', {
      parentTaskId: parentB1Id,
      assignedByAgentId: topId,
    });
    // Perbaiki penanda: subtaskIds harus id anak yang sebenarnya.
    await woork.agentTask.update({
      where: { id: parentB1Id },
      data: {
        inputPayload: JSON.stringify({
          useAi: true,
          reportFormat: 'pdf',
          decomposition: { at: new Date().toISOString(), mode: 'auto', subtaskIds: [childB1Id] },
        }),
      },
    });
    void childB1Id;
    const finB1 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, parentB1Id));
    const parentB1After = await readTask(parentB1Id);
    const payloadB1 = await readPayload(parentB1Id);
    check(
      'B1. induk auto-decomposed yang subtask-nya diterima -> diantrekan ulang finalize (QUEUED + flag finalize), BUKAN COMPLETED',
      finB1 === true && parentB1After?.status === 'QUEUED' && payloadB1.finalize === true,
      `status=${parentB1After?.status} finalize=${payloadB1.finalize}`,
    );
    // Batalkan supaya worker tidak mengeksekusi cabang finalize di sini
    // (finalize E2E dibuktikan Bagian C dengan AI nyata).
    await runWithTenant(WOORK_CODE, () => cancelTask(WOORK_ORG, parentB1Id, USER_ID));
    const parentB1Cancelled = await readTask(parentB1Id);
    check('B2. induk finalize dibatalkan bersih (CANCELLED) setelah uji gerbang', parentB1Cancelled?.status === 'CANCELLED', `status=${parentB1Cancelled?.status}`);

    const parentB2Id = await mkTask(topId, `Induk manual uji ${stamp}`, 'WAITING_SUBTASKS', {
      inputPayload: JSON.stringify({ useAi: true, reportFormat: 'pdf' }),
    });
    const childB2Id = await mkTask(midId, `Subtask manual uji ${stamp}`, 'COMPLETED', {
      parentTaskId: parentB2Id,
      assignedByAgentId: topId,
    });
    void childB2Id;
    const finB2 = await runWithTenant(WOORK_CODE, () => maybeCompleteParent(WOORK_ORG, parentB2Id));
    const parentB2After = await readTask(parentB2Id);
    check(
      'B3. induk TANPA penanda decomposition -> langsung COMPLETED (perilaku lama dipertahankan)',
      finB2 === true && parentB2After?.status === 'COMPLETED',
      `status=${parentB2After?.status}`,
    );

    // Bersihkan tugas Bagian B sebelum Bagian C (alasan sama: antrean).
    const sectionBTaskIds = [...createdTaskIds];
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, taskId: { in: sectionBTaskIds } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, taskId: { in: sectionBTaskIds } } }).catch(() => undefined);
    await woork.agentTask.deleteMany({ where: { id: { in: sectionBTaskIds } } }).catch(() => undefined);
    createdTaskIds.length = 0;

    // ============ BAGIAN C: E2E AI nyata ============
    let aiEnabled = false;
    try {
      const cfg = await getNineRouterConfig();
      aiEnabled = Boolean(cfg.enabled && cfg.baseUrl);
    } catch {
      aiEnabled = false;
    }
    if (!aiEnabled) {
      skip('C. E2E AI nyata dilewati — 9Router nonaktif/tidak terjangkau', 'bagian deterministik di atas tetap membuktikan mekanisme');
    } else {
      const e2eRoot = await woork.agentTask.create({
        data: {
          organizationId: WOORK_ORG,
          title: `Perintah E2E decompose ${stamp}`,
          description: 'buatkan daftar tugas mingguan divisi IT',
          agentId: topId,
          status: 'QUEUED',
          inputPayload: JSON.stringify({
            command: 'buatkan daftar tugas mingguan divisi IT',
            useAi: true,
            toolKey: null,
            reportFormat: 'pdf',
          }),
        },
        select: { id: true },
      });
      const e2eRootId = e2eRoot.id;
      createdTaskIds.push(e2eRootId);
      const collectTree = async (rootId: string): Promise<string[]> => {
        const known = new Set<string>([rootId]);
        for (;;) {
          const kids = await woork.agentTask.findMany({
            where: { organizationId: WOORK_ORG, parentTaskId: { in: [...known] } },
            select: { id: true },
          });
          let grew = false;
          for (const k of kids) {
            if (!known.has(k.id)) {
              known.add(k.id);
              grew = true;
            }
          }
          if (!grew) break;
        }
        return [...known];
      };
      await runWithTenant(WOORK_CODE, () => enqueueTask(WOORK_ORG, e2eRootId));
      const deadline = Date.now() + 12 * 60 * 1000;
      let rootDone = false;
      let rootFailed = '';
      let lastLog = 0;
      while (Date.now() < deadline) {
        const ids = await collectTree(e2eRootId);
        for (const id of ids) if (!createdTaskIds.includes(id)) createdTaskIds.push(id);
        // Terima semua hasil yang sudah diantar (simulasi atasan).
        const delivered = await woork.agentTask.findMany({
          where: { id: { in: ids }, status: 'DELIVERED' },
          select: { id: true },
        });
        for (const d of delivered) {
          await runWithTenant(WOORK_CODE, () =>
            reviewTaskResult(WOORK_ORG, d.id, USER_ID, { accept: true, reviewerName: 'Penguji Decompose' }),
          ).catch((e) => console.log(`INFO  terima ${d.id} gagal: ${String(e?.message ?? e).slice(0, 120)}`));
        }
        const root = await readTask(e2eRootId);
        if (root?.status === 'COMPLETED') {
          rootDone = true;
          break;
        }
        if (root?.status === 'FAILED') {
          rootFailed = 'root FAILED';
          break;
        }
        if (Date.now() - lastLog > 30000) {
          lastLog = Date.now();
          const states = await woork.agentTask.findMany({
            where: { id: { in: ids } },
            select: { title: true, status: true },
          });
          console.log(`INFO  E2E menunggu (${Math.round((deadline - Date.now()) / 1000)} dtk tersisa): ${states.map((s) => `${s.status}`).join(', ')}`);
        }
        await sleep(5000);
      }
      const treeIds = await collectTree(e2eRootId);
      for (const id of treeIds) if (!createdTaskIds.includes(id)) createdTaskIds.push(id);
      const rootFinal = await readTask(e2eRootId);
      const rootPayloadFinal = await readPayload(e2eRootId);
      const rootResultFinal = await readResultPayload(e2eRootId);
      const childRows = await woork.agentTask.findMany({
        where: { id: { in: treeIds.filter((id) => id !== e2eRootId) } },
        select: { id: true, title: true, status: true, assignedByAgentId: true, inputPayload: true },
      });
      check('C1. E2E: root COMPLETED dalam batas waktu (bukan FAILED)', rootDone === true, `status=${rootFinal?.status} ${rootFailed}`);
      check(
        'C2. E2E: pemecahan otomatis membentuk >= 1 subtask untuk bawahan langsung',
        childRows.length >= 1,
        `subtasks=${childRows.length}`,
      );
      check(
        'C3. E2E: semua subtask mewarisi useAi=true dari induk',
        childRows.length >= 1 && childRows.every((c) => {
          try {
            return JSON.parse(c.inputPayload || '{}').useAi === true;
          } catch {
            return false;
          }
        }),
        JSON.stringify(childRows.map((c) => { try { return JSON.parse(c.inputPayload || '{}').useAi; } catch { return '?'; } })),
      );
      const evDecomposedE2E = await woork.taskEvent.count({ where: { taskId: e2eRootId, eventType: 'decomposed' } });
      check('C4. E2E: event decomposed tercatat pada root', evDecomposedE2E >= 1, `count=${evDecomposedE2E}`);
      const deliveredAny = await woork.taskEvent.count({
        where: { taskId: { in: treeIds }, eventType: 'delivered' },
      });
      check('C5. E2E: minimal satu subtask melewati DELIVERED (diserahkan lalu diterima)', deliveredAny >= 1, `count=${deliveredAny}`);
      const evFinalizing = await woork.taskEvent.count({ where: { taskId: e2eRootId, eventType: 'finalizing' } });
      check('C6. E2E: event finalizing tercatat pada root (laporan akhir disusun setelah subtask diterima)', evFinalizing >= 1, `count=${evFinalizing}`);
      check(
        'C7. E2E: laporan akhir root ada (summary tidak kosong + file laporan dibuat)',
        typeof rootResultFinal?.summary === 'string' &&
          rootResultFinal.summary.trim().length > 0 &&
          rootResultFinal.reportFile !== null &&
          rootResultFinal.reportFile !== undefined,
        `summaryLen=${String(rootResultFinal?.summary ?? '').length} reportFile=${rootResultFinal?.reportFile ? 'ya' : 'tidak'}`,
      );
      check(
        'C8. E2E: penanda decomposition mode auto + finalizeDone + reasoning AI tersimpan di inputPayload root',
        rootPayloadFinal?.decomposition?.mode === 'auto' &&
          Array.isArray(rootPayloadFinal?.decomposition?.subtaskIds) &&
          rootPayloadFinal.decomposition.subtaskIds.length >= 1 &&
          rootPayloadFinal?.decomposition?.finalizeDone === true &&
          typeof rootPayloadFinal?.decomposition?.reasoning === 'string' &&
          rootPayloadFinal.decomposition.reasoning.trim().length > 0,
        JSON.stringify(rootPayloadFinal?.decomposition),
      );
      check(
        'C9. E2E: semua tugas dalam rantai berstatus terminal (COMPLETED/FAILED/CANCELLED) di akhir',
        childRows.every((c) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(c.status)),
        JSON.stringify(childRows.map((c) => c.status)),
      );
      if (rootResultFinal?.reportFile?.path) {
        createdReportFiles.push(String(rootResultFinal.reportFile.path));
      }
      for (const id of treeIds) {
        const rp = await readResultPayload(id);
        if (rp?.reportFile?.path) createdReportFiles.push(String(rp.reportFile.path));
      }
    }

    // ============ BAGIAN D: worker tidak macet oleh tugas yatim ============
    // Regresi perbaikan processQueue 2026-12-10: QUEUED pertama yang
    // agentnya sudah dihapus (atau sibuk) dulu membuat worker langsung
    // return, sehingga SELURUH antrean org macet selamanya. Uji: buat
    // tugas yatim (agentId null — keadaan persis setelah baris Agent
    // dihapus, FK TaskAgent men-SetNull; agentId fiktif DITOLAK FK) +
    // tugas jawaban-langsung untuk agent hidup (tanpa AI, cepat), tugas
    // yatim dibuat LEBIH DULU supaya jadi kandidat pertama. enqueue
    // keduanya: tugas yatim harus CANCELLED dengan jejak 'cancelled',
    // tugas hidup harus tetap COMPLETED.
    const orphanId = (
      await woork.agentTask.create({
        data: {
          organizationId: WOORK_ORG,
          title: `Tugas yatim uji ${stamp}`,
          description: 'agent pelaksana sudah dihapus',
          agentId: null,
          status: 'QUEUED',
          inputPayload: JSON.stringify({ command: 'tugas yatim', useAi: false }),
        },
        select: { id: true },
      })
    ).id;
    createdTaskIds.push(orphanId);
    const liveId = (
      await woork.agentTask.create({
        data: {
          organizationId: WOORK_ORG,
          title: `Tugas hidup uji ${stamp}`,
          description: 'jawaban langsung, tanpa AI',
          agentId: loneId,
          status: 'QUEUED',
          inputPayload: JSON.stringify({
            command: 'tugas hidup',
            useAi: false,
            directAnswer: 'Jawaban langsung uji antrean.',
          }),
        },
        select: { id: true },
      })
    ).id;
    createdTaskIds.push(liveId);
    await runWithTenant(WOORK_CODE, () => enqueueTask(WOORK_ORG, orphanId));
    await runWithTenant(WOORK_CODE, () => enqueueTask(WOORK_ORG, liveId));
    const dDeadline = Date.now() + 60 * 1000;
    let orphanRow = await readTask(orphanId);
    let liveRow = await readTask(liveId);
    while (Date.now() < dDeadline) {
      if (orphanRow?.status === 'CANCELLED' && liveRow?.status === 'COMPLETED') break;
      await sleep(2000);
      orphanRow = await readTask(orphanId);
      liveRow = await readTask(liveId);
    }
    check(
      'D1. tugas yatim (agent dihapus) dibatalkan, bukan menahan antrean',
      orphanRow?.status === 'CANCELLED',
      `status=${orphanRow?.status}`,
    );
    const orphanCancelEv = await woork.taskEvent.count({
      where: { taskId: orphanId, eventType: 'cancelled' },
    });
    check(
      'D2. pembatalan tugas yatim tercatat sebagai event cancelled',
      orphanCancelEv >= 1,
      `count=${orphanCancelEv}`,
    );
    check(
      'D3. tugas berikutnya untuk agent hidup tetap dieksekusi sampai COMPLETED',
      liveRow?.status === 'COMPLETED',
      `status=${liveRow?.status}`,
    );
  } finally {
    // --- bersih-bersih ---
    await woork.agentMessage.deleteMany({ where: { organizationId: WOORK_ORG, content: { contains: stamp } } }).catch(() => undefined);
    await woork.taskEvent.deleteMany({ where: { organizationId: WOORK_ORG, message: { contains: stamp } } }).catch(() => undefined);
    for (const id of createdTaskIds) {
      await woork.agentTask.deleteMany({ where: { id } }).catch(() => undefined);
    }
    await woork.agentTask.deleteMany({ where: { organizationId: WOORK_ORG, title: { contains: stamp } } }).catch(() => undefined);
    await woork.agentActivityLog.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    await woork.agentActivityState.deleteMany({ where: { agentId: { in: createdAgentIds } } }).catch(() => undefined);
    for (const id of createdAgentIds) {
      await woork.agent.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdDeptIds) {
      await woork.department.deleteMany({ where: { id } }).catch(() => undefined);
    }
    for (const rel of createdReportFiles) {
      try {
        const full = path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // best-effort
      }
    }
    const leftoverAgents = await woork.agent.count({
      where: { organizationId: WOORK_ORG, name: { startsWith: 'UjiDec' } },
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

  console.log(`[verify-task-delegation-decompose] selesai: ${pass} PASS, ${fail} FAIL, ${skipped} SKIP`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[verify-task-delegation-decompose] GAGAL:', e?.message ?? e);
  process.exit(1);
});
