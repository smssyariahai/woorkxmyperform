import { cachedPublic, publicReadRateLimit, PUBLIC_CACHE_TTL_MS } from '@/lib/public-cache';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { MASTER_BUSINESS_ENTITY_TYPES } from '@/lib/perusahaan/master-data-seed';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/master-data/entity-types — 24 bentuk badan usaha aktif
 * untuk form registrasi / perusahaan (Fase 1).
 * Tanpa auth (seperti /api/public/pricing). Fallback ke data seed bila
 * tabel belum termigrasi.
 */
export async function GET(req: Request) {
  const limited = await publicReadRateLimit(req);
  if (limited) return limited;
  try {
    try {
      const data = await cachedPublic('master-data:entity-types', PUBLIC_CACHE_TTL_MS, () => masterPrisma.masterBusinessEntityType.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { code: true, name: true, description: true, sortOrder: true },
      }));
      return apiOk(data);
    } catch (e) {
      console.warn('[master-data/entity-types] DB belum termigrasi, pakai data seed:', e);
      return apiOk(
        MASTER_BUSINESS_ENTITY_TYPES.map((t) => ({
          code: t.code,
          name: t.name,
          description: t.description,
          sortOrder: t.sortOrder,
        }))
      );
    }
  } catch {
    return apiErr('Gagal memuat bentuk badan usaha.', 500);
  }
}
