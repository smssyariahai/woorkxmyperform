import { apiOk, apiErr } from '@/lib/utils';
import { exchangeMobileAuthCode } from '@/lib/mobile/service';
import { hitRateLimits } from '@/lib/auth-rate-limit';
import { getClientIpFromRequest } from '@/lib/client-ip';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/auth/google/exchange {code}
 * Menukar kode sekali pakai dari deep link menjadi data yang sama
 * seperti login email.
 */
export async function POST(req: Request) {
  try {
    const rl = await hitRateLimits([['mobile-exchange-ip', getClientIpFromRequest(req)]]);
    if (!rl.allowed) return apiErr('Terlalu banyak permintaan. Coba lagi nanti.', 429);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const data = await exchangeMobileAuthCode(String(body.code ?? ''));
    if (!data) return apiErr('Kode login tidak sah atau sudah kedaluwarsa. Ulangi login Google.', 401);
    return apiOk(data);
  } catch (e) {
    console.error('[mobile/auth/google/exchange]', e);
    return apiErr('Gagal masuk dengan Google. Coba lagi nanti.', 500);
  }
}
