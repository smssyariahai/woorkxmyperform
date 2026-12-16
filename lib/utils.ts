export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function maskPhone(phone?: string | null): string {
  const d = String(phone ?? '').replace(/\D/g, '');
  if (d.length < 8) return d || '-';
  return d.slice(0, 4) + '*****' + d.slice(-3);
}

export function timeAgo(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const days = Math.floor(h / 24);
  if (days === 1) return 'kemarin';
  if (days < 30) return `${days} hari lalu`;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60);
}

export function apiOk<T>(data: T, status = 200) {
  return Response.json({ success: true, data }, { status });
}

/**
 * K-28 (Fase 4 audit): pesan error internal tidak boleh sampai ke
 * client. Banyak route meneruskan `e.message` apa adanya (115 route
 * saat audit) — pesan Prisma/SQL/jaringan/path server bocor lewat
 * sana. Sanitasi terpusat di sini: pesan yang mengandung penanda
 * internal diganti generik (detail dicatat di log server), pesan
 * domain berbahasa manusia yang sudah ditulis untuk pengguna
 * diteruskan apa adanya.
 */
const INTERNAL_ERROR_MARKERS =
  /prisma|invocation|unique constraint|foreign key|relation .* does not exist|column .* does not exist|table .* does not exist|database .* does not exist|authentication failed against database|can'?t reach database|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EACCES|ENOENT|EPIPE|fetch failed|socket hang up|certificate|self[- ]signed|TypeError|ReferenceError|RangeError|SyntaxError|Cannot read propert|Cannot destructure|is not a function|is not defined|undefined is not|null is not|Unexpected token|Unexpected end of JSON|node_modules|\/home\/|\/usr\/|C:\\|postgresql:\/\/|postgres:\/\/|password authentication|permission denied for|deadlock|serialization failure|P\d{4}\b|at [\w$.]+ \(|\bSQL\b|queryRaw|executeRaw/i;

export function sanitizeApiErrorMessage(message: string, status: number): string {
  const msg = String(message ?? '').trim();
  const generic =
    status >= 500
      ? 'Terjadi kesalahan di server. Coba lagi nanti.'
      : 'Permintaan tidak dapat diproses.';
  if (!msg) return generic;
  if (msg.length > 400 || INTERNAL_ERROR_MARKERS.test(msg)) {
    if (typeof window === 'undefined') {
      console.error(`[apiErr ${status}] pesan internal disanitasi:`, msg.slice(0, 500));
    }
    return generic;
  }
  return msg;
}

export function apiErr(message: string, status = 400, errors: unknown = []) {
  return Response.json(
    { success: false, message: sanitizeApiErrorMessage(message, status), errors },
    { status },
  );
}
