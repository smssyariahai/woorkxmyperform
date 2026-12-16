import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';

export const dynamic = 'force-dynamic';

/**
 * GET /api/super/email-verifications — pendaftaran Jalur A yang
 * menunggu verifikasi email (K-5), terutama yang emailnya tidak
 * terkirim karena SMTP belum diatur. Tanpa token/hash/password.
 */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_VIEW', req);
    const items = await masterPrisma.pendingCompanyRegistration.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        companyName: true,
        adminName: true,
        adminEmail: true,
        emailStatus: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    return apiOk({ items });
  } catch (e) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat antrean verifikasi email.', 500);
  }
}
