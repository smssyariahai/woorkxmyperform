import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';

export const dynamic = 'force-dynamic';

/** GET log eksekusi aturan otomasi (INBOX_VIEW, isolasi tenant). */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const conversationId = new URL(req.url).searchParams.get('conversationId');
    const logs = await client.inboxAutomationLog.findMany({
      where: { organizationId: ctx.organizationId, ...(conversationId ? { conversationId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const ruleIds = [...new Set(logs.map((l: any) => l.ruleId).filter(Boolean))];
    const rules = ruleIds.length
      ? await client.inboxAutomationRule.findMany({ where: { id: { in: ruleIds }, organizationId: ctx.organizationId }, select: { id: true, name: true } })
      : [];
    const nameById = new Map(rules.map((r: any) => [r.id, r.name]));
    return apiOk(logs.map((l: any) => ({ ...l, ruleName: l.ruleId ? nameById.get(l.ruleId) ?? '(aturan terhapus)' : null })));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat log otomasi.', 500);
  }
}
