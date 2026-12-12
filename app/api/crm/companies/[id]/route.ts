import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { deleteCompany, getCompanyDetail, updateCompany } from '@/lib/crm/companies';

export const dynamic = 'force-dynamic';

/** GET /api/crm/companies/:id — detail + pelanggan terkait + agregat. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiErr('Perusahaan tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const detail = await getCompanyDetail(prisma, ctx.organizationId, params.id);
    if (!detail) return apiErr('Perusahaan tidak ditemukan.', 404);
    return apiOk(detail);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat perusahaan.', 500);
  }
}

/** PUT /api/crm/companies/:id (CRM_EDIT). */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Perusahaan tidak ditemukan.', 404);
    const body = await req.json().catch(() => null);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await updateCompany(prisma, ctx.organizationId, params.id, body ?? {});
    if (!res.ok) return apiErr(res.error, res.status);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'UPDATE_COMPANY', module: 'CRM',
      description: `Mengubah perusahaan ${res.company.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(res.company);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah perusahaan.', 500);
  }
}

/** DELETE /api/crm/companies/:id — pelanggan dilepas, tidak dihapus. */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Perusahaan tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await deleteCompany(prisma, ctx.organizationId, params.id);
    if (!res.ok) return apiErr(res.error, res.status);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'DELETE_COMPANY', module: 'CRM',
      description: `Menghapus perusahaan (${res.unlinkedCustomers} pelanggan dilepas)`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deleted: true, unlinkedCustomers: res.unlinkedCustomers });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus perusahaan.', 500);
  }
}
