'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { LayoutGrid, Search, Star, X } from 'lucide-react';
import { MODULE_ICONS } from '@/components/layout/module-icons';
import type { FavoriteModuleMenu } from '@/lib/sidebar-favorites';

/**
 * Tile + menu "Semua Modul" di halaman /dashboard.
 * Pemicunya satu tile di ujung grid Modul Favorit — bentuknya sama persis
 * dengan tile modul favorit (ikon di kotak membulat + label di bawah),
 * dengan badge kecil jumlah modul di sudut tile. Ketuk membuka sheet/modal.
 * HP: bottom sheet yang geser dari bawah (gagang + tombol tutup + ketuk
 * backdrop untuk menutup); desktop (sm ke atas): modal tengah. Isi: grid
 * semua modul yang terlihat user ini + kolom pencarian berdasarkan nama.
 * Target ketuk mengikuti pedoman mobile (min. ~44px) dan label panjang
 * boleh membungkus dua baris supaya tidak terpotong.
 */
export function AllModulesSheet({ modules }: { modules: FavoriteModuleMenu[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const fn = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', fn);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', fn);
      document.body.style.overflow = '';
    };
  }, [open ]);

  // Bersihkan pencarian tiap kali sheet ditutup, supaya dibuka berikutnya
  // selalu menampilkan daftar lengkap.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return modules;
    return modules.filter((m) => m.label.toLowerCase().includes(q));
  }, [modules, query]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Semua Modul (${modules.length} modul)`}
        className="relative flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-xl px-2 py-3.5 text-center transition-colors hover:bg-slate-100 active:bg-slate-200 dark:hover:bg-slate-800 dark:active:bg-slate-700"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand dark:bg-brand-900/30">
          <LayoutGrid className="h-5 w-5" />
        </span>
        <span className="text-[12.5px] font-medium leading-snug text-ink [overflow-wrap:anywhere]">
          Semua Modul
        </span>
        <span
          aria-hidden
          className="absolute right-2 top-2 rounded-full bg-brand-50 px-1.5 py-px text-[11px] font-bold leading-tight text-brand dark:bg-brand-900/30"
        >
          {modules.length}
        </span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Semua Modul">
          <div
            className="absolute inset-0 bg-brand-900/45 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setOpen(false)}
          />
          <div className="pointer-events-none absolute inset-0 flex items-end justify-center sm:items-center sm:p-4">
            <div className="pointer-events-auto flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-pop animate-sheet-up dark:bg-slate-900 sm:rounded-2xl">
              {/* Gagang sheet (HP saja) */}
              <div className="mx-auto mt-2.5 h-1.5 w-12 shrink-0 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" aria-hidden />
              <div className="flex items-center gap-2 px-5 pb-2 pt-3 sm:px-6 sm:pt-5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand dark:bg-brand-900/30">
                  <LayoutGrid className="h-5 w-5" />
                </span>
                <h2 className="flex-1 text-[16px] font-semibold text-ink">Semua Modul</h2>
                <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-[12px] font-bold text-brand dark:bg-brand-900/30">
                  {modules.length}
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Tutup"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="px-5 pb-3 sm:px-6">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari modul…"
                    aria-label="Cari modul"
                    className="h-11 w-full rounded-xl border border-line bg-canvas pl-10 pr-9 text-[14px] text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Bersihkan pencarian"
                      className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
                {filtered.length === 0 ? (
                  <p className="py-10 text-center text-[13.5px] text-muted">
                    Tidak ada modul yang cocok dengan “{query.trim()}”.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {filtered.map((m) => {
                      const Icon = MODULE_ICONS[m.key] ?? Star;
                      return (
                        <Link
                          key={m.key}
                          href={m.href}
                          className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors hover:bg-slate-100 active:bg-slate-200 dark:hover:bg-slate-800 dark:active:bg-slate-700"
                        >
                          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand dark:bg-brand-900/30">
                            <Icon className="h-5 w-5" />
                          </span>
                          <span className="text-[12.5px] font-medium leading-snug text-ink [overflow-wrap:anywhere]">
                            {m.label}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
