// Rantai Tugas — Fase 6 (2026-12-10).
//
// Panel tree/kanban alur tugas di Command Center: satu tampilan rantai
// delegasi yang jelas — siapa memberi ke siapa per level (puncak ->
// operational manager -> kepala divisi -> staff), status tiap level,
// dan jejak pengantaran (kapan hasil diantar ke atasan, kapan diterima /
// diminta revisi). Filter per divisi: hanya rantai yang melibatkan agent
// divisi itu — sebagai penerima (pelaksana) ATAU pemberi (pemberi subtask).
//
// Penempatan: tab ketiga panel kanan /kantor (di samping AI Chat dan
// Pusat Kendali), BUKAN di KantorActivityPanels (drawer itu domain
// musala/briefing, bukan tugas) dan BUKAN di dalam CommandPanel (thread
// chat hanya memuat rantai per bubble, 1 level, dan hanya tugas user
// sendiri via mine=1; tree org-wide butuh ruang penuh + filter divisi).
// Panel ini terlihat semua pengguna kantor (guard API: auth + modul
// kantor), tidak digate canViewCommandCenter seperti Pusat Kendali.
//
// Data: GET /api/kantor/tasks (org-wide, tanpa mine=1) + GET
// /api/kantor/agents (daftar divisi + peran agent). Tidak ada endpoint
// baru — semua field rantai sudah ditambahkan ke endpoint tugas yang ada.
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Network, RefreshCw } from 'lucide-react';
import {
  buildTaskForest,
  CHAIN_STATUS_LABEL,
  CHAIN_STATUS_TONE,
  countTreeNodes,
  filterChains,
  treeMaxDepth,
  type ChainTaskNode,
  type ChainTree,
} from '@/lib/kantor/task-chain';
import { useKantorRealtime } from './useKantorRealtime';
import { cn } from '@/lib/utils';

interface AgentLite {
  id: string;
  name: string;
  role: string;
  departmentId: string | null;
  departmentName: string | null;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const j = (await res.json().catch(() => null)) as { success?: boolean; data?: T; message?: string } | null;
  if (!res.ok || !j?.success) throw new Error(j?.message ?? 'Gagal memuat data.');
  return j.data as T;
}

function formatWaktu(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function agentInitial(name: string | null): string {
  const ch = (name ?? '?').trim().charAt(0).toUpperCase();
  return ch || '?';
}

/** Label jejak event pengantaran — pesan event sudah deskriptif
 *  ("Eko menyerahkan hasil ... ke Citra — menunggu konfirmasi."),
 *  jadi tampilkan pesannya + waktu, tanpa mengarang ulang. */
const TRACE_LABEL: Record<string, string> = {
  delivered: 'Diantar',
  accepted: 'Diterima',
  revision_requested: 'Minta revisi',
  delivery_started: 'Pengantaran 3D dimulai',
  delivery_deferred: 'Pengantaran ditunda',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
        CHAIN_STATUS_TONE[status] ??
          'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300',
      )}
    >
      {CHAIN_STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** Satu simpul rantai + anak-anaknya (rekursif, berapa pun dalamnya). */
function ChainNode({
  tree,
  roleByAgentId,
  isRoot,
}: {
  tree: ChainTree;
  roleByAgentId: Map<string, string>;
  isRoot: boolean;
}) {
  const n = tree.node;
  const role = n.agentId ? roleByAgentId.get(n.agentId) : undefined;
  // Pemberi -> penerima per level: subtask didelegasikan pemberinya;
  // tugas akar adalah perintah user ke puncak hierarki.
  const giverLine = n.parentTaskId
    ? `${n.assignedByAgentName ?? n.parentAgentName ?? 'Atasan'} → ${n.agentName ?? 'Agent'}`
    : `Perintah user → ${n.agentName ?? 'Agent'}`;
  // Jejak pengantaran: event lebih kaya dari field mentah (ada pesan +
  // waktu tiap langkah); bila tidak ada event tapi deliveredAt terisi,
  // tampilkan baris dari field itu supaya jejak tidak hilang.
  const trace = n.events.length > 0 ? n.events : null;
  return (
    <div className={cn(!isRoot && 'border-l-2 border-brand/30 pl-3')}>
      <div className="rounded-lg border bg-white px-3 py-2.5 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ backgroundColor: '#007AFD' }}
            aria-hidden
          >
            {agentInitial(n.agentName)}
          </span>
          <span className="text-sm font-semibold text-ink">{n.agentName ?? 'Tanpa agent'}</span>
          {role && <span className="text-xs font-medium text-brand">{role}</span>}
          {n.agentDepartmentName && (
            <span className="text-xs text-muted">· {n.agentDepartmentName}</span>
          )}
          <span className="ml-auto">
            <StatusBadge status={n.status} />
          </span>
        </div>
        <p className="mt-1.5 text-sm text-ink">{n.title}</p>
        <p className="mt-0.5 text-xs text-muted">
          {giverLine}
          {' · '}
          dibuat {formatWaktu(n.createdAt)}
          {n.completedAt ? ` · selesai ${formatWaktu(n.completedAt)}` : ''}
        </p>
        {/* Jejak pengantaran (Fase 3-4) */}
        {trace ? (
          <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
            {trace.map((e, i) => (
              <li key={`${e.eventType}-${i}`} className="text-xs leading-snug text-muted">
                <span className="font-medium text-ink">{TRACE_LABEL[e.eventType] ?? e.eventType}</span>
                {' · '}
                {formatWaktu(e.createdAt)}
                {e.message ? ` — ${e.message}` : ''}
              </li>
            ))}
          </ul>
        ) : n.deliveredAt ? (
          <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-muted dark:border-slate-800">
            <span className="font-medium text-ink">Diantar</span>
            {' · '}
            {formatWaktu(n.deliveredAt)}
            {n.deliveredToAgentName ? ` ke ${n.deliveredToAgentName}` : ''}
          </p>
        ) : null}
        {n.revisionNotes.length > 0 && (
          <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
            Revisi diminta {n.revisionNotes.length}×
            {n.revisionNotes.length > 0
              ? ` — terakhir: “${n.revisionNotes[n.revisionNotes.length - 1].note}”`
              : ''}
          </p>
        )}
      </div>
      {tree.children.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {tree.children.map((c) => (
            <ChainNode key={c.node.id} tree={c} roleByAgentId={roleByAgentId} isRoot={false} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 2026-12-11 — peringan /kantor: `active` false saat tab Rantai Tugas
 *  tidak terlihat (tab HP lain). Saat tidak aktif, polling + reload SSE
 *  dijeda; data dimuat ulang saat kembali aktif. */
export function TaskChainPanel({ className, active = true }: { className?: string; active?: boolean }) {
  const [tasks, setTasks] = useState<ChainTaskNode[]>([]);
  const [agents, setAgents] = useState<AgentLite[]>([]);
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [t, a] = await Promise.all([
        fetchJson<{ tasks: ChainTaskNode[] }>('/api/kantor/tasks'),
        fetchJson<{ agents: AgentLite[] }>('/api/kantor/agents').catch(() => ({ agents: [] as AgentLite[] })),
      ]);
      setTasks(t.tasks ?? []);
      setAgents(a.agents ?? []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Gagal memuat rantai tugas.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Segar tiap 10 dtk + segera saat event realtime Kantor tiba
  // (task.* / notification.created) — pola yang sama dengan CommandPanel.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 10_000);
    return () => window.clearInterval(id);
  }, [load, active]);

  // Kembali aktif -> muat ulang segera (lewati mount pertama; load() awal
  // sudah jalan di effect mount di atas).
  const prevActiveRef = useRef(active);
  useEffect(() => {
    const was = prevActiveRef.current;
    prevActiveRef.current = active;
    if (!was && active) void load(true);
  }, [active, load]);
  const sseDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSoon = useCallback(() => {
    if (sseDebounceRef.current) clearTimeout(sseDebounceRef.current);
    sseDebounceRef.current = setTimeout(() => {
      if (!active || document.hidden) return;
      void load(true);
    }, 250);
  }, [load, active]);
  useKantorRealtime(loadSoon);

  const roleByAgentId = useMemo(() => {
    const m = new Map<string, string>();
    agents.forEach((a) => {
      if (a.role) m.set(a.id, a.role);
    });
    return m;
  }, [agents]);

  const departments = useMemo(() => {
    const m = new Map<string, string>();
    agents.forEach((a) => {
      if (a.departmentId && a.departmentName) m.set(a.departmentId, a.departmentName);
    });
    return [...m.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((x, y) => x.name.localeCompare(y.name, 'id-ID'));
  }, [agents]);

  const forest = useMemo(() => buildTaskForest(tasks), [tasks]);
  const visible = useMemo(
    () => filterChains(forest, departmentId === 'all' ? null : departmentId),
    [forest, departmentId],
  );
  const selectedDeptName =
    departmentId === 'all' ? null : (departments.find((d) => d.id === departmentId)?.name ?? null);
  const totalNodes = useMemo(() => visible.reduce((acc, t) => acc + countTreeNodes(t), 0), [visible]);

  return (
    <div className={cn('flex min-h-0 flex-col overflow-hidden rounded-lg border bg-white dark:bg-slate-900', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <Network className="h-4 w-4 text-brand" />
        <h2 className="text-sm font-semibold text-ink">Rantai Tugas</h2>
        <span className="text-xs text-muted">
          {visible.length} rantai · {totalNodes} tugas
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:text-ink disabled:opacity-50"
          title="Muat ulang rantai tugas"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          Muat ulang
        </button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted">
          Divisi
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            aria-label="Filter rantai per divisi"
            className="min-w-0 flex-1 rounded-md border bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-ink"
          >
            <option value="all">Semua divisi</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {selectedDeptName && (
          <p className="w-full text-[11px] leading-snug text-muted">
            Hanya rantai yang melibatkan {selectedDeptName} — sebagai penerima atau pemberi subtask.
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {loading && tasks.length === 0 && <p className="text-sm text-muted">Memuat rantai tugas…</p>}
        {error && tasks.length === 0 && (
          <div className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2.5 text-sm text-danger">{error}</div>
        )}
        {!loading && !error && visible.length === 0 && (
          <p className="py-1 text-sm text-muted">
            {forest.length === 0
              ? 'Belum ada tugas di kantor ini.'
              : `Tidak ada rantai tugas yang melibatkan ${selectedDeptName ?? 'divisi ini'}.`}
          </p>
        )}
        <div className="flex flex-col gap-4">
          {visible.map((tree) => (
            <section key={tree.node.id} aria-label={`Rantai tugas: ${tree.node.title}`}>
              {tree.orphanParent && (
                <p className="mb-1.5 text-xs text-muted">
                  ↳ Subtask dari: <span className="font-medium text-ink">{tree.orphanParent.title}</span>
                  {tree.orphanParent.agentName ? ` (${tree.orphanParent.agentName})` : ''}
                  {' — '}
                  induk di luar 50 tugas terbaru
                </p>
              )}
              <ChainNode tree={tree} roleByAgentId={roleByAgentId} isRoot />
              <p className="mt-1.5 text-[11px] text-muted">
                {countTreeNodes(tree)} tugas · kedalaman {treeMaxDepth(tree)}
                {treeMaxDepth(tree) >= 2 ? ' (berjenjang)' : ''}
              </p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
