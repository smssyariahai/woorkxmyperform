import { apiErr, apiOk } from '@/lib/utils';
import { requireApiManagement, rotateApiKey } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** POST /api/crm/api-keys/:id/rotate — cabut lama + pengganti; plaintext sekali. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const m = await requireApiManagement(req);
    return apiOk(await rotateApiKey(m, req, params.id), 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal merotasi kunci API.', 500);
  }
}
