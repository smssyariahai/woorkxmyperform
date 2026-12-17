/* WOORK service worker — minimal & aman.
 *
 * Tujuan satu-satunya: memenuhi syarat installable PWA/TWA.
 * TIDAK meng-cache halaman, API, atau data terautentikasi apa pun:
 * semua request diteruskan ke jaringan apa adanya (network-only).
 * Jangan tambahkan cache di sini tanpa peninjauan keamanan — WOORK
 * memuat data tenant dan sesi login yang tidak boleh tersimpan di
 * cache service worker.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Network-only: biarkan browser mengambil dari jaringan seperti biasa.
});
