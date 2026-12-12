import { handlePublicList, handlePublicWrite } from '@/lib/crm/public-api-http';
import { createPublicCustomer, listPublicCustomers } from '@/lib/crm/public-crm';

export const dynamic = 'force-dynamic';

/** GET /api/public/v1/customers — daftar pelanggan (scope customers:read). */
export async function GET(req: Request) {
  return handlePublicList(req, 'customers:read', listPublicCustomers);
}

/** POST /api/public/v1/customers — buat pelanggan (scope customers:write, Idempotency-Key didukung). */
export async function POST(req: Request) {
  return handlePublicWrite(req, 'customers:write', createPublicCustomer, { status: 201, idempotent: true });
}
