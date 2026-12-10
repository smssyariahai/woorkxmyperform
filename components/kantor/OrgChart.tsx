'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ActionMenu } from '@/components/ui/ActionMenu';
import {
  buildOrgTree,
  descendantIds,
  type OrgTreeAgentInput,
  type OrgTreeNode,
} from '@/lib/kantor/org-tree';

/**
 * Flowchart struktur organisasi (Fase 2) — murni CSS/DOM, tanpa library.
 *
 * - Tiap root (tanpa atasan) tampil sebagai pohon sendiri di baris atas.
 * - Garis penghubung antar level digambar dengan pseudo-element CSS
 *   (pola klasik org-chart: garis vertikal dari parent, garis horizontal
 *   antar saudara).
 * - Klik kartu node → onSelect(agent): membuka form edit yang sudah ada
 *   (alur yang sama seperti menu ⋮ → Ubah di mode Kartu).
 * - Subtree bisa dilipat per node (tombol chevron di bawah kartu).
 * - Agent nonaktif tetap tampil, tapi redup; bila atasannya nonaktif,
 *   subtree ikut redup + badge "Atasan nonaktif".
 * - Agent yang reportsToId-nya menunjuk agent yang tidak ada di daftar
 *   masuk keranjang "Tanpa atasan" di bawah chart.
 *
 * Fase 3 — edit struktur langsung di chart:
 * - Drag & drop (HTML5 DnD, desktop): seret kartu node ke kartu node
 *   lain = ubah reportsToId ke agent target; seret ke zona "Lepas
 *   atasan" (atau keranjang "Tanpa atasan") = reportsToId null.
 *   Tiap drop = satu PATCH via onChangeManager; bila server menolak
 *   (mis. siklus), tampilan dikembalikan ke keadaan sebelum drag
 *   (optimistic update di AgentManager).
 * - Validasi siklus di client SEBELUM drop: tidak bisa drop ke diri
 *   sendiri atau ke keturunannya sendiri (server tetap penegak terakhir).
 * - Menu ⋮ di tiap node: Ubah (buka form edit) + Hapus (aturan hapus
 *   yang sudah ada: bawaan dan ber-riwayat tidak bisa dihapus).
 * - Jalur yang pasti jalan di HP adalah dropdown "Atasan" di form edit
 *   (HTML5 DnD tidak jalan di layar sentuh).
 */

const TREE_CSS = `
.orgchart ul { display: flex; padding-top: 20px; position: relative; }
.orgchart li { list-style-type: none; position: relative; padding: 20px 6px 0 6px; text-align: center; }
.orgchart li::before, .orgchart li::after { content: ''; position: absolute; top: 0; right: 50%; border-top: 2px solid #cbd5e1; width: 50%; height: 20px; }
.orgchart li::after { right: auto; left: 50%; border-left: 2px solid #cbd5e1; }
.orgchart li:only-child::before, .orgchart li:only-child::after { display: none; }
.orgchart li:only-child { padding-top: 0; }
.orgchart li:first-child::before, .orgchart li:last-child::after { border: 0 none; }
.orgchart li:last-child::before { border-right: 2px solid #cbd5e1; border-radius: 0 6px 0 0; }
.orgchart li:first-child::after { border-radius: 6px 0 0 0; }
.orgchart ul ul::before { content: ''; position: absolute; top: 0; left: 50%; border-left: 2px solid #cbd5e1; width: 0; height: 20px; }
.orgchart-root { margin: 0; padding-left: 0; }
`;

interface OrgChartProps<T extends OrgTreeAgentInput> {
  agents: readonly T[];
  onSelect: (agent: T) => void;
  /** Ubah atasan agent (reportsToId null = lepas atasan / jadi root).
   *  Implementasi melakukan PATCH + optimistic update + rollback bila
   *  server menolak. */
  onChangeManager: (agentId: string, reportsToId: string | null) => Promise<void>;
  /** Minta hapus agent — konfirmasi + aturan hapus ditangani pemanggil. */
  onRequestDelete: (agent: T) => void;
  /** Tampilkan pesan error (mis. drop ditolak validasi client). */
  onError: (message: string) => void;
}

interface DragState {
  dragId: string | null;
  dropTargetId: string | null;
  /** true saat drag berada di atas zona "lepas atasan". */
  overUnassign: boolean;
}

function OrgNodeCard<T extends OrgTreeAgentInput>({
  node,
  collapsed,
  onToggle,
  onSelect,
  onRequestDelete,
  drag,
  onDragStart,
  onDragEnd,
  onDragOverNode,
  onDragLeaveNode,
  onDropOnNode,
}: {
  node: OrgTreeNode<T>;
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onSelect: (agent: T) => void;
  onRequestDelete: (agent: T) => void;
  drag: DragState;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDragOverNode: (e: React.DragEvent, id: string) => void;
  onDragLeaveNode: (e: React.DragEvent) => void;
  onDropOnNode: (e: React.DragEvent, id: string) => void;
}) {
  const a = node.agent;
  const selfDisabled = !a.isEnabled;
  const ancestorDisabled = node.inInactiveBranch && a.isEnabled;
  const isDragged = drag.dragId === a.id;
  const isDropTarget = drag.dropTargetId === a.id;
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(a.id);
  return (
    <div
      className="relative inline-block"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', a.id);
        onDragStart(a.id);
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => onDragOverNode(e, a.id)}
      onDragLeave={(e) => {
        // Jangan bersihkan highlight saat kursor hanya pindah ke anak
        // di dalam kartu yang sama (mis. tombol ⋮).
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        onDragLeaveNode(e);
      }}
      onDrop={(e) => onDropOnNode(e, a.id)}
    >
      <button
        type="button"
        onClick={() => onSelect(a)}
        title="Klik untuk ubah agent — atau seret ke agent lain untuk mengubah atasannya"
        className={cn(
          'w-48 rounded-lg border bg-white p-3 pr-8 text-left shadow-sm transition-shadow hover:shadow-md dark:bg-slate-900',
          node.inInactiveBranch && 'opacity-60',
          isDragged && 'opacity-40',
          isDropTarget && 'border-brand ring-2 ring-brand/40'
        )}
      >
        <span className="flex items-start gap-2">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white"
            style={{ backgroundColor: a.avatarColor ?? '#007AFD' }}
          >
            {a.name.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-ink">{a.name}</span>
            <span className="block truncate text-xs font-medium text-brand">{a.role}</span>
            <span className="block truncate text-xs text-muted">
              {a.departmentName ?? 'Tanpa divisi'}
            </span>
          </span>
        </span>
        <span className="mt-2 flex flex-wrap gap-1">
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs font-medium',
              a.isEnabled
                ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200'
                : 'bg-slate-100 text-muted dark:bg-slate-800'
            )}
          >
            {a.isEnabled ? 'Aktif' : 'Nonaktif'}
          </span>
          {ancestorDisabled && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              Atasan nonaktif
            </span>
          )}
          {selfDisabled && (
            <span className="sr-only">Agent nonaktif — subtree ikut ditandai nonaktif.</span>
          )}
        </span>
      </button>
      <span className="absolute right-1 top-1">
        <ActionMenu
          label={`Menu aksi ${a.name}`}
          iconSize={14}
          items={[
            { label: 'Ubah', icon: Pencil, onClick: () => onSelect(a) },
            { divider: true },
            {
              label: 'Hapus',
              icon: Trash2,
              danger: true,
              hidden: !!a.isBuiltin,
              onClick: () => onRequestDelete(a),
            },
          ]}
        />
      </span>
      {hasChildren && (
        <button
          type="button"
          onClick={() => onToggle(a.id)}
          aria-label={
            isCollapsed
              ? `Tampilkan ${node.children.length} bawahan ${a.name}`
              : `Sembunyikan ${node.children.length} bawahan ${a.name}`
          }
          aria-expanded={!isCollapsed}
          className="absolute -bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-full border bg-white px-1.5 py-0.5 text-xs font-medium text-muted shadow-sm transition-colors hover:text-ink dark:bg-slate-900"
        >
          {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {node.children.length}
        </button>
      )}
    </div>
  );
}

function OrgNode<T extends OrgTreeAgentInput>({
  node,
  collapsed,
  onToggle,
  onSelect,
  onRequestDelete,
  drag,
  onDragStart,
  onDragEnd,
  onDragOverNode,
  onDragLeaveNode,
  onDropOnNode,
}: {
  node: OrgTreeNode<T>;
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onSelect: (agent: T) => void;
  onRequestDelete: (agent: T) => void;
  drag: DragState;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDragOverNode: (e: React.DragEvent, id: string) => void;
  onDragLeaveNode: (e: React.DragEvent) => void;
  onDropOnNode: (e: React.DragEvent, id: string) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(node.agent.id);
  return (
    <li>
      <OrgNodeCard
        node={node}
        collapsed={collapsed}
        onToggle={onToggle}
        onSelect={onSelect}
        onRequestDelete={onRequestDelete}
        drag={drag}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOverNode={onDragOverNode}
        onDragLeaveNode={onDragLeaveNode}
        onDropOnNode={onDropOnNode}
      />
      {hasChildren && !isCollapsed && (
        <ul>
          {node.children.map((c) => (
            <OrgNode
              key={c.agent.id}
              node={c}
              collapsed={collapsed}
              onToggle={onToggle}
              onSelect={onSelect}
              onRequestDelete={onRequestDelete}
              drag={drag}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragOverNode={onDragOverNode}
              onDragLeaveNode={onDragLeaveNode}
              onDropOnNode={onDropOnNode}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function OrgChart<T extends OrgTreeAgentInput>({
  agents,
  onSelect,
  onChangeManager,
  onRequestDelete,
  onError,
}: OrgChartProps<T>) {
  const tree = useMemo(() => buildOrgTree(agents), [agents]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<DragState>({ dragId: null, dropTargetId: null, overUnassign: false });
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearDrag = () => setDrag({ dragId: null, dropTargetId: null, overUnassign: false });

  /** Validasi client sebelum PATCH: bukan diri sendiri, bukan keturunan. */
  const validateDropTarget = (dragId: string, targetId: string): string | null => {
    if (targetId === dragId) return 'Agent tidak bisa melapor ke dirinya sendiri.';
    const descendants = descendantIds(agents, dragId);
    if (descendants.has(targetId)) {
      return 'Tidak bisa dipindah ke bawahannya sendiri — itu akan membentuk siklus.';
    }
    return null;
  };

  const handleDropOnNode = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const dragId = drag.dragId ?? e.dataTransfer.getData('text/plain');
    clearDrag();
    if (!dragId || busy) return;
    const err = validateDropTarget(dragId, targetId);
    if (err) {
      onError(err);
      return;
    }
    const dragged = agents.find((a) => a.id === dragId);
    if (!dragged || dragged.reportsToId === targetId) return;
    setBusy(true);
    try {
      await onChangeManager(dragId, targetId);
    } finally {
      setBusy(false);
    }
  };

  const handleDropUnassign = async (e: React.DragEvent) => {
    e.preventDefault();
    const dragId = drag.dragId ?? e.dataTransfer.getData('text/plain');
    clearDrag();
    if (!dragId || busy) return;
    const dragged = agents.find((a) => a.id === dragId);
    if (!dragged || dragged.reportsToId === null || dragged.reportsToId === undefined) return;
    setBusy(true);
    try {
      await onChangeManager(dragId, null);
    } finally {
      setBusy(false);
    }
  };

  if (agents.length === 0) {
    return (
      <div className="rounded-lg border bg-white p-6 text-center dark:bg-slate-900">
        <p className="text-sm text-muted">Belum ada agent di kantor ini.</p>
      </div>
    );
  }

  const draggedName = drag.dragId ? agents.find((a) => a.id === drag.dragId)?.name : null;

  return (
    <div className="flex flex-col gap-4">
      <style>{TREE_CSS}</style>

      {tree.cycles.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Ditemukan {tree.cycles.length} siklus hierarki yang diputus otomatis agar chart tetap
            tampil — periksa atasan agent terkait (siklus tidak bisa dibuat lewat form, tapi data
            lama/rusak tetap ditangani).
          </span>
        </div>
      )}

      {/* Zona lepas atasan — drop target untuk reportsToId null. */}
      <div
        onDragOver={(e) => {
          if (!drag.dragId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDrag((d) => (d.overUnassign ? d : { ...d, dropTargetId: null, overUnassign: true }));
        }}
        onDragLeave={() => setDrag((d) => ({ ...d, overUnassign: false }))}
        onDrop={handleDropUnassign}
        className={cn(
          'rounded-lg border border-dashed px-3 py-2 text-center text-sm transition-colors',
          drag.dragId
            ? drag.overUnassign
              ? 'border-brand bg-brand/10 font-medium text-brand'
              : 'border-slate-300 text-muted dark:border-slate-700'
            : 'border-slate-200 text-muted dark:border-slate-800'
        )}
      >
        {drag.dragId
          ? `Lepas ${draggedName ?? 'agent'} dari atasannya — jatuhkan di sini untuk menjadikannya tanpa atasan (root)`
          : 'Seret kartu agent ke kartu agent lain untuk mengubah atasannya, atau ke sini untuk melepas atasan. Di HP, pakai dropdown "Atasan" di form edit.'}
      </div>

      <div className="orgchart overflow-x-auto rounded-lg border bg-white p-4 dark:bg-slate-900">
        <div className="flex min-w-max justify-center gap-8">
          {tree.roots.map((root) => (
            <ul key={root.agent.id} className="orgchart-root">
              <OrgNode
                node={root}
                collapsed={collapsed}
                onToggle={toggle}
                onSelect={onSelect}
                onRequestDelete={onRequestDelete}
                drag={drag}
                onDragStart={(id) => setDrag({ dragId: id, dropTargetId: null, overUnassign: false })}
                onDragEnd={clearDrag}
                onDragOverNode={(e, id) => {
                  if (!drag.dragId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDrag((d) => (d.dropTargetId === id ? d : { ...d, dropTargetId: id, overUnassign: false }));
                }}
                onDragLeaveNode={() => setDrag((d) => ({ ...d, dropTargetId: null }))}
                onDropOnNode={handleDropOnNode}
              />
            </ul>
          ))}
        </div>
        <p className="mt-3 text-center text-xs text-muted">
          Klik kartu agent untuk mengubahnya. Seret kartu ke kartu lain untuk mengubah atasan;
          menu ⋮ di tiap kartu untuk Ubah / Hapus.
        </p>
      </div>

      {tree.orphans.length > 0 && (
        <div
          onDragOver={(e) => {
            if (!drag.dragId) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDrag((d) => (d.overUnassign ? d : { ...d, dropTargetId: null, overUnassign: true }));
          }}
          onDragLeave={() => setDrag((d) => ({ ...d, overUnassign: false }))}
          onDrop={handleDropUnassign}
          className={cn(
            'orgchart rounded-lg border p-4',
            drag.overUnassign
              ? 'border-brand bg-brand/10 dark:border-brand'
              : 'border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/30'
          )}
        >
          <h3 className="text-sm font-semibold text-ink">Tanpa atasan</h3>
          <p className="mt-0.5 text-xs text-muted">
            Agent ini melapor ke agent yang tidak ditemukan di kantor ini, jadi belum bisa
            ditempatkan di chart. Klik kartunya untuk memperbaiki atasannya — atau seret agent
            lain ke sini untuk melepas atasannya.
          </p>
          <div className="mt-2 flex min-w-max flex-wrap gap-8 overflow-x-auto">
            {tree.orphans.map((orphan) => (
              <ul key={orphan.agent.id} className="orgchart-root">
                <OrgNode
                  node={orphan}
                  collapsed={collapsed}
                  onToggle={toggle}
                  onSelect={onSelect}
                  onRequestDelete={onRequestDelete}
                  drag={drag}
                  onDragStart={(id) => setDrag({ dragId: id, dropTargetId: null, overUnassign: false })}
                  onDragEnd={clearDrag}
                  onDragOverNode={(e, id) => {
                    if (!drag.dragId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDrag((d) => (d.dropTargetId === id ? d : { ...d, dropTargetId: id, overUnassign: false }));
                  }}
                  onDragLeaveNode={() => setDrag((d) => ({ ...d, dropTargetId: null }))}
                  onDropOnNode={handleDropOnNode}
                />
              </ul>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
