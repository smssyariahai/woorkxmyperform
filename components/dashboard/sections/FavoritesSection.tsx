import Link from 'next/link';
import { Star } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/primitives';
import { AllModulesSheet } from '@/components/dashboard/AllModulesSheet';
import { MODULE_ICONS } from '@/components/layout/module-icons';
import type { FavoriteModuleMenu } from '@/lib/sidebar-favorites';

/**
 * Seksi Modul Favorit — satu unit dalam layout Kustomisasi Dashboard v2.
 * Markup dipertahankan dari app/(dashboard)/dashboard/page.tsx, termasuk
 * batas HP (2026-12-09): di bawah `sm` (grid 4 kolom) hanya 7 tile favorit
 * pertama + tile "Semua Modul" (label 11,5px); favorit ke-8 dst.
 * disembunyikan dengan CSS saja.
 */
export function FavoritesSection({
  favorites,
  all,
}: {
  favorites: FavoriteModuleMenu[];
  all: FavoriteModuleMenu[];
}) {
  return (
    <Card className="!p-5">
      <div className="flex items-center gap-1.5 mb-4">
        <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
        <CardTitle>Modul Favorit</CardTitle>
      </div>
      {favorites.length === 0 && (
        <p className="mb-4 text-[13px] text-muted">
          Belum ada modul favorit. Atur lewat Pengaturan Modul Favorit di sidebar.
        </p>
      )}
      <div className="grid grid-cols-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
        {favorites.map((m, i) => {
          const Icon = MODULE_ICONS[m.key];
          return (
            <Link
              key={m.key}
              href={m.href}
              className={`flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-xl px-2 py-3.5 text-center transition-colors hover:bg-slate-100 active:bg-slate-200 dark:hover:bg-slate-800 dark:active:bg-slate-700${i >= 7 ? ' max-sm:hidden' : ''}`}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand dark:bg-brand-900/30">
                <Icon className="h-5 w-5" />
              </span>
              <span className="text-[12.5px] max-sm:text-[11.5px] font-medium leading-snug text-ink [overflow-wrap:anywhere]">{m.label}</span>
            </Link>
          );
        })}
        {/* Tile "Semua Modul" — tile terakhir di grid yang sama. */}
        <AllModulesSheet modules={all} />
      </div>
    </Card>
  );
}
