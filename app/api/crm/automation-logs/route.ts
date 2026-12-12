import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { listCrmAutomationLogs } from '@/lib/crm/automation';

export const dynamic = 'force-dynamic';

/** GET /api/crm/automation-logs — log eksekusi otomasi CRM (CRM_VIEW). */
export async function GET() {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    return apiOk(await listCrmAutomationLogs(client, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat log otomasi CRM.', 500);
  }
}
