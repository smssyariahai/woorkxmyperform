import { apiOk, apiErr } from '@/lib/utils';
import { authorizeCredentials, clearLoginRateLimit, WrongDoorError } from '@/lib/auth-core';
import { issueMobileTokens } from '@/lib/mobile/service';
import { getClientIpFromRequest } from '@/lib/client-ip';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/auth/login {email, password, deviceName?}
 * Logika + rate-limit DB sama persis login web (lib/auth-core).
 * KEPUTUSAN Fase 0 (perlu konfirmasi user): endpoint mobile
 * dikecualikan dari widget Turnstile — aplikasi native tidak punya
 * widget; rate-limit email+IP tetap berlaku penuh.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email ?? '');
    const password = String(body.password ?? '');
    if (!email || !password) return apiErr('Email dan password wajib diisi.', 400);
    let result;
    try {
      result = await authorizeCredentials({
        email,
        password,
        loginType: 'office',
        ip: getClientIpFromRequest(req),
        skipTurnstile: true,
      });
    } catch (e) {
      if (e instanceof WrongDoorError) {
        return apiErr(
          'Akun Administrator WOORK tidak dapat masuk lewat aplikasi. Gunakan panel web /admin.',
          403,
        );
      }
      throw e;
    }
    if (!result.ok) {
      if (result.reason === 'rate-limited') {
        return apiErr(
          `Terlalu banyak percobaan login. Coba lagi dalam ${result.retryAfterSec ?? 60} detik.`,
          429,
        );
      }
      return apiErr('Email atau password salah.', 401);
    }
    await clearLoginRateLimit(result.identity.email).catch(() => {});
    const data = await issueMobileTokens(
      result.identity,
      typeof body.deviceName === 'string' ? body.deviceName : null,
    );
    return apiOk(data);
  } catch (e) {
    console.error('[mobile/auth/login]', e);
    return apiErr('Gagal masuk. Coba lagi nanti.', 500);
  }
}
