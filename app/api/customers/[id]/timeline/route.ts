import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  getCustomerTimeline,
  TIMELINE_MAX_LIMIT,
  TIMELINE_MAX_OFFSET,
  type TimelineClient,
} from '@/lib/crm/timeline';

export const dynamic = 'force-dynamic';

/**
 * GET /api/customers/:id/timeline?limit=&offset= — timeline
 * menyatu pelanggan (pesan, catatan termasuk internal tim,
 * aktivitas, follow-up, lead, deal), terbaru dulu, terbatas
 * (limit maks 100). Izin CRM_VIEW; pelanggan kantor lain = 404.
 */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const sp = new URL(req.url).searchParams;
    const limitRaw = sp.get('limit');
    const offsetRaw = sp.get('offset');
    const limit = limitRaw === null ? 30 : Number(limitRaw);
    const offset = offsetRaw === null ? 0 : Number(offsetRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > TIMELINE_MAX_LIMIT) {
      return apiErr(`Parameter limit tidak valid (1-${TIMELINE_MAX_LIMIT}).`, 422);
    }
    if (!Number.isInteger(offset) || offset < 0 || offset > TIMELINE_MAX_OFFSET) {
      return apiErr(`Parameter offset tidak valid (0-${TIMELINE_MAX_OFFSET}).`, 422);
    }
    const timeline = await getCustomerTimeline(prisma as unknown as TimelineClient, {
      organizationId: ctx.organizationId,
      customerId: params.id,
      limit,
      offset,
    });
    if (!timeline) return apiErr('Pelanggan tidak ditemukan.', 404);
    return apiOk(timeline);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat timeline pelanggan.', 500);
  }
}
