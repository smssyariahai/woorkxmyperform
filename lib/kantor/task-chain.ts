// Rantai tugas berjenjang — Fase 6 (2026-12-10).
//
// Modul murni (tanpa I/O): pemetaan baris AgentTask -> bentuk API rantai,
// pembangunan hutan rantai (root -> subtask, berapa pun dalamnya), dan
// filter rantai per divisi. Dipakai GET /api/kantor/tasks, TaskChainPanel,
// dan scripts/verify-task-delegation-fase6.ts — satu sumber kebenaran
// supaya API, UI, dan uji membaca struktur yang sama.
//
// TIDAK mengubah logika delegasi/penyerahan/3D/peran (Fase 2-5): modul
// ini hanya MEMBACA rantai yang sudah ada (parentTaskId, deliveredAt,
// acceptedAt di resultPayload, revisionNotes di inputPayload, TaskEvent).

/** Jenis TaskEvent yang membentuk jejak pengantaran satu tugas. */
export const TRACE_EVENT_TYPES = [
  'delivered',
  'accepted',
  'revision_requested',
  'delivery_started',
  'delivery_deferred',
] as const;

export interface ChainDeliveryEvent {
  eventType: string;
  message: string;
  createdAt: string;
}

export interface ChainRevisionNote {
  note: string;
  at: string;
  byName?: string | null;
}

/**
 * Satu simpul rantai — bentuk yang dikembalikan GET /api/kantor/tasks
 * (dan dipakai TaskChainPanel). Superset bentuk lama: field lama
 * (description/priority/progress/startedAt/kanbanStatus/createdById)
 * dipertahankan supaya KantorClient (kanban 2D) dan CommandPanel tidak
 * berubah; field Fase 6 ditambah di bawah.
 */
export interface ChainTaskNode {
  id: string;
  title: string;
  description: string;
  agentId: string | null;
  agentName: string | null;
  /** Divisi pelaksana (Agent.departmentId) — null = tanpa divisi. */
  agentDepartmentId: string | null;
  agentDepartmentName: string | null;
  createdById: string | null;
  priority: string;
  status: string;
  kanbanStatus: string;
  progress: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  parentTaskId: string | null;
  parentTitle: string | null;
  parentAgentName: string | null;
  /** Pemberi subtask (assignedByAgentId) + divisinya — untuk filter
   *  "rantai melibatkan divisi X sebagai penerima ATAU pemberi". */
  assignedByAgentId: string | null;
  assignedByAgentName: string | null;
  assignedByAgentDepartmentId: string | null;
  assignedByAgentDepartmentName: string | null;
  /** Jejak pengantaran (Fase 3-4): kapan diantar + ke atasan siapa. */
  deliveredAt: string | null;
  deliveredToAgentId: string | null;
  deliveredToAgentName: string | null;
  /** Kapan diterima atasan (resultPayload.acceptedAt, Fase 3). */
  acceptedAt: string | null;
  /** Catatan revisi (inputPayload.revisionNotes[], Fase 3). */
  revisionNotes: ChainRevisionNote[];
  /** Jejak event pengantaran (delivered/accepted/revision_requested/
   *  delivery_started/delivery_deferred), urutan kronologis. */
  events: ChainDeliveryEvent[];
  subtasks: ChainTaskNode[];
}

export interface ChainTree {
  node: ChainTaskNode;
  children: ChainTree[];
  depth: number;
  /** Induk di luar jendela 50 tugas terbaru (parentTaskId ada tapi
   *  baris induk tidak termuat) — judul + nama agent induk tetap
   *  ditampilkan supaya rantai terbaca ke atas. */
  orphanParent: { title: string; agentName: string | null } | null;
}

export const CHAIN_STATUS_LABEL: Record<string, string> = {
  QUEUED: 'Antre',
  RUNNING: 'Berjalan',
  WAITING_APPROVAL: 'Menunggu persetujuan',
  WAITING_SUBTASKS: 'Menunggu subtask',
  DELIVERED: 'Terkirim — diterima otomatis setelah diantar',
  COMPLETED: 'Selesai',
  FAILED: 'Gagal',
  CANCELLED: 'Dibatalkan',
};

/** Warna badge status (token Tailwind yang sama dengan panel lain). */
export const CHAIN_STATUS_TONE: Record<string, string> = {
  QUEUED: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300',
  RUNNING: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
  WAITING_APPROVAL: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  WAITING_SUBTASKS: 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300',
  DELIVERED: 'border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300',
  COMPLETED: 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  FAILED: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  CANCELLED: 'border-slate-300 bg-slate-100 text-slate-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400',
};

/** Bentuk baris Prisma (legacy maupun tenant) yang diterima mapper —
 *  struktural saja, supaya route (legacy-typed) dan skrip uji (tenant)
 *  bisa memakai mapper yang sama. */
export interface ChainRawEvent {
  eventType: string;
  message: string;
  createdAt: Date | string;
}

export interface ChainRawTask {
  id: string;
  title: string;
  description?: string | null;
  agentId?: string | null;
  agent?: { id: string; name: string } | null;
  createdById?: string | null;
  priority?: string | null;
  status: string;
  progress?: number | null;
  createdAt: Date | string;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
  parentTaskId?: string | null;
  parent?: { id: string; title: string; agent?: { id: string; name: string } | null } | null;
  assignedByAgentId?: string | null;
  deliveredAt?: Date | string | null;
  deliveredToAgentId?: string | null;
  inputPayload?: string | null;
  resultPayload?: string | null;
  subtasks?: ChainRawTask[];
  events?: ChainRawEvent[];
}

export interface ChainAgentLookup {
  /** id agent -> divisi agent itu (null bila tanpa divisi / tak dikenal). */
  deptByAgentId: Map<string, { departmentId: string | null; departmentName: string | null }>;
  /** id agent -> nama agent (untuk assignedBy/deliveredTo yang tidak
   *  punya relasi di AgentTask). */
  nameByAgentId: Map<string, string>;
}

function iso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  try {
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  } catch {
    return null;
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

function mapEvents(raw: ChainRawEvent[] | undefined): ChainDeliveryEvent[] {
  const allowed = new Set<string>(TRACE_EVENT_TYPES);
  return (raw ?? [])
    .filter((e) => allowed.has(e.eventType))
    .map((e) => ({ eventType: e.eventType, message: e.message ?? '', createdAt: iso(e.createdAt) ?? '' }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function mapRevisionNotes(raw: unknown): ChainRevisionNote[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((n) => n && typeof n === 'object' && typeof (n as any).note === 'string')
    .map((n: any) => ({
      note: n.note as string,
      at: typeof n.at === 'string' ? n.at : '',
      byName: typeof n.byName === 'string' ? n.byName : null,
    }));
}

/** Pemetaan kanban (lib/kantor/types KANTOR_KANBAN_MAP) — diduplikasi
 *  sebagai fallback ringan supaya modul murni ini tidak menarik
 *  dependensi server; route menimpa kanbanStatus dengan nilai kanonik. */
const KANBAN_FALLBACK: Record<string, string> = {
  QUEUED: 'todo',
  RUNNING: 'running',
  WAITING_APPROVAL: 'review',
  COMPLETED: 'done',
  FAILED: 'blocked',
  CANCELLED: 'archived',
  DELIVERED: 'review',
  WAITING_SUBTASKS: 'running',
};

/**
 * Satu baris AgentTask (+ include agent/subtasks/parent/events) ->
 * ChainTaskNode. Subtask dipetakan rekursif dengan lookup yang sama.
 * Field yang tidak ada di baris lama (tugas sebelum Fase 1) dibiarkan
 * null/[] — UI menampilkan "belum tersedia", bukan angka karangan.
 */
export function toChainTaskNode(
  raw: ChainRawTask,
  lookup: ChainAgentLookup,
  kanbanStatus?: string,
): ChainTaskNode {
  const input = parseJsonObject(raw.inputPayload);
  const result = parseJsonObject(raw.resultPayload);
  const agentDept = raw.agentId ? lookup.deptByAgentId.get(raw.agentId) : undefined;
  const assignedDept = raw.assignedByAgentId
    ? lookup.deptByAgentId.get(raw.assignedByAgentId)
    : undefined;
  const deliveredToName = raw.deliveredToAgentId
    ? (lookup.nameByAgentId.get(raw.deliveredToAgentId) ?? null)
    : null;
  const assignedByName = raw.assignedByAgentId
    ? (lookup.nameByAgentId.get(raw.assignedByAgentId) ?? null)
    : null;
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description ?? '',
    agentId: raw.agentId ?? null,
    agentName: raw.agent?.name ?? null,
    agentDepartmentId: agentDept?.departmentId ?? null,
    agentDepartmentName: agentDept?.departmentName ?? null,
    createdById: raw.createdById ?? null,
    priority: raw.priority ?? 'NORMAL',
    status: raw.status,
    kanbanStatus: kanbanStatus ?? KANBAN_FALLBACK[raw.status] ?? 'todo',
    progress: raw.progress ?? 0,
    createdAt: iso(raw.createdAt) ?? '',
    startedAt: iso(raw.startedAt),
    completedAt: iso(raw.completedAt),
    parentTaskId: raw.parentTaskId ?? null,
    parentTitle: raw.parent?.title ?? null,
    parentAgentName: raw.parent?.agent?.name ?? null,
    assignedByAgentId: raw.assignedByAgentId ?? null,
    assignedByAgentName: assignedByName,
    assignedByAgentDepartmentId: assignedDept?.departmentId ?? null,
    assignedByAgentDepartmentName: assignedDept?.departmentName ?? null,
    deliveredAt: iso(raw.deliveredAt),
    deliveredToAgentId: raw.deliveredToAgentId ?? null,
    deliveredToAgentName: deliveredToName,
    acceptedAt: typeof result.acceptedAt === 'string' ? result.acceptedAt : null,
    revisionNotes: mapRevisionNotes(input.revisionNotes),
    events: mapEvents(raw.events),
    subtasks: (raw.subtasks ?? []).map((s) => toChainTaskNode(s, lookup)),
  };
}

/**
 * Bangun hutan rantai dari daftar datar (50 tugas terbaru dari API).
 * Simpul dikumpulkan dari daftar datar + array subtasks[] tiap tugas
 * (subtask bisa ada di subtasks[] induknya walau di luar jendela 50);
 * simpul datar diutamakan bila id ganda (datanya sama, tapi simpul
 * datar membawa parentTaskId/parentTitle sendiri).
 * Anak diurutkan kronologis (delegasi pertama dulu), root terbaru dulu.
 */
export function buildTaskForest(nodes: ChainTaskNode[]): ChainTree[] {
  const byId = new Map<string, ChainTaskNode>();
  const collect = (n: ChainTaskNode) => {
    if (!byId.has(n.id)) byId.set(n.id, n);
    for (const s of n.subtasks ?? []) collect(s);
  };
  for (const n of nodes) collect(n);

  const childrenOf = new Map<string, ChainTaskNode[]>();
  const roots: ChainTaskNode[] = [];
  for (const n of byId.values()) {
    if (n.parentTaskId && byId.has(n.parentTaskId)) {
      const list = childrenOf.get(n.parentTaskId) ?? [];
      list.push(n);
      childrenOf.set(n.parentTaskId, list);
    } else {
      roots.push(n);
    }
  }
  for (const list of childrenOf.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  roots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const build = (n: ChainTaskNode, depth: number): ChainTree => ({
    node: n,
    children: (childrenOf.get(n.id) ?? []).map((c) => build(c, depth + 1)),
    depth,
    orphanParent:
      n.parentTaskId && !byId.has(n.parentTaskId) && n.parentTitle
        ? { title: n.parentTitle, agentName: n.parentAgentName }
        : null,
  });
  return roots.map((r) => build(r, 0));
}

/** Jumlah simpul dalam satu pohon (root + semua keturunannya). */
export function countTreeNodes(tree: ChainTree): number {
  return 1 + tree.children.reduce((acc, c) => acc + countTreeNodes(c), 0);
}

/** Kedalaman maksimum pohon (root = 0; rantai 3 simpul = 2). */
export function treeMaxDepth(tree: ChainTree): number {
  if (tree.children.length === 0) return tree.depth;
  return Math.max(...tree.children.map((c) => treeMaxDepth(c)));
}

/**
 * True bila rantai melibatkan divisi ini — sebagai PENERIMA (pelaksana
 * simpul mana pun dari divisi itu) ATAU PEMBERI (pemberi subtask mana
 * pun dari divisi itu). Pemberi dibaca dari assignedByAgentDepartmentId
 * supaya subtask yang induknya di luar jendela tetap terhitung.
 */
export function chainInvolvesDepartment(tree: ChainTree, departmentId: string): boolean {
  const hit = (t: ChainTree): boolean =>
    t.node.agentDepartmentId === departmentId ||
    t.node.assignedByAgentDepartmentId === departmentId ||
    t.children.some(hit);
  return hit(tree);
}

/** Saring hutan rantai per divisi; null/'' = semua rantai. */
export function filterChains(trees: ChainTree[], departmentId: string | null): ChainTree[] {
  if (!departmentId) return trees;
  return trees.filter((t) => chainInvolvesDepartment(t, departmentId));
}
