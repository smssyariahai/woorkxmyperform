import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { mergeCustomers } from '@/lib/crm/merge';

export const dynamic = 'force-dynamic';

/**
 * POST /api/customers/merge (CRM_EDIT) — gabung duplikat ke survivor.
 * Body: { survivorId, duplicateId, choices?: {field: survivor|duplicate} }.
 * Atomik satu transaksi; audit CustomerMergeLog + Activity + audit log.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Gabung duplikat hanya tersedia untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const res = await mergeCustomers(
      prisma,
      ctx.organizationId,
      ctx.userId,
      String(body?.survivorId ?? ''),
      String(body?.duplicateId ?? ''),
      body?.choices && typeof body.choices === 'object' ? body.choices : {},
    );
    if (!res.ok) return apiErr(res.error, res.status);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'MERGE_CUSTOMER', module: 'CRM',
      description: `Menggabungkan pelanggan duplikat ke ${res.survivor.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ survivor: res.survivor, moved: res.moved });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menggabungkan pelanggan.', 500);
  }
}
