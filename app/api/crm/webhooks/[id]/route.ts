import { apiErr, apiOk } from '@/lib/utils';
import { deleteWebhookSubscription, requireApiManagement, updateWebhookSubscription } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** PUT /api/crm/webhooks/:id — ubah nama/url/peristiwa/aktif, rotateSecret=true untuk secret baru. */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const m = await requireApiManagement(req);
    const body = await req.json().catch(() => ({}));
    return apiOk(await updateWebhookSubscription(m, req, params.id, body));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah webhook.', 500);
  }
}

/** DELETE /api/crm/webhooks/:id — hapus webhook + log pengirimannya. */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const m = await requireApiManagement(req);
    return apiOk(await deleteWebhookSubscription(m, req, params.id));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus webhook.', 500);
  }
}
