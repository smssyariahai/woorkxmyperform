import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { deleteCustomerAttachmentFile } from '@/lib/crm/attachments';

export const dynamic = 'force-dynamic';

/**
 * DELETE /api/customers/:id/attachments/:attachmentId — hapus
 * lampiran (CRM_EDIT). Baris + file fisik dihapus; lampiran
 * pelanggan/kantor lain = 404.
 */
export async function DELETE(
  req: Request,
  { params }: { params: { id: string; attachmentId: string } },
) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Lampiran tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const row = await prisma.customerAttachment.findFirst({
      where: {
        id: params.attachmentId,
        customerId: params.id,
        organizationId: ctx.organizationId,
      },
    });
    if (!row) return apiErr('Lampiran tidak ditemukan.', 404);
    await prisma.customerAttachment.delete({ where: { id: row.id } });
    await deleteCustomerAttachmentFile(ctx.organizationId, row.storagePath);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELETE_CUSTOMER_ATTACHMENT',
      module: 'CRM',
      description: `Menghapus lampiran ${row.fileName}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus lampiran.', 500);
  }
}
