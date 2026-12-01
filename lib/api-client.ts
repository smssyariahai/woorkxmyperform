// Helper fetch API WOORK — implementasi kanonis apiJson (LANGKAH 8 Fase 1).
//
// SATU-SATUNYA definisi apiJson KANONIS di repo (perilaku: unwrap
// { success, data }, throw bila status tidak OK atau success === false).
// Modul lain yang dulu menduplikasi helper ini (lib/calendar/client.ts,
// components/perusahaan/PerusahaanClient.tsx) kini me-re-export dari sini
// supaya import lama tetap berfungsi tanpa mengubah perilaku.
//
// CATATAN: 15 modul lain masih punya apiJson lokal sendiri — SENGAJA tidak
// disatukan karena perilakunya BERBEDA dari kanonis (lihat LANGKAH 8 Fase 1):
// - tanpa cek success === false: tal-tim-saya/page.tsx,
//   tal-tim-saya/pengaturan/page.tsx, tal/kalender-kerja/page.tsx,
//   TalAdminDatabaseTab.tsx, meet/client.ts, hr/client.ts, tal/client.ts,
//   koperasi/client.ts, tiket/client.ts, earsip/client.ts
//   (juga pesan fallback 'Permintaan ${path} gagal (N)' + ada yang
//   mendahulukan body.error).
// - AdminPengumumanClient.tsx: cek success ada, tapi fallback pesannya
//   'Permintaan ${path} gagal (N)', bukan 'Gagal memuat data (N)'.
// - quranBookmarks.ts & emas/client.ts: mengembalikan body UTUH (tanpa
//   unwrap .data); pemanggilnya membaca body.data sendiri.
// - pengumuman/client.ts: mengembalikan body.data SAJA (undefined bila
//   tidak ada data, bukan fallback ke body).
// - prayerSoundService.ts: sama sekali lain (menempelkan .status di Error,
//   mengembalikan res.json() mentah).
// Jangan satukan varian di atas tanpa mengubah pemanggilnya.
//
// Perilaku (identik dengan kedua implementasi lama):
// - fetch lalu parse JSON; bila body bukan JSON, anggap {}.
// - throw Error bila status HTTP tidak OK ATAU body.success === false,
//   dengan pesan body.message bila ada, fallback 'Gagal memuat data (N).'.
// - bila sukses, kembalikan body.data bila ada, bila tidak seluruh body.

export async function apiJson<T>(input: string, init?: RequestInit): Promise<T> {
  const r = await fetch(input, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.success === false) {
    throw new Error(body.message || `Gagal memuat data (${r.status}).`);
  }
  return (body.data ?? body) as T;
}
