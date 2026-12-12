import { apiErr, apiOk } from '@/lib/utils';
import { listWebhookDeliveries, requireApiManagement } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** GET /api/crm/webhooks/deliveries — log pengiriman webhook terakhir. */
export async function GET(req: Request) {
  try {
    const m = await requireApiManagement(req);
    return apiOk({ deliveries: await listWebhookDeliveries(m) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat log webhook.', 500);
  }
}
