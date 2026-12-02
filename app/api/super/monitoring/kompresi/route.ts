// GET /api/super/monitoring/kompresi — dashboard monitoring kompresi
// (data aktual dari DocumentProcessingJob + CompanyDocument semua tenant
// AKTIF). Guard PLATFORM_MASTER_DATA_VIEW.
// Bila belum ada job sama sekali, hasData=false — UI menampilkan
// "data belum tersedia", bukan angka karangan.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getCompressionStats } from '@/lib/super/compression-monitoring';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_MASTER_DATA_VIEW', req);
    const stats = await getCompressionStats();
    return apiOk(stats);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat statistik kompresi.', 500);
  }
}
