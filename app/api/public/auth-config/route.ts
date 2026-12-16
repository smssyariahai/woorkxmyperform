import { apiOk } from '@/lib/utils';
import { isGoogleLoginEnabled, getTurnstileKeys } from '@/lib/system-settings';
import { publicReadRateLimit } from '@/lib/public-cache';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/auth-config — konfigurasi auth yang aman diekspos ke publik.
 * Hanya flag & site key (bukan secret). Dipakai halaman login/register
 * untuk menampilkan tombol Google dan widget Turnstile secara dinamis.
 */
export async function GET(req: Request) {
  const limited = await publicReadRateLimit(req);
  if (limited) return limited;
  const [googleEnabled, { siteKey }] = await Promise.all([
    isGoogleLoginEnabled(),
    getTurnstileKeys(),
  ]);
  const res = apiOk({ googleEnabled, turnstileSiteKey: siteKey || null });
  res.headers.set('Cache-Control', 'public, max-age=30');
  return res;
}
