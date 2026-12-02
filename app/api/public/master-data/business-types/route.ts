import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { MASTER_BUSINESS_TYPES } from '@/lib/perusahaan/master-data-seed';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/master-data/business-types — jenis usaha aktif (UMKM /
 * BADAN_USAHA) untuk form registrasi / perusahaan (Fase 1).
 * Tanpa auth (seperti /api/public/pricing). Fallback ke data seed bila
 * tabel belum termigrasi.
 */
export async function GET() {
  try {
    try {
      const data = await masterPrisma.masterBusinessType.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { code: true, name: true, description: true, sortOrder: true },
      });
      return apiOk(data);
    } catch (e) {
      console.warn('[master-data/business-types] DB belum termigrasi, pakai data seed:', e);
      return apiOk(
        MASTER_BUSINESS_TYPES.map((t) => ({
          code: t.code,
          name: t.name,
          description: t.description,
          sortOrder: t.sortOrder,
        }))
      );
    }
  } catch {
    return apiErr('Gagal memuat jenis usaha.', 500);
  }
}
