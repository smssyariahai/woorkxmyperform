// K-23 (Fase 4 audit): allowlist skema href dari data pengguna.
// Izinkan https/http, mailto, tel, anchor (#), dan path relatif
// (/, ./, ../, tanpa //). Skema lain (javascript:, data:, vbscript:,
// file:, blob:) dan kontrol/whitespace terselubung ditolak -> '#'.
// Tanpa dependensi, aman dipakai client + server.
export function safeHref(raw: unknown, fallback = '#'): string {
  if (typeof raw !== 'string') return fallback;
  // Buang karakter kontrol + whitespace di mana pun sebelum skema:
  // "java\tscript:" adalah trik klasik melewati cek awalan.
  const cleaned = raw.replace(/[\u0000-\u0020\u007f]/g, '');
  if (!cleaned) return fallback;
  if (cleaned.startsWith('#')) return cleaned;
  if (cleaned.startsWith('//') || cleaned.startsWith('/\\')) return fallback;
  if (cleaned.startsWith('/') || cleaned.startsWith('./') || cleaned.startsWith('../')) {
    return cleaned;
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned);
  if (!scheme) {
    // Relatif tanpa awalan (mis. "lowongan/123") — tolak backslash.
    return cleaned.includes('\\') ? fallback : cleaned;
  }
  const s = scheme[1].toLowerCase();
  if (s === 'https' || s === 'http' || s === 'mailto' || s === 'tel') return cleaned;
  return fallback;
}

/** Khusus tautan meeting: hanya https (atau http) absolut. */
export function isSafeMeetingLink(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return true; // kosong = tidak ada tautan
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
