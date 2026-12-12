import { handlePublicGet, handlePublicWrite } from '@/lib/crm/public-api-http';
import { getPublicDeal, updatePublicDeal } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/deals/:id (scope deals:read). */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  return handlePublicGet(req, 'deals:read', (ctx) => getPublicDeal(ctx, params.id), 'Deal tidak ditemukan.');
}

/** PATCH /api/public/v1/deals/:id — ubah parsial/pindah stage/status (scope deals:write). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  return handlePublicWrite(req, 'deals:write', (ctx, body) => updatePublicDeal(ctx, params.id, body), {
    notFoundMessage: 'Deal tidak ditemukan.',
  });
}
