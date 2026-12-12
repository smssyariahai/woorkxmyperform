import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { createFieldDef, listFieldDefs, validateFieldDefInput } from '@/lib/crm/custom-fields';

export const dynamic = 'force-dynamic';

/** GET /api/crm/custom-fields — definisi field pelanggan (CRM_VIEW). */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const includeInactive = new URL(req.url).searchParams.get('includeInactive') === '1';
    return apiOk(await listFieldDefs(prisma, ctx.organizationId, includeInactive));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat field custom.', 500);
  }
}

/** POST /api/crm/custom-fields — definisi baru (SETTINGS_MANAGE). */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    if (!ctx.tenantCode) return apiErr('Field custom hanya tersedia untuk kantor tenant.', 400);
    const parsed = validateFieldDefInput(await req.json().catch(() => null));
    if (!parsed.ok) return apiErr(parsed.error, 422);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await createFieldDef(prisma, ctx.organizationId, parsed.data);
    if (!res.ok) return apiErr(res.error, 409);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'CREATE_CUSTOMER_FIELD', module: 'CRM',
      description: `Membuat field custom pelanggan ${res.def.label}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(res.def, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat field custom.', 500);
  }
}
