import { apiOk, apiErr } from '@/lib/utils';
import { getMobileBearerClaims } from '@/lib/auth-helpers';
import { switchMobileTenant } from '@/lib/mobile/service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/auth/switch-tenant (Bearer) {tenantCode}
 * Validasi membership ACTIVE di tenant tujuan, lalu terbitkan token
 * baru dengan tenant aktif itu (refresh keluarga perangkat dirotasi).
 */
export async function POST(req: Request) {
  try {
    const claims = await getMobileBearerClaims();
    if (!claims || claims === 'invalid') {
      return apiErr('Sesi Anda telah berakhir. Silakan masuk kembali.', 401);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const tenantCode = String(body.tenantCode ?? '').trim();
    if (!tenantCode) return apiErr('Kode tenant wajib diisi.', 400);
    const pair = await switchMobileTenant(claims, tenantCode);
    if (!pair) return apiErr('Anda bukan anggota aktif kantor tersebut.', 403);
    return apiOk(pair);
  } catch (e) {
    console.error('[mobile/auth/switch-tenant]', e);
    return apiErr('Gagal mengganti kantor. Coba lagi nanti.', 500);
  }
}
