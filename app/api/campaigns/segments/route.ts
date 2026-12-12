import { hasPermission, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { listSegments, previewSegment } from '@/lib/crm/segments';

export const dynamic = 'force-dynamic';

/**
 * GET /api/campaigns/segments — daftar segmen (SavedView CRM milik
 * pemanggil). ?viewId= = pratinjau jumlah + contoh penerima segmen itu
 * (dievaluasi dinamis saat pratinjau). Izin BROADCAST_CREATE + CRM_VIEW.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('BROADCAST_CREATE');
    if (!(await hasPermission(ctx, 'CRM_VIEW'))) {
      return apiErr('Segmen broadcast membutuhkan izin CRM.', 403);
    }
    if (!ctx.tenantCode) return apiOk({ segments: [], preview: null });
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const viewId = new URL(req.url).searchParams.get('viewId')?.trim();
    if (viewId) {
      const preview = await previewSegment(client, {
        organizationId: ctx.organizationId,
        ownerId: ctx.userId,
        viewId,
      });
      if (!preview) return apiErr('Segmen tidak ditemukan.', 404);
      const { recipients: _recipients, ...rest } = preview;
      return apiOk({ preview: rest });
    }
    const segments = await listSegments(client, ctx.organizationId, ctx.userId);
    return apiOk({ segments });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat segmen broadcast.', 500);
  }
}
