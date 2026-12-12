import { handlePublicGet, handlePublicWrite } from '@/lib/crm/public-api-http';
import { getPublicLead, updatePublicLead } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/leads/:id (scope leads:read). */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  return handlePublicGet(req, 'leads:read', (ctx) => getPublicLead(ctx, params.id), 'Lead tidak ditemukan.');
}

/** PATCH /api/public/v1/leads/:id — ubah parsial/pindah stage (scope leads:write). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  return handlePublicWrite(req, 'leads:write', (ctx, body) => updatePublicLead(ctx, params.id, body), {
    notFoundMessage: 'Lead tidak ditemukan.',
  });
}
