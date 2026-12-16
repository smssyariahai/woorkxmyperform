/**
 * Header penyajian file upload gambar (K-2, stored XSS via SVG).
 *
 * SVG adalah dokumen XML yang bisa membawa <script>. Bila dibuka
 * langsung (navigasi top-level) di origin woork.id, script itu jalan
 * dengan sesi korban. `Content-Security-Policy: sandbox` membuat
 * dokumen yang disajikan diperlakukan sebagai origin buram tanpa
 * kemampuan script, sehingga SVG hasil upload tidak bisa mengeksekusi
 * apa pun saat dibuka langsung — sementara pemakaian sebagai <img>
 * (logo/avatar/media di halaman) tetap tampil normal, karena script
 * di dalam <img> memang tidak pernah jalan.
 *
 * `X-Content-Type-Options: nosniff` untuk semua gambar upload agar
 * browser tidak menebak tipe lain dari isi file (mis. HTML yang
 * menyamar .png).
 */
export function uploadImageHeaders(ext: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext.toLowerCase() === '.svg') {
    headers['Content-Security-Policy'] = 'sandbox';
  }
  return headers;
}

/**
 * Magic bytes gambar raster yang diterima upload avatar/branding.
 * SVG sengaja TIDAK ada di sini: avatar & logo/cover kantor hanya
 * PNG/JPG/WEBP (K-2 — SVG ditolak, bukan disanitasi setengah).
 * Mengembalikan ekstensi kanonis dari isi file, atau null bila isi
 * tidak cocok dengan gambar raster mana pun yang diizinkan.
 */
export function sniffRasterImageExt(buf: Buffer): '.png' | '.jpg' | '.webp' | null {
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return '.png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return '.jpg';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  return null;
}

/**
 * K-22: magic bytes dokumen CV/sertifikat. Mengembalikan ekstensi
 * kanonis dari ISI file: PDF (%PDF-), DOC lama (OLE2 D0CF11E0),
 * DOCX (ZIP PK\x03\x04 — hanya diterima bila diklaim docx, karena
 * zip generik juga berawalan sama), JPG/PNG raster. null = tolak.
 */
export function sniffDocumentExt(
  buf: Buffer,
  claimedExt: string,
): '.pdf' | '.doc' | '.docx' | '.jpg' | '.png' | null {
  const claim = claimedExt.toLowerCase().replace(/^\./, '');
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return claim === 'pdf' ? '.pdf' : null;
  }
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  ) {
    return claim === 'doc' ? '.doc' : null;
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return claim === 'docx' ? '.docx' : null;
  }
  const raster = sniffRasterImageExt(buf);
  if (raster === '.jpg' && (claim === 'jpg' || claim === 'jpeg')) return '.jpg';
  if (raster === '.png' && claim === 'png') return '.png';
  return null;
}
