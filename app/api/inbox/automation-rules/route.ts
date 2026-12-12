import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { createAutomationRule, listAutomationRules } from '@/lib/inbox/automation';

export const dynamic = 'force-dynamic';

/** Aturan otomasi inbox. GET: INBOX_VIEW; POST: SETTINGS_MANAGE + modul chat. */
export async function GET() {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    return apiOk(await listAutomationRules(client, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat aturan otomasi.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Aturan otomasi hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await createAutomationRule(client, ctx.organizationId, ctx.userId, body);
    if (!result.ok) return apiErr(result.error, 422);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'CREATE_AUTOMATION_RULE', module: 'INBOX', description: `Membuat aturan otomasi ${result.rule.name}`, ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk(result.rule);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat aturan otomasi.', 500);
  }
}
