import { handlePublicGet, handlePublicWrite } from '@/lib/crm/public-api-http';
import { getPublicCustomer, updatePublicCustomer } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/customers/:id (scope customers:read). */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  return handlePublicGet(req, 'customers:read', (ctx) => getPublicCustomer(ctx, params.id), 'Pelanggan tidak ditemukan.');
}

/** PATCH /api/public/v1/customers/:id — ubah parsial (scope customers:write). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  return handlePublicWrite(req, 'customers:write', (ctx, body) => updatePublicCustomer(ctx, params.id, body), {
    notFoundMessage: 'Pelanggan tidak ditemukan.',
  });
}
