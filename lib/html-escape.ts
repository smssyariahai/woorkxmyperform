// K-20 (Fase 4 audit): escape teks data pengguna sebelum masuk
// dokumen cetak document.write same-origin (TAL/emas). Tanpa ini
// judul tugas/nama berisi markup menjalankan script di origin WOORK.
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
