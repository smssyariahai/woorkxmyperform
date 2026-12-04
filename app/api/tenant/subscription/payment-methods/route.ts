import { auth } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveOwnSubscription } from '@/lib/tenant/subscription-lifecycle';
import { getSayaBayarConfig } from '@/lib/sayabayar';

export const dynamic = 'force-dynamic';

/** GET /api/tenant/subscription/payment-methods — apakah tombol QRIS
 *  ditampilkan di /langganan & /upgrade. API key TIDAK PERNAH keluar
 *  dari route ini; qrisEnabled = toggle Master ON dan key terisi. */
export async function GET() {
  try {
    const session = await auth();
    const u = session?.user as any;
    if (!u?.id && !u?.email) {
      return apiErr('Belum login. Silakan masuk kembali.', 401);
    }
    const own = await resolveOwnSubscription({ id: u.id, email: u.email });
    if (!own) {
      return apiErr('Tenant tidak ditemukan.', 404);
    }
    const cfg = await getSayaBayarConfig();
    return apiOk({ qrisEnabled: cfg.qrisEnabled, isOwner: own.isOwner });
  } catch {
    return apiErr('Gagal memuat metode pembayaran.', 500);
  }
}
