import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { updateFieldDef } from '@/lib/crm/custom-fields';

export const dynamic = 'force-dynamic';

/** PUT /api/crm/custom-fields/:id — label/wajib/urutan/pilihan/aktif (SETTINGS_MANAGE). */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    if (!ctx.tenantCode) return apiErr('Field tidak ditemukan.', 404);
    const body = await req.json().catch(() => null);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await updateFieldDef(prisma, ctx.organizationId, params.id, body ?? {});
    if (!res.ok) return apiErr(res.error, res.status);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'UPDATE_CUSTOMER_FIELD', module: 'CRM',
      description: `Mengubah field custom pelanggan ${res.def.label}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(res.def);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah field custom.', 500);
  }
}

/**
 * DELETE /api/crm/custom-fields/:id — NONAKTIFKAN definisi
 * (SETTINGS_MANAGE). Nilai lama tidak dihapus; field hilang dari
 * form, nilai tetap terbaca di detail pelanggan.
 */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    if (!ctx.tenantCode) return apiErr('Field tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await updateFieldDef(prisma, ctx.organizationId, params.id, { isActive: false });
    if (!res.ok) return apiErr(res.error, res.status);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'DEACTIVATE_CUSTOMER_FIELD', module: 'CRM',
      description: `Menonaktifkan field custom pelanggan ${res.def.label} (nilai lama dipertahankan)`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deactivated: true, def: res.def });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menonaktifkan field custom.', 500);
  }
}
