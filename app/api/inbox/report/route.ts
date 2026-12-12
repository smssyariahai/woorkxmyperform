import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { parseReportRange, METRIC_DEFINITIONS } from '@/lib/reports/range';
import { getInboxReport } from '@/lib/reports/inbox';
import { INBOX_CHANNELS } from '@/lib/inbox/saved-views';

export const dynamic = 'force-dynamic';

/**
 * GET /api/inbox/report?from&to&tz&channel&agentId&tagId
 * Laporan Inbox Fase 4. Izin INBOX_VIEW (gating modul chat lewat
 * requirePermission). Tenant saja — tabel Fase 4 tidak ada di legacy.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    if (!ctx.tenantCode) {
      return apiErr('Laporan Inbox hanya tersedia untuk kantor tenant.', 400);
    }
    const sp = new URL(req.url).searchParams;
    const parsed = parseReportRange(sp);
    if (!parsed.ok) return apiErr(parsed.error, 422);
    const channel = sp.get('channel')?.trim() || undefined;
    if (channel && !(INBOX_CHANNELS as readonly string[]).includes(channel)) {
      return apiErr('Kanal tidak valid.', 422);
    }
    const agentId = sp.get('agentId')?.trim() || undefined;
    const tagId = sp.get('tagId')?.trim() || undefined;
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const report = await getInboxReport(client, ctx.organizationId, parsed.range, {
      channel,
      agentId,
      tagId,
    });
    return apiOk({ ...report, definitions: METRIC_DEFINITIONS });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat laporan Inbox.', 500);
  }
}
