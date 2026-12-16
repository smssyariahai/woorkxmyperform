import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getHaditsStats } from '@/lib/islami/hadits';

export const dynamic = 'force-dynamic';

/** GET /api/hadits/stats — statistik kitab & grup hadits */
export async function GET() {
  try {
    const ctx = await requireAuth();
    // K-29: hadits mengikuti gerbang modul Islami (paket + level pengguna).
    await requireModularAccess(ctx, 'islami', 'READ');
    return apiOk(getHaditsStats());
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat statistik hadits.', 500);
  }
}
