import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { parseReportRange, METRIC_DEFINITIONS } from '@/lib/reports/range';
import { getCrmReport } from '@/lib/reports/crm';

export const dynamic = 'force-dynamic';

/**
 * GET /api/crm/report?from&to&tz&ownerId&stage
 * Laporan CRM Fase 4. Izin CRM_VIEW + gating modul chat.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) {
      return apiErr('Laporan CRM hanya tersedia untuk kantor tenant.', 400);
    }
    const sp = new URL(req.url).searchParams;
    const parsed = parseReportRange(sp);
    if (!parsed.ok) return apiErr(parsed.error, 422);
    const ownerId = sp.get('ownerId')?.trim() || undefined;
    const stage = sp.get('stage')?.trim() || undefined;
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const report = await getCrmReport(client, ctx.organizationId, parsed.range, {
      ownerId,
      stage,
    });
    return apiOk({ ...report, definitions: METRIC_DEFINITIONS });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat laporan CRM.', 500);
  }
}
