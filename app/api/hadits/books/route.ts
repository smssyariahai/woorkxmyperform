import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getHaditsBooks } from '@/lib/islami/hadits';

export const dynamic = 'force-dynamic';

/** GET /api/hadits/books — daftar 14 kitab hadits beserta metadata */
export async function GET() {
  try {
    const ctx = await requireAuth();
    // K-29: hadits mengikuti gerbang modul Islami (paket + level pengguna).
    await requireModularAccess(ctx, 'islami', 'READ');
    return apiOk({ books: getHaditsBooks() });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar kitab hadits.', 500);
  }
}
