/**
 * Sanitasi callbackUrl pasca-login (K-10, open redirect).
 *
 * Hanya path internal yang diterima: harus diawali tepat satu `/`
 * (bukan `//` protocol-relative, bukan `/\` yang dinormalisasi browser
 * menjadi `//`), tanpa karakter kontrol/whitespace, dan tidak boleh
 * mengandung skema (`javascript:`, `https:`, dst). Nilai lain apa pun
 * jatuh ke fallback yang ditentukan pemanggil.
 *
 * Fungsi murni agar bisa dipakai di client component (LoginForm) maupun
 * callback redirect NextAuth di server.
 */
export function safeCallbackUrl(
  raw: string | null | undefined,
  fallback: string,
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const url = raw.trim();
  if (!url.startsWith('/')) return fallback;
  if (url.startsWith('//') || url.startsWith('/\\')) return fallback;
  // Karakter kontrol / whitespace di dalam URL bisa dipakai menyamarkan
  // skema atau host (mis. "/\n/evil.com"); path internal sah tidak
  // membutuhkannya (query ter-encode memakai %20).
  if (/[\s\u0000-\u001f\u007f\\]/.test(url)) return fallback;
  return url;
}

/**
 * Varian untuk callback `redirect` NextAuth: URL absolut se-origin
 * (yang dihasilkan NextAuth sendiri) diterima dengan mengambil
 * path+query-nya; URL absolut beda origin ditolak ke baseUrl.
 */
export function safeAuthRedirect(url: string, baseUrl: string): string {
  if (url.startsWith('/')) return `${baseUrl}${safeCallbackUrl(url, '/dashboard')}`;
  try {
    const parsed = new URL(url);
    const base = new URL(baseUrl);
    if (parsed.origin === base.origin) {
      return `${baseUrl}${safeCallbackUrl(parsed.pathname + parsed.search, '/dashboard')}`;
    }
  } catch {
    // jatuh ke baseUrl di bawah
  }
  return baseUrl;
}
