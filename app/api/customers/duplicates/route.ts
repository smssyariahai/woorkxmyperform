import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { findDuplicatePairs } from '@/lib/crm/merge';

export const dynamic = 'force-dynamic';

/** GET /api/customers/duplicates — kandidat duplikat untuk merge (CRM_EDIT). */
export async function GET() {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiOk([]);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    return apiOk(await findDuplicatePairs(prisma, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mencari duplikat.', 500);
  }
}
