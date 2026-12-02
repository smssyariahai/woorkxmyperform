// POST /api/perusahaan/verifikasi/submit — ajukan (ulang) verifikasi
// perusahaan aktif ke Master (Q10, Fase 5). Guard PERUSAHAAN_MANAGE.
// Syarat: profil LENGKAP (dicek lib — field wajib + dokumen wajib).
// Menolak bila sudah MENUNGGU_VERIFIKASI / sudah TERVERIFIKASI.
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  submitCompanyVerification,
  CompanyVerificationError,
} from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_MANAGE', req);
    if (!ctx.tenantCode) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(ctx.tenantCode);
    const result = await submitCompanyVerification(
      client,
      ctx.organizationId,
      ctx.userId,
    );
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'PERUSAHAAN_AJUKAN_VERIFIKASI',
      module: 'PERUSAHAAN',
      description: `${ctx.name} mengajukan${result.resubmitted ? ' ulang' : ''} verifikasi perusahaan ke Master.`,
      ipAddress: getClientIp(req),
    });
    return apiOk(
      {
        verificationStatus: result.verificationStatus,
        resubmitted: result.resubmitted,
      },
      201,
    );
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof CompanyVerificationError) return apiErr(e.message, e.status);
    return apiErr('Gagal mengajukan verifikasi.', 500);
  }
}
