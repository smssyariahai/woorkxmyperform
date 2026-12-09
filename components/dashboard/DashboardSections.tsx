'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, GripVertical, MoveVertical } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  DASHBOARD_REORDER_EVENT,
  DASHBOARD_SECTION_LABELS,
  findMatchingPreset,
  type DashboardLayout,
  type DashboardSectionId,
  type DashboardSectionState,
} from '@/lib/dashboard-presets';

/**
 * Wrapper client untuk seksi-seksi /dashboard (Fase 2 — Mode Atur Posisi).
 *
 * Halaman /dashboard tetap server-rendered: page.tsx merender tiap seksi
 * jadi node lalu melemparnya ke sini sebagai props `{ id, node }`. Wrapper
 * ini hanya mengatur URUTAN + mode susun di client:
 * - Mode normal: seksi tampil dalam urutan layout tersimpan.
 * - Mode Atur Posisi (diaktifkan tombol "Mode Atur Posisi" di modal
 *   Kustomisasi lewat event DASHBOARD_REORDER_EVENT): tiap seksi tampil
 *   dengan gagang geser + tombol ↑↓. Di desktop seksi bisa di-drag langsung
 *   (HTML5 DnD, pola SidebarFavoritesModal — drag hanya dimulai dari
 *   gagang, supaya tautan/tombol di dalam seksi tetap bisa diklik);
 *   di HP HTML5 DnD tidak bekerja di layar sentuh, jadi hanya tombol ↑↓.
 * - Perubahan urutan disimpan saat "Simpan posisi" diklik; "Batal"
 *   membuang perubahan dan kembali ke layout tersimpan.
 *
 * Mode ini HANYA menggeser SEKSI — bukan tile favorit di dalam grid
 * (keputusan mengikat Fase 2). Seksi tersembunyi tidak tampil di mode ini;
 * urutan relatifnya dipertahankan (susunan tampil digeser di antara
 * "slot" seksi tampil saja). Bila susunan hasil geser sama persis dengan
 * preset bawaan, simpan presetId preset itu (findMatchingPreset),
 * bukan 'custom'.
 */
export function DashboardSections({
  initialLayout,
  sections,
}: {
  /** Layout tersimpan dari server (NULL di page sudah jadi defaultLayout). */
  initialLayout: DashboardLayout;
  /** Node seksi yang sudah dirender server; yang null (mis. favorit tanpa
   *  menu) tidak disertakan page. */
  sections: Array<{ id: DashboardSectionId; node: ReactNode }>;
}) {
  const router = useRouter();
  const [layout, setLayout] = useState<DashboardSectionState[]>(initialLayout.sections);
  const [reorderMode, setReorderMode] = useState(false);
  const [dragId, setDragId] = useState<DashboardSectionId | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const nodes = useMemo(() => new Map(sections.map((s) => [s.id, s.node])), [sections]);

  // Sinkron saat server me-render ulang dengan layout baru (setelah simpan
  // + router.refresh()). Selama mode susun tidak ada render server, jadi
  // state lokal tidak tertimpa di tengah penyusunan.
  useEffect(() => {
    setLayout(initialLayout.sections);
  }, [initialLayout]);

  // Tombol "Mode Atur Posisi" di modal Kustomisasi memicu event ini.
  useEffect(() => {
    const enter = () => setReorderMode(true);
    window.addEventListener(DASHBOARD_REORDER_EVENT, enter);
    return () => window.removeEventListener(DASHBOARD_REORDER_EVENT, enter);
  }, []);

  /** Seksi tampil yang punya node, dalam urutan layout. */
  const visible = layout.filter((s) => s.visible && nodes.has(s.id));

  /** Geser seksi tampil `id` sebanyak `dir` langkah di antara seksi tampil
   *  (slot seksi tersembunyi tidak ikut bergeser). */
  function move(id: DashboardSectionId, dir: -1 | 1) {
    setLayout((prev) => reorderVisible(prev, prev.findIndex((s) => s.id === id), dir));
  }

  /** Susun ulang: pindahkan item tampil di posisi `from` ke posisi `to`
   *  (indeks di antara seksi TAMPIL), seksi tersembunyi tetap di slotnya. */
  function reorderVisible(
    prev: DashboardSectionState[],
    fromArrayIndex: number,
    dirOrTo: number,
    isDrop = false
  ): DashboardSectionState[] {
    const slots = prev.map((s, i) => (s.visible ? i : -1)).filter((i) => i >= 0);
    const vis = slots.map((i) => prev[i]);
    const from = vis.findIndex((s) => s.id === prev[fromArrayIndex]?.id);
    if (from < 0) return prev;
    const to = isDrop ? dirOrTo : from + dirOrTo;
    if (to < 0 || to >= vis.length || to === from) return prev;
    const [moved] = vis.splice(from, 1);
    vis.splice(to, 0, moved);
    const next = [...prev];
    slots.forEach((slot, k) => {
      next[slot] = vis[k];
    });
    return next;
  }

  function onDragStart(e: React.DragEvent, id: DashboardSectionId) {
    // Drag hanya dari gagang — klik/tautan di dalam seksi tetap normal.
    const target = e.target as HTMLElement;
    if (!target.closest('[data-drag-handle]')) {
      e.preventDefault();
      return;
    }
    setDragId(id);
  }

  function onDropRow(visibleIndex: number) {
    if (!dragId) return;
    setLayout((prev) => {
      const from = prev.findIndex((s) => s.id === dragId);
      // Indeks drop dihitung dari daftar tampil; sesuaikan bila item
      // dipindah ke bawah (item asal sudah dikeluarkan dulu).
      const vis = prev.filter((s) => s.visible);
      const fromVis = vis.findIndex((s) => s.id === dragId);
      const toVis = visibleIndex > fromVis ? visibleIndex - 1 : visibleIndex;
      return reorderVisible(prev, from, toVis, true);
    });
    setDragId(null);
    setDropIndex(null);
  }

  function onDropEnd() {
    if (!dragId) return;
    // Dijatuhkan di area kosong daftar = pindah ke akhir.
    setLayout((prev) => {
      const from = prev.findIndex((s) => s.id === dragId);
      const vis = prev.filter((s) => s.visible);
      return reorderVisible(prev, from, vis.length - 1, true);
    });
    setDragId(null);
    setDropIndex(null);
  }

  function cancel() {
    setLayout(initialLayout.sections);
    setDragId(null);
    setDropIndex(null);
    setReorderMode(false);
  }

  async function savePosition() {
    if (saving) return;
    setSaving(true);
    try {
      const matched = findMatchingPreset(layout);
      const body = matched ? { presetId: matched } : { sections: layout };
      const r = await fetch('/api/user/dashboard-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menyimpan posisi seksi.');
      toast.success('Posisi seksi disimpan.');
      setReorderMode(false);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menyimpan posisi seksi.');
    } finally {
      setSaving(false);
    }
  }

  if (!reorderMode) {
    return (
      <>
        {visible.map((s) => (
          <div key={s.id}>{nodes.get(s.id)}</div>
        ))}
      </>
    );
  }

  return (
    <div onDragOver={(e) => e.preventDefault()} onDrop={onDropEnd}>
      {/* Bilah mode susun */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-btn border border-brand/40 bg-brand-50 px-3.5 py-3 dark:bg-brand-900/30">
        <MoveVertical className="h-4 w-4 shrink-0 text-brand" />
        <p className="min-w-0 flex-1 text-[13px] font-medium text-ink">
          Mode Atur Posisi aktif — seret seksi dengan gagang ⋮⋮ (desktop) atau
          pakai tombol ↑ ↓. Seksi tersembunyi tidak tampil di sini.
        </p>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={cancel} className="btn-secondary" disabled={saving}>
            Batal
          </button>
          <button type="button" onClick={savePosition} className="btn-primary" disabled={saving}>
            {saving ? 'Menyimpan…' : 'Simpan posisi'}
          </button>
        </div>
      </div>

      {visible.map((s, i) => (
        <div
          key={s.id}
          draggable
          onDragStart={(e) => onDragStart(e, s.id)}
          onDragEnd={() => {
            setDragId(null);
            setDropIndex(null);
          }}
          onDragOver={(e) => {
            if (!dragId) return;
            e.preventDefault();
            setDropIndex(i);
          }}
          onDrop={() => onDropRow(i)}
          className={cn(
            'mb-6 rounded-btn border-2 border-dashed border-line bg-white/60 p-2 dark:bg-slate-900/60',
            dragId === s.id && 'opacity-40',
            dropIndex === i && dragId !== null && dragId !== s.id && 'border-brand'
          )}
        >
          {/* Bilah kendali seksi */}
          <div className="mb-2 flex items-center gap-1.5 px-1 pt-1">
            <span
              data-drag-handle
              title="Seret untuk menggeser urutan (desktop)"
              className="flex h-7 w-7 shrink-0 cursor-grab items-center justify-center rounded-md text-muted hover:bg-canvas active:cursor-grabbing"
            >
              <GripVertical className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
              {i + 1}. {DASHBOARD_SECTION_LABELS[s.id]}
            </span>
            <button
              type="button"
              onClick={() => move(s.id, -1)}
              disabled={i === 0}
              aria-label={`Pindah ${DASHBOARD_SECTION_LABELS[s.id]} ke atas`}
              title="Pindah ke atas"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-white text-ink hover:border-brand/40 disabled:opacity-40 dark:bg-slate-900"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => move(s.id, 1)}
              disabled={i === visible.length - 1}
              aria-label={`Pindah ${DASHBOARD_SECTION_LABELS[s.id]} ke bawah`}
              title="Pindah ke bawah"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-white text-ink hover:border-brand/40 disabled:opacity-40 dark:bg-slate-900"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
          {nodes.get(s.id)}
        </div>
      ))}
    </div>
  );
}
