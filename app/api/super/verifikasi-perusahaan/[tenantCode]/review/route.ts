// POST /api/super/verifikasi-perusahaan/[tenantCode]/review — keputusan
// Master atas verifikasi perusahaan aktif (Q10, Fase 5).
// Body: { action: 'approve' | 'reject' | 'request-revision',
//         note?: string, documentIds?: string[] }.
// Guard PLATFORM_REGISTRATIONS_MANAGE. Keputusan + audit master dicatat;
// CompanyDocument.verifiedById/At/Note + riwayat ditulis lib.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  reviewCompanyVerification,
  CompanyVerificationError,
  type ReviewAction,
} from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

const ACTIONS: Record<ReviewAction, string> = {
  approve: 'COMPANY_VERIFICATION_APPROVED',
  reject: 'COMPANY_VERIFICATION_REJECTED',
  'request-revision': 'COMPANY_VERIFICATION_REVISION_REQUESTED',
};

export async function POST(
  req: Request,
  { params }: { params: { tenantCode: string } },
) {
  try {
    const ctx = await requirePlatformPermission(
      'PLATFORM_REGISTRATIONS_MANAGE',
      req,
    );
    const body = (await req.json().catch(() => null)) as unknown;
    if (!body || typeof body !== 'object') return apiErr('Data tidak valid.', 400);
    const action = (body as { action?: unknown }).action;
    if (action !== 'approve' && action !== 'reject' && action !== 'request-revision') {
      return apiErr("Aksi harus salah satu dari: approve, reject, request-revision.", 400);
    }
    const note = typeof (body as { note?: unknown }).note === 'string'
      ? ((body as { note: string }).note ?? '')
      : '';
    const documentIds = Array.isArray((body as { documentIds?: unknown }).documentIds)
      ? ((body as { documentIds: unknown[] }).documentIds.filter(
          (x): x is string => typeof x === 'string',
        ))
      : undefined;
    const tenant = await masterPrisma.tenant.findUnique({
      where: { tenantCode: params.tenantCode },
      select: { id: true, tenantCode: true, companyName: true },
    });
    if (!tenant) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(tenant.tenantCode);
    const result = await reviewCompanyVerification(
      client,
      tenant.id,
      ctx.userId,
      action,
      note || null,
      documentIds,
    );
    await masterPrisma.platformAuditLog.create({
      data: {
        actorUserId: ctx.userId,
        action: ACTIONS[action],
        tenantId: tenant.id,
        metadata: JSON.stringify({
          tenantCode: tenant.tenantCode,
          companyName: tenant.companyName,
          documentIds: result.reviewedDocumentIds,
          note: note || null,
          verificationStatus: result.verificationStatus,
        }),
      },
    });
    return apiOk(result);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof CompanyVerificationError) return apiErr(e.message, e.status);
    return apiErr('Keputusan verifikasi gagal diproses.', 500);
  }
}
