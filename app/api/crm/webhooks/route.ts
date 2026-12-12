import { apiErr, apiOk } from '@/lib/utils';
import { createWebhookSubscription, listWebhookSubscriptions, requireApiManagement } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** GET /api/crm/webhooks — daftar langganan webhook (tanpa secret). */
export async function GET(req: Request) {
  try {
    const m = await requireApiManagement(req);
    return apiOk({ subscriptions: await listWebhookSubscriptions(m) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat webhook.', 500);
  }
}

/** POST /api/crm/webhooks — buat webhook; secret hanya tampil sekali. */
export async function POST(req: Request) {
  try {
    const m = await requireApiManagement(req);
    const body = await req.json().catch(() => ({}));
    return apiOk(await createWebhookSubscription(m, req, body), 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat webhook.', 500);
  }
}
