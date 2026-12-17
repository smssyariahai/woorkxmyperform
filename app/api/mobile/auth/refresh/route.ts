import { apiOk, apiErr } from '@/lib/utils';
import { rotateRefreshToken } from '@/lib/mobile/service';
import { hitRateLimits } from '@/lib/auth-rate-limit';
import { getClientIpFromRequest } from '@/lib/client-ip';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/auth/refresh {refreshToken}
 * Rotasi: refresh lama mati seketika; reuse terdeteksi -> seluruh
 * keluarga token perangkat itu dicabut.
 */
export async function POST(req: Request) {
  try {
    const rl = await hitRateLimits([['mobile-refresh-ip', getClientIpFromRequest(req)]]);
    if (!rl.allowed) return apiErr('Terlalu banyak permintaan. Coba lagi nanti.', 429);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const pair = await rotateRefreshToken(String(body.refreshToken ?? ''));
    if (!pair) return apiErr('Sesi Anda telah berakhir. Silakan masuk kembali.', 401);
    return apiOk(pair);
  } catch (e) {
    console.error('[mobile/auth/refresh]', e);
    return apiErr('Gagal memperbarui sesi. Coba lagi nanti.', 500);
  }
}
