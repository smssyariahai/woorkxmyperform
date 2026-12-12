import { handlePublicList, handlePublicWrite } from '@/lib/crm/public-api-http';
import { createPublicDeal, listPublicDeals } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/deals — daftar deal + stage (scope deals:read). */
export async function GET(req: Request) {
  return handlePublicList(req, 'deals:read', listPublicDeals);
}

/** POST /api/public/v1/deals — buat deal (scope deals:write, Idempotency-Key didukung). */
export async function POST(req: Request) {
  return handlePublicWrite(req, 'deals:write', createPublicDeal, { status: 201, idempotent: true });
}
