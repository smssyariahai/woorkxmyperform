import { apiErr, apiOk } from '@/lib/utils';
import { createApiKey, listApiAccessLog, listApiKeys, requireApiManagement } from '@/lib/crm/api-management';

export const dynamic = 'force-dynamic';

/** GET /api/crm/api-keys — metadata kunci API + log akses terakhir (admin). */
export async function GET(req: Request) {
  try {
    const m = await requireApiManagement(req);
    const [keys, accessLog] = await Promise.all([listApiKeys(m), listApiAccessLog(m)]);
    return apiOk({ keys, accessLog });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat kunci API.', 500);
  }
}

/** POST /api/crm/api-keys — buat kunci; plaintext hanya tampil sekali. */
export async function POST(req: Request) {
  try {
    const m = await requireApiManagement(req);
    const body = await req.json().catch(() => ({}));
    return apiOk(await createApiKey(m, req, body), 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat kunci API.', 500);
  }
}
