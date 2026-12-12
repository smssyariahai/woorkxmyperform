import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { syncCustomerTags } from '@/lib/crm/tags';
import { requireSharedEdit } from '@/lib/crm/permissions';

export const dynamic = 'force-dynamic';

/**
 * PUT /api/customers/:id/tags?for=crm|inbox — terapkan SET label
 * pelanggan persis seperti body { tags: string[] } (tambah + lepas).
 * Dipakai panel label Inbox; form CRM memakai PUT /api/customers/:id.
 * Izin mengikuti permukaan: CRM_EDIT / INBOX_REPLY (modul chat).
 */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSharedEdit(req);
    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.tags) || body.tags.some((t: unknown) => typeof t !== 'string')) {
      return apiErr('Data label tidak valid.', 422);
    }
    const customer = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true, name: true },
    });
    if (!customer) return apiErr('Pelanggan tidak ditemukan.', 404);

    const tags = await syncCustomerTags(prisma, ctx.organizationId, customer.id, body.tags);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_CUSTOMER_TAGS',
      module: 'CRM',
      description: `Mengubah label ${customer.name}: ${tags.map((t) => t.name).join(', ') || '(tanpa label)'}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ customerId: customer.id, tags });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah label pelanggan.', 500);
  }
}
