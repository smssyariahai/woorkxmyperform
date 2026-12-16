import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { approvePendingCompanyRegistration } from '@/lib/tenant/email-verification';

export const dynamic = 'force-dynamic';

/** POST — verifikasi manual pendaftaran Jalur A oleh Master (K-5). */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_MANAGE', req);
    const result = await approvePendingCompanyRegistration(params.id);
    if (!result.ok) return apiErr(result.message, 400);
    return apiOk({ tenantCode: result.tenantCode });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[super/email-verifications/approve] gagal:', e);
    return apiErr('Gagal memverifikasi pendaftaran.', 500);
  }
}
