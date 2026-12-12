import { apiErr, apiOk } from '@/lib/utils';
import { requireApiManagement, revokeApiKey } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** DELETE /api/crm/api-keys/:id — cabut kunci API (langsung tidak berlaku). */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const m = await requireApiManagement(req);
    return apiOk(await revokeApiKey(m, req, params.id));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mencabut kunci API.', 500);
  }
}
