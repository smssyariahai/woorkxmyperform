import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { noteSchema } from '@/lib/validation';
import { createCustomerNote, listCustomerNotes } from '@/lib/crm/notes';

export const dynamic = 'force-dynamic';

/** GET /api/customers/:id/notes */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    // Model catatan bersama CRM+Inbox (lib/crm/notes.ts): termasuk catatan
    // internal yang berasal dari thread percakapan pelanggan ini.
    return apiOk(await listCustomerNotes(prisma, ctx.organizationId, params.id));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat catatan.', 500);
  }
}

/** POST /api/customers/:id/notes */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) return apiErr('Catatan tidak valid.', 422);
    const customer = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!customer) return apiErr('Pelanggan tidak ditemukan.', 404);
    const note = await createCustomerNote(prisma, {
      organizationId: ctx.organizationId,
      customerId: params.id,
      authorId: ctx.userId,
      authorName: ctx.name,
      body: parsed.data.body,
    });
    return apiOk(note, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menambah catatan.', 500);
  }
}
