import { apiOk } from '@/lib/utils';
import { revokeRefreshToken } from '@/lib/mobile/service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/auth/logout {refreshToken}
 * Mencabut refresh perangkat ini saja — sesi web dan perangkat lain
 * TIDAK ikut keluar. Idempoten (token tak dikenal tetap 200).
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  await revokeRefreshToken(String(body.refreshToken ?? '')).catch(() => {});
  return apiOk({ ok: true });
}
