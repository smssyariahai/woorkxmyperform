import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { createCrmAutomationRule, listCrmAutomationRules } from '@/lib/crm/automation';

export const dynamic = 'force-dynamic';

/** Aturan otomasi CRM. GET: CRM_VIEW; POST: SETTINGS_MANAGE + modul chat. */
export async function GET() {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    return apiOk(await listCrmAutomationRules(client, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat aturan otomasi CRM.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Otomasi CRM hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await createCrmAutomationRule(client, {
      organizationId: ctx.organizationId,
      createdById: ctx.userId,
      input: body,
    });
    if (!result.ok) return apiErr('Aturan otomasi CRM tidak valid.', 422);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_CRM_AUTOMATION_RULE',
      module: 'CRM',
      description: `Membuat aturan otomasi CRM ${result.rule.name}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    return apiOk(result.rule, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat aturan otomasi CRM.', 500);
  }
}
