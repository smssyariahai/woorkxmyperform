import { Skeleton } from '@/components/ui/states';

/**
 * Skeleton dashboard (Fase 5 audit UI/UX): ditampilkan Next.js selama
 * halaman dashboard dimuat di server, menggantikan layar kosong.
 * Bentuknya meniru sapaan + kartu statistik + grafik agar tata letak
 * tidak melompat saat data tiba.
 */
export default function DashboardLoading() {
  return (
    <div className="space-y-6" role="status" aria-label="Memuat dashboard">
      <div className="space-y-2">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-40 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
      <Skeleton className="h-48 w-full" />
      <span className="sr-only">Memuat dashboard…</span>
    </div>
  );
}
