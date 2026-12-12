import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { resolveUsers, pickUser } from '@/lib/crm/assignment';
import {
  deleteCustomerAttachmentFile,
  saveCustomerAttachmentFile,
  toCustomerAttachmentDto,
  validateAttachmentUpload,
} from '@/lib/crm/attachments';

export const dynamic = 'force-dynamic';

/**
 * Lampiran file per pelanggan (Fase 2 CRM).
 * GET  — daftar (CRM_VIEW), tanpa path mentah.
 * POST — unggah multipart field `file` (CRM_EDIT); validasi
 *        ukuran/tipe/magic bytes sama Inbox/E-Arsip (10 MB).
 * Pelanggan kantor lain = 404 untuk keduanya.
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiErr('Pelanggan tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const customer = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true },
    });
    if (!customer) return apiErr('Pelanggan tidak ditemukan.', 404);
    const rows = await prisma.customerAttachment.findMany({
      where: { organizationId: ctx.organizationId, customerId: customer.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const uploaders = await resolveUsers(prisma, rows.map((r: any) => r.uploadedById));
    return apiOk(
      rows.map((r: any) => toCustomerAttachmentDto(r, pickUser(uploaders, r.uploadedById)?.name)),
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat lampiran pelanggan.', 500);
  }
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Lampiran hanya tersedia untuk kantor tenant.', 400);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const customer = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true, name: true },
    });
    if (!customer) return apiErr('Pelanggan tidak ditemukan.', 404);

    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return apiErr('File wajib dilampirkan.', 422);
    const buffer = Buffer.from(await file.arrayBuffer());
    const validated = validateAttachmentUpload({
      fileName: file.name,
      declaredMime: file.type,
      buffer,
    });
    if (!validated.ok) return apiErr(validated.error, 422);
    const att = validated.value;

    const storagePath = await saveCustomerAttachmentFile(ctx.organizationId, att.ext, buffer);
    let row;
    try {
      row = await prisma.customerAttachment.create({
        data: {
          organizationId: ctx.organizationId,
          customerId: customer.id,
          fileName: att.fileName,
          mime: att.mime,
          size: att.size,
          storagePath,
          uploadedById: ctx.userId,
        },
      });
    } catch (e) {
      await deleteCustomerAttachmentFile(ctx.organizationId, storagePath);
      throw e;
    }
    await prisma.activity.create({
      data: {
        organizationId: ctx.organizationId,
        customerId: customer.id,
        actorId: ctx.userId,
        type: 'CUSTOMER_ATTACHMENT_ADDED',
        title: 'Lampiran ditambahkan',
        description: att.fileName,
      },
    }).catch(() => {});
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_CUSTOMER_ATTACHMENT',
      module: 'CRM',
      description: `Mengunggah lampiran ${att.fileName} untuk ${customer.name}`,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') ?? undefined,
    });
    return apiOk(toCustomerAttachmentDto(row, ctx.name), 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengunggah lampiran.', 500);
  }
}
