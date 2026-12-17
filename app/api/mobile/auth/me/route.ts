import { apiOk, apiErr } from '@/lib/utils';
import { getMobileBearerClaims } from '@/lib/auth-helpers';
import { listMobileTenants, resolveFreshIdentity } from '@/lib/mobile/service';

export const dynamic = 'force-dynamic';

/** GET /api/mobile/auth/me (Bearer) — identitas segar + daftar tenant. */
export async function GET() {
  try {
    const claims = await getMobileBearerClaims();
    if (!claims || claims === 'invalid') {
      return apiErr('Sesi Anda telah berakhir. Silakan masuk kembali.', 401);
    }
    const identity = await resolveFreshIdentity({
      userId: claims.sub,
      tenantCode: claims.tenantCode,
      organizationId: claims.organizationId,
      expectedTokenVersion: claims.tokenVersion,
    });
    if (!identity) return apiErr('Sesi Anda telah berakhir. Silakan masuk kembali.', 401);
    const tenants = await listMobileTenants(identity.id);
    return apiOk({
      user: {
        id: identity.id,
        name: identity.name,
        email: identity.email,
        image: identity.image ?? null,
      },
      tenants,
      activeTenantCode:
        identity.tenantCode ??
        (identity.pendingRegistrationId ? null : (identity.organizationId ?? null)),
      role: identity.role ?? null,
    });
  } catch (e) {
    console.error('[mobile/auth/me]', e);
    return apiErr('Gagal memuat profil. Coba lagi nanti.', 500);
  }
}
