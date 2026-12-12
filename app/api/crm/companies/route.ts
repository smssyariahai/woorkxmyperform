import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { createCompany, listCompanies, validateCompanyInput } from '@/lib/crm/companies';

export const dynamic = 'force-dynamic';

/** GET /api/crm/companies — daftar perusahaan pelanggan (CRM_VIEW). */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const q = new URL(req.url).searchParams.get('q')?.trim() || undefined;
    return apiOk(await listCompanies(prisma, ctx.organizationId, q));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat perusahaan.', 500);
  }
}

/** POST /api/crm/companies — buat perusahaan (CRM_EDIT). */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Perusahaan hanya tersedia untuk kantor tenant.', 400);
    const parsed = validateCompanyInput(await req.json().catch(() => null));
    if (!parsed.ok) return apiErr(parsed.error, 422);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await createCompany(prisma, ctx.organizationId, parsed.data);
    if (!res.ok) return apiErr(res.error, 409, { existingId: res.existingId });
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'CREATE_COMPANY', module: 'CRM',
      description: `Membuat perusahaan ${res.company.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(res.company, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat perusahaan.', 500);
  }
}
