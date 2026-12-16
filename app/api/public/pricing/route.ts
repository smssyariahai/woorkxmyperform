import { apiOk, apiErr } from '@/lib/utils';
import { getCatalogForRegistration } from '@/lib/pricing-catalog';
import { cachedPublic, publicReadRateLimit, PUBLIC_CACHE_TTL_MS, PUBLIC_CACHE_CONTROL } from '@/lib/public-cache';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/pricing — katalog paket untuk formulir pendaftaran.
 * Tanpa auth (dipakai /register sebelum login).
 */
export async function GET(req: Request) {
  const limited = await publicReadRateLimit(req);
  if (limited) return limited;
  try {
    // K-27: katalog di-cache 60 detik.
    const catalog = await cachedPublic('pricing', PUBLIC_CACHE_TTL_MS, getCatalogForRegistration);
    const res = apiOk(catalog);
    res.headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
    return res;
  } catch {
    return apiErr('Gagal memuat katalog paket.', 500);
  }
}
