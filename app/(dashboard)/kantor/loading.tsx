// Skeleton saat navigasi ke /kantor (2026-12-11 — peringan /kantor):
// halaman tidak lagi menampilkan halaman sebelumnya yang "menggantung"
// selagi bundle + data awal dimuat — skeleton ringan langsung tampil.
export default function KantorLoading() {
  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col gap-3 xl:gap-4" aria-busy="true" aria-label="Memuat Kantor Virtual">
      <div className="flex shrink-0 items-center gap-2">
        <div className="h-10 w-28 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
        <div className="h-10 w-32 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row xl:gap-4">
        <div className="min-h-[220px] flex-1 animate-pulse rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-900" />
        <div className="hidden min-h-0 w-[420px] shrink-0 animate-pulse rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-900 xl:block" />
      </div>
    </div>
  );
}
