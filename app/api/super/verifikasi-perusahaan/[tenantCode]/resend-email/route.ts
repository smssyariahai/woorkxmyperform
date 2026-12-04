// POST /api/super/verifikasi-perusahaan/[tenantCode]/resend-email —
// kirim ulang email keputusan verifikasi TERAKHIR ke pemilik perusahaan.
// Dipakai bila keputusan dibuat sebelum fitur email ada (atau email
// pertama gagal terkirim). MURNI pengiriman email: tidak mengubah status
// dokumen/organisasi, tidak menambah riwayat review, tidak membuat
// notifikasi in-app. Guard PLATFORM_REGISTRATIONS_MANAGE. Audit master
// dicatat (COMPANY_VERIFICATION_EMAIL_RESENT).
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  resendCompanyVerificationEmail,
  CompanyVerificationError,
} from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

export async function POST(
  _req: Request,
  { params }: { params: { tenantCode: string } },
) {
  try {
    const ctx = await requirePlatformPermission(
      'PLATFORM_REGISTRATIONS_MANAGE',
      _req,
    );
    const tenant = await masterPrisma.tenant.findUnique({
      where: { tenantCode: params.tenantCode },
      select: { id: true, tenantCode: true, companyName: true },
    });
    if (!tenant) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(tenant.tenantCode);
    const result = await resendCompanyVerificationEmail(client, tenant.id);
    await masterPrisma.platformAuditLog.create({
      data: {
        actorUserId: ctx.userId,
        action: 'COMPANY_VERIFICATION_EMAIL_RESENT',
        tenantId: tenant.id,
        metadata: JSON.stringify({
          tenantCode: tenant.tenantCode,
          companyName: tenant.companyName,
          decisionAction: result.action,
          documentCount: result.documentCount,
          decidedAt: result.decidedAt,
          emailStatus: result.emailStatus,
          sentTo: result.sentTo,
        }),
      },
    });
    return apiOk(result);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof CompanyVerificationError) return apiErr(e.message, e.status);
    return apiErr('Gagal mengirim ulang email keputusan.', 500);
  }
}
