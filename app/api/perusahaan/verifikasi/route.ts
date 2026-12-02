// GET /api/perusahaan/verifikasi — status verifikasi perusahaan aktif +
// riwayat review (Q10, Fase 5). Tenant melihat status + keputusannya
// sendiri (feedback lewat status di UI + notifikasi in-app).
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  getCompanyVerification,
  CompanyVerificationError,
} from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(ctx.tenantCode);
    const view = await getCompanyVerification(client, ctx.organizationId);
    if (!view) return apiErr('Perusahaan tidak ditemukan.', 404);
    return apiOk(view);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof CompanyVerificationError) return apiErr(e.message, e.status);
    return apiErr('Gagal memuat status verifikasi.', 500);
  }
}
