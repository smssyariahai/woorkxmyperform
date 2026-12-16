'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical, Minus, MoveVertical, Plus, RotateCcw, Star } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Modal } from '@/components/ui/modal';
import { MODULAR_MODULES, type ModularKey } from '@/lib/modular';
import { MODULE_ICONS } from '@/components/layout/module-icons';
import { resolveFavorites } from '@/lib/sidebar-favorites-order';

const LABELS = new Map<ModularKey, string>(MODULAR_MODULES.map((m) => [m.key, m.label]));

/**
 * Modal Pengaturan Modul Favorit Sidebar — dua kolom seperti referensi:
 * kiri daftar favorit (bernomor, bisa digeser urutannya dengan drag-and-drop,
 * tombol − untuk memindah ke Lainnya), kanan modul lainnya (tombol + untuk
 * menambah). Perubahan HANYA tersimpan saat "Simpan Favorit" diklik —
 * "Batal" membuang semua perubahan.
 */
export function SidebarFavoritesModal({
  open,
  onClose,
  favorites,
  allowed,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Array favorit tersimpan (null = belum pernah disimpan = semua diizinkan). */
  favorites: string[] | null;
  /** Modul yang diizinkan user ini (yang tampil di sidebar). */
  allowed: ModularKey[];
  /** Dipanggil setelah simpan berhasil (induk menutup modal + refresh). */
  onSaved: () => void;
}) {
  const [fav, setFav] = useState<ModularKey[]>([]);
  const [other, setOther] = useState<ModularKey[]>([]);
  const [reorderMode, setReorderMode] = useState(true);
  const [dragKey, setDragKey] = useState<ModularKey | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  // Muat ulang state tiap kali modal dibuka (buang perubahan yang batal).
  useEffect(() => {
    if (!open) return;
    const { favorites: f, others: o } = resolveFavorites(favorites, allowed);
    setFav(f);
    setOther(o);
    setReorderMode(true);
    setDragKey(null);
    setDropIndex(null);
  }, [open, favorites, allowed]);

  function moveToOther(key: ModularKey) {
    setFav((prev) => prev.filter((k) => k !== key));
    setOther((prev) => {
      if (prev.includes(key)) return prev;
      // Sisipkan kembali dalam urutan default (bukan asal tempel di akhir).
      const order = new Map(MODULAR_MODULES.map((m, i) => [m.key, i]));
      return [...prev, key].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
    });
  }

  function moveToFav(key: ModularKey) {
    setOther((prev) => prev.filter((k) => k !== key));
    setFav((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }

  /** Pindah urutan dengan ketukan (alternatif sentuh/keyboard untuk drag). */
  function moveBy(index: number, delta: -1 | 1) {
    setFav((prev) => {
      const target = index + delta;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function resetDefault() {
    const { favorites: f, others: o } = resolveFavorites(null, allowed);
    setFav(f);
    setOther(o);
  }

  function onDragStart(key: ModularKey) {
    if (!reorderMode) return;
    setDragKey(key);
  }

  function onDragOverList(e: React.DragEvent) {
    if (!reorderMode || !dragKey) return;
    e.preventDefault();
  }

  function onDragOverRow(e: React.DragEvent, index: number) {
    if (!reorderMode || !dragKey) return;
    e.preventDefault();
    setDropIndex(index);
  }

  function onDropRow(index: number) {
    if (!reorderMode || !dragKey) return;
    const from = fav.indexOf(dragKey);
    if (from === -1) return;
    const next = [...fav];
    next.splice(from, 1);
    next.splice(index > from ? index - 1 : index, 0, dragKey);
    setFav(next);
    setDragKey(null);
    setDropIndex(null);
  }

  function onDropEnd() {
    if (!reorderMode || !dragKey) return;
    // Dijatuhkan di area kosong daftar = pindah ke akhir.
    const from = fav.indexOf(dragKey);
    if (from !== -1 && from !== fav.length - 1) {
      const next = [...fav];
      next.splice(from, 1);
      next.push(dragKey);
      setFav(next);
    }
    setDragKey(null);
    setDropIndex(null);
  }

  async function save() {
    setSaving(true);
    try {
      const r = await fetch('/api/user/sidebar-favorites', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favoriteModuleKeys: fav }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menyimpan modul favorit.');
      toast.success('Modul favorit disimpan.');
      onSaved();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menyimpan modul favorit.');
    } finally {
      setSaving(false);
    }
  }

  function row(key: ModularKey, index: number | null, inFav: boolean) {
    const Icon = MODULE_ICONS[key] ?? Star;
    const label = LABELS.get(key) ?? key;
    return (
      <div
        key={key}
        draggable={inFav && reorderMode}
        onDragStart={() => onDragStart(key)}
        onDragEnd={() => {
          setDragKey(null);
          setDropIndex(null);
        }}
        onDragOver={inFav && index !== null ? (e) => onDragOverRow(e, index) : undefined}
        onDrop={inFav && index !== null ? () => onDropRow(index) : undefined}
        className={cn(
          'flex items-center gap-2 rounded-btn border px-2.5 py-2 bg-white dark:bg-slate-900',
          inFav && reorderMode && 'cursor-grab active:cursor-grabbing',
          inFav && dragKey === key && 'opacity-40',
          inFav && dropIndex === index && dragKey !== key && 'border-brand border-dashed'
        )}
      >
        {inFav ? (
          <span
            className={cn(
              'flex h-5 w-5 shrink-0 items-center justify-center rounded text-[12px] font-bold',
              reorderMode ? 'text-muted' : 'text-muted/50'
            )}
            title={reorderMode ? 'Seret untuk menggeser urutan' : 'Aktifkan "Geser urutan" untuk menggeser'}
          >
            <GripVertical className="h-4 w-4" />
          </span>
        ) : (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Icon className="h-4 w-4 text-muted" />
          </span>
        )}
        {inFav && (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[12px] font-bold text-brand dark:bg-brand-900/40">
            {(index ?? 0) + 1}
          </span>
        )}
        {inFav && <Icon className="h-4 w-4 shrink-0 text-brand" />}
        <span className="flex-1 min-w-0 truncate text-[13px] font-medium text-ink">{label}</span>
        {inFav && reorderMode && index !== null && (
          <span className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => moveBy(index, -1)}
              disabled={index === 0}
              aria-label={`Naikkan ${label}`}
              title="Naikkan urutan"
              className="flex h-11 w-9 items-center justify-center rounded-md text-muted hover:bg-slate-100 hover:text-ink disabled:opacity-30 dark:hover:bg-slate-800"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => moveBy(index, 1)}
              disabled={index === fav.length - 1}
              aria-label={`Turunkan ${label}`}
              title="Turunkan urutan"
              className="flex h-11 w-9 items-center justify-center rounded-md text-muted hover:bg-slate-100 hover:text-ink disabled:opacity-30 dark:hover:bg-slate-800"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          </span>
        )}
        {inFav ? (
          <button
            type="button"
            onClick={() => moveToOther(key)}
            aria-label={`Hapus ${label} dari favorit`}
            title="Hapus dari favorit"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:hover:bg-red-900/50"
          >
            <Minus className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => moveToFav(key)}
            aria-label={`Tambah ${label} ke favorit`}
            title="Tambah ke favorit"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:hover:bg-emerald-900/50"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="Pengaturan Modul Favorit Sidebar" wide>
      <div className="grid gap-4 md:grid-cols-2">
        {/* Kolom kiri: favorit */}
        <section className="rounded-btn border border-line bg-canvas p-3">
          <div className="flex items-center justify-between gap-2 px-1 pb-2">
            <h3 className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-ink">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              Modul Favorit ({fav.length})
            </h3>
            <button
              type="button"
              onClick={() => setReorderMode((v) => !v)}
              aria-pressed={reorderMode}
              title={reorderMode ? 'Matikan mode geser urutan' : 'Nyalakan mode geser urutan'}
              className={cn(
                'flex min-h-11 items-center gap-1 rounded-full border px-3 py-2 text-[12px] font-semibold transition-colors',
                reorderMode
                  ? 'border-brand/40 bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100'
                  : 'border-line bg-white text-muted hover:text-ink dark:bg-slate-900'
              )}
            >
              <MoveVertical className="h-3.5 w-3.5" />
              Geser urutan
            </button>
          </div>
          <div
            className="space-y-1.5"
            onDragOver={onDragOverList}
            onDrop={onDropEnd}
          >
            {fav.length === 0 && (
              <div className="rounded-btn border border-dashed border-line px-3 py-6 text-center">
                <p className="text-[13px] font-medium text-ink">Belum ada modul favorit</p>
                <p className="mt-1 text-[12px] text-muted">Klik (+) pada Modul Lainnya untuk menambah.</p>
              </div>
            )}
            {fav.map((key, i) => row(key, i, true))}
          </div>
          {fav.length > 0 && (
            <p className="px-1 pt-2 text-[12.5px] text-muted">
              {reorderMode
                ? 'Seret baris dengan gagang ⋮⋮, atau ketuk tombol panah naik/turun pada tiap baris.'
                : 'Mode geser urutan mati — nyalakan "Geser urutan" untuk menyusun ulang.'}
            </p>
          )}
        </section>

        {/* Kolom kanan: lainnya */}
        <section className="rounded-btn border border-line bg-canvas p-3">
          <div className="flex items-center justify-between gap-2 px-1 pb-2">
            <h3 className="text-[12px] font-bold uppercase tracking-wider text-ink">
              Modul Lainnya ({other.length})
            </h3>
            <span className="text-[12px] text-muted">Klik (+) untuk menambah</span>
          </div>
          <div className="space-y-1.5">
            {other.length === 0 && (
              <div className="rounded-btn border border-dashed border-line px-3 py-6 text-center">
                <Check className="mx-auto h-5 w-5 text-emerald-500" />
                <p className="mt-2 text-[13px] font-medium text-ink">Semua modul telah di Favorit</p>
                <p className="mt-1 text-[12px] text-muted">
                  Seluruh modul yang diizinkan sudah ada di daftar menu.
                </p>
              </div>
            )}
            {other.map((key) => row(key, null, false))}
          </div>
        </section>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={resetDefault} className="btn-ghost" disabled={saving}>
          <RotateCcw className="h-4 w-4" /> Reset Default
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="btn-secondary" disabled={saving}>
            Batal
          </button>
          <button type="button" onClick={save} className="btn-primary" disabled={saving}>
            {saving ? 'Menyimpan…' : 'Simpan Favorit'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
