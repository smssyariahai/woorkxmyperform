import { apiOk, apiErr } from '@/lib/utils';
import { getClientIpFromRequest } from '@/lib/client-ip';
import { hitRateLimits } from '@/lib/auth-rate-limit';
import { completeCompanyRegistration } from '@/lib/tenant/email-verification';

export const dynamic = 'force-dynamic';

/**
 * POST /api/public/verify-email { token } — selesaikan verifikasi
 * email pendaftaran Jalur A (K-5). Provisioning database tenant baru
 * dimulai di sini, sesudah email terbukti milik pendaftar.
 * POST (bukan GET) agar pemindai email tidak mengonsumsi token.
 */
export async function POST(req: Request) {
  try {
    const rl = await hitRateLimits([
      ['verify-email-ip', getClientIpFromRequest(req)],
    ]);
    if (!rl.allowed) {
      return apiErr('Terlalu banyak percobaan. Coba lagi nanti.', 429);
    }
    const body = (await req.json().catch(() => ({}))) as { token?: unknown };
    const token = typeof body.token === 'string' ? body.token : '';
    const result = await completeCompanyRegistration(token);
    if (!result.ok) {
      return apiErr(result.message, result.reason === 'quota' ? 429 : 400);
    }
    return apiOk({ tenantCode: result.tenantCode });
  } catch (e) {
    console.error('[public/verify-email] gagal:', e);
    return apiErr('Verifikasi gagal. Silakan coba lagi.', 500);
  }
}
