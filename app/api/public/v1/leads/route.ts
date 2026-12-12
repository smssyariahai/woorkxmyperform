import { handlePublicList, handlePublicWrite } from '@/lib/crm/public-api-http';
import { createPublicLead, listPublicLeads } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/leads — daftar lead + stage (scope leads:read). */
export async function GET(req: Request) {
  return handlePublicList(req, 'leads:read', listPublicLeads);
}

/** POST /api/public/v1/leads — buat lead dari pelanggan (scope leads:write, Idempotency-Key didukung). */
export async function POST(req: Request) {
  return handlePublicWrite(req, 'leads:write', createPublicLead, { status: 201, idempotent: true });
}
