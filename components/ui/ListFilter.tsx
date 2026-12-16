'use client';

// Bar filter ringkas ala "Tambah filter..." — satu komponen reusable untuk
// SEMUA halaman daftar (admin + modul tenant).
//
// Pola (sesuai referensi pengguna, Des 2026):
// - Satu bar "Tambah filter..." + tombol refresh (↻) untuk reset semua.
// - Klik bar -> menu dropdown berisi JENIS filter halaman itu, masing-masing
//   dengan chevron (submenu).
// - Klik satu jenis -> popup kecil berjudul nama jenisnya (input teks untuk
//   Pencarian, daftar checkbox untuk Status, dsb.) + tombol "Terapkan" dan
//   tombol tutup (×).
// - Filter yang sudah diterapkan tampil sebagai chip (× untuk menghapus satu
//   per satu); refresh mereset SEMUA filter.
//
// Komponen ini TIDAK menyimpan nilai filter — halaman pemilik yang menyimpan
// (state lokal / URL params / server-side, terserah halaman). Komponen hanya
// menyimpan draft sementara popup terbuka. Semantik filter (field, nilai,
// parameter URL) tetap milik halaman; komponen hanya mengganti TAMPILAN area
// filter. Pagination kembali ke halaman 1 tetap ditangani halaman di
// onApply/onRemove/onReset.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type ListFilterValue = string | string[] | { from: string; to: string };

export type ListFilterKindType =
  | 'search'
  | 'checkbox'
  | 'select'
  | 'date'
  | 'date-range';

export interface ListFilterOption {
  value: string;
  label: string;
}

export interface ListFilterKind {
  key: string;
  label: string;
  type: ListFilterKindType;
  /** Opsi untuk `checkbox` / `select`. */
  options?: ListFilterOption[];
  /** Placeholder input untuk `search`. */
  placeholder?: string;
  /** Nilai aktif saat ini. '' / [] / { from: '', to: '' } = tidak aktif. */
  value: ListFilterValue;
  /** Format tampilan chip; bila tidak diisi, komponen menghitung sendiri. */
  formatActive?: (value: ListFilterValue) => string | null;
}

export function isFilterActive(kind: ListFilterKind): boolean {
  const v = kind.value;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object' && v !== null) return !!(v.from || v.to);
  return typeof v === 'string' && v.trim() !== '';
}

/** Tampilan nilai aktif untuk chip + ringkasan di menu. */
export function formatFilterActive(kind: ListFilterKind): string | null {
  if (kind.formatActive) return kind.formatActive(kind.value);
  const v = kind.value;
  if (!isFilterActive(kind)) return null;
  if (typeof v === 'string') {
    if (kind.type === 'select' || kind.type === 'checkbox') {
      return kind.options?.find((o) => o.value === v)?.label ?? v;
    }
    return v.length > 24 ? `${v.slice(0, 24)}…` : v;
  }
  if (Array.isArray(v)) {
    if (v.length === 1) {
      return kind.options?.find((o) => o.value === v[0])?.label ?? v[0];
    }
    return `${v.length} dipilih`;
  }
  const from = v.from ? v.from : '…';
  const to = v.to ? v.to : '…';
  return `${from} – ${to}`;
}

function cloneValue(v: ListFilterValue): ListFilterValue {
  if (Array.isArray(v)) return [...v];
  if (typeof v === 'object' && v !== null) return { ...v };
  return v;
}

function emptyValue(type: ListFilterKindType): ListFilterValue {
  if (type === 'checkbox') return [];
  if (type === 'date-range') return { from: '', to: '' };
  return '';
}

const PANEL_WIDTH = 288;

export function ListFilter({
  kinds,
  onApply,
  onRemove,
  onReset,
  className,
}: {
  kinds: ListFilterKind[];
  onApply: (key: string, value: ListFilterValue) => void;
  onRemove: (key: string) => void;
  onReset: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<{ name: 'menu' } | { name: 'form'; kind: ListFilterKind }>({
    name: 'menu',
  });
  const [draft, setDraft] = useState<ListFilterValue>('');
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeKinds = kinds.filter(isFilterActive);
  const activeCount = activeKinds.length;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const height = view.name === 'menu' ? kinds.length * 37 + 12 : 320;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= height + 8
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    let left = rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - PANEL_WIDTH - 8));
    setPos({ top, left });
  }, [open, view, kinds.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = () => setOpen(false);
    const onResize = () => setOpen(false);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open ]);

  function openMenu() {
    setView({ name: 'menu' });
    setOpen(true);
  }

  function openForm(kind: ListFilterKind) {
    setDraft(cloneValue(kind.value));
    setView({ name: 'form', kind });
  }

  function close() {
    setOpen(false);
    setView({ name: 'menu' });
  }

  function apply() {
    if (view.name !== 'form') return;
    onApply(view.kind.key, draft);
    close();
  }

  const formKind = view.name === 'form' ? view.kind : null;

  return (
    <div className={cn('w-full', className)}>
      <div className="flex items-center gap-2">
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Tambah filter"
          onClick={(e) => {
            e.stopPropagation();
            if (open) close();
            else openMenu();
          }}
          className={cn(
            'input flex min-h-11 flex-1 items-center gap-2 text-left text-[13px] text-muted hover:border-brand/60',
            open && 'border-brand ring-2 ring-brand/15',
          )}
        >
          <Filter className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">Tambah filter…</span>
          {activeCount > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[12px] font-semibold text-white">
              {activeCount}
            </span>
          )}
          <ChevronDown className="h-4 w-4 shrink-0" />
        </button>
        <button
          type="button"
          onClick={onReset}
          disabled={activeCount === 0}
          title="Reset semua filter"
          aria-label="Reset semua filter"
          className="btn-ghost inline-flex h-11 w-11 shrink-0 items-center justify-center !px-0 !py-0 disabled:opacity-40"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>

      {activeKinds.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {activeKinds.map((kind) => (
            <span
              key={kind.key}
              className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full border border-line bg-brand-50 py-1 pl-3 pr-1.5 text-[12.5px] font-medium text-ink dark:bg-brand-900/20"
            >
              <span className="shrink-0 text-muted">{kind.label}:</span>
              <span className="truncate">{formatFilterActive(kind)}</span>
              <button
                type="button"
                onClick={() => onRemove(kind.key)}
                aria-label={`Hapus filter ${kind.label}`}
                className="ml-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white hover:text-ink dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[90]"
              onClick={close}
              aria-hidden="true"
            />
            <div
              role="dialog"
              aria-label={formKind ? formKind.label : 'Tambah filter'}
              className="fixed z-[100] overflow-hidden rounded-xl border border-line bg-white shadow-pop dark:bg-slate-900"
              style={{ top: pos.top, left: pos.left, width: PANEL_WIDTH }}
            >
              {view.name === 'menu' ? (
                <div className="py-1">
                  {kinds.map((kind) => {
                    const active = formatFilterActive(kind);
                    return (
                      <button
                        key={kind.key}
                        type="button"
                        onClick={() => openForm(kind)}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-medium text-ink transition hover:bg-brand-50 dark:hover:bg-brand-900/20"
                      >
                        <span className="flex-1 truncate">{kind.label}</span>
                        {active && (
                          <span className="max-w-[140px] truncate text-[12px] font-normal text-muted">
                            {active}
                          </span>
                        )}
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                formKind && (
                  <div>
                    <div className="flex items-center gap-1 border-b border-line px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setView({ name: 'menu' })}
                        aria-label="Kembali ke daftar filter"
                        className="inline-flex items-center justify-center rounded-md p-1 text-muted hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <h3 className="flex-1 truncate text-[14px] font-semibold text-ink">
                        {formKind.label}
                      </h3>
                      <button
                        type="button"
                        onClick={close}
                        aria-label="Tutup"
                        className="inline-flex items-center justify-center rounded-md p-1 text-muted hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="px-3 py-3">
                      {formKind.type === 'search' && (
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                          <input
                            autoFocus
                            value={typeof draft === 'string' ? draft : ''}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') apply();
                            }}
                            placeholder={formKind.placeholder ?? 'Cari…'}
                            className="input !py-1.5 !pl-9 text-[13px]"
                            aria-label={formKind.label}
                          />
                        </div>
                      )}
                      {formKind.type === 'checkbox' && (
                        <div className="max-h-64 space-y-0.5 overflow-auto pr-1">
                          {(formKind.options ?? []).length === 0 && (
                            <p className="py-2 text-[13px] text-muted">
                              Tidak ada pilihan.
                            </p>
                          )}
                          {(formKind.options ?? []).map((opt) => {
                            const checked =
                              Array.isArray(draft) && draft.includes(opt.value);
                            return (
                              <label
                                key={opt.value}
                                className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-[13px] text-ink hover:bg-brand-50 dark:hover:bg-brand-900/20"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const cur = Array.isArray(draft) ? draft : [];
                                    setDraft(
                                      checked
                                        ? cur.filter((v) => v !== opt.value)
                                        : [...cur, opt.value],
                                    );
                                  }}
                                />
                                <span className="truncate">{opt.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {formKind.type === 'select' && (
                        <div className="max-h-64 space-y-0.5 overflow-auto pr-1">
                          {(formKind.options ?? []).length === 0 && (
                            <p className="py-2 text-[13px] text-muted">
                              Tidak ada pilihan.
                            </p>
                          )}
                          {(formKind.options ?? []).map((opt) => {
                            const selected = draft === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setDraft(opt.value)}
                                aria-pressed={selected}
                                className={cn(
                                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition hover:bg-brand-50 dark:hover:bg-brand-900/20',
                                  selected
                                    ? 'font-semibold text-brand'
                                    : 'text-ink',
                                )}
                              >
                                <span
                                  className={cn(
                                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                                    selected
                                      ? 'border-brand bg-brand text-white'
                                      : 'border-line',
                                  )}
                                >
                                  {selected && (
                                    <span className="h-1.5 w-1.5 rounded-full bg-white" />
                                  )}
                                </span>
                                <span className="truncate">{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {formKind.type === 'date' && (
                        <input
                          type="date"
                          value={typeof draft === 'string' ? draft : ''}
                          onChange={(e) => setDraft(e.target.value)}
                          className="input !py-1.5 text-[13px]"
                          aria-label={formKind.label}
                        />
                      )}
                      {formKind.type === 'date-range' && (
                        <div className="space-y-2">
                          <label className="block text-[12.5px] text-muted">
                            Dari
                            <input
                              type="date"
                              value={
                                typeof draft === 'object' &&
                                draft !== null &&
                                !Array.isArray(draft)
                                  ? draft.from
                                  : ''
                              }
                              onChange={(e) =>
                                setDraft({
                                  from: e.target.value,
                                  to:
                                    typeof draft === 'object' &&
                                    draft !== null &&
                                    !Array.isArray(draft)
                                      ? draft.to
                                      : '',
                                })
                              }
                              className="input mt-1 !py-1.5 text-[13px]"
                              aria-label="Dari tanggal"
                            />
                          </label>
                          <label className="block text-[12.5px] text-muted">
                            s.d.
                            <input
                              type="date"
                              value={
                                typeof draft === 'object' &&
                                draft !== null &&
                                !Array.isArray(draft)
                                  ? draft.to
                                  : ''
                              }
                              onChange={(e) =>
                                setDraft({
                                  from:
                                    typeof draft === 'object' &&
                                    draft !== null &&
                                    !Array.isArray(draft)
                                      ? draft.from
                                      : '',
                                  to: e.target.value,
                                })
                              }
                              className="input mt-1 !py-1.5 text-[13px]"
                              aria-label="Sampai tanggal"
                            />
                          </label>
                        </div>
                      )}
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDraft(emptyValue(formKind.type));
                          }}
                          className="btn-ghost !py-1.5 text-[12.5px]"
                        >
                          Bersihkan
                        </button>
                        <button
                          type="button"
                          onClick={apply}
                          className="btn-primary !py-1.5 text-[13px]"
                        >
                          Terapkan
                        </button>
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
