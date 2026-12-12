import { apiErr, apiOk } from '@/lib/utils';
import { requireApiManagement } from '@/lib/crm/api-management';
import { sendTestWebhook } from '@/lib/crm/webhooks';

export const dynamic = 'force-dynamic';

/** POST /api/crm/webhooks/:id/test — kirim peristiwa uji sekarang. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const m = await requireApiManagement(req);
    const result = await sendTestWebhook(m.client, m.organizationId, params.id);
    if (!result) return apiErr('Webhook tidak ditemukan.', 404);
    return apiOk(result);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengirim webhook uji.', 500);
  }
}
