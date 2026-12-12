import { readFile } from 'fs/promises';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { requirePermission } from '@/lib/auth-helpers';
import { apiErr } from '@/lib/utils';
import { sanitizeAttachmentName } from '@/lib/inbox/attachment';
import { resolveCustomerAttachmentFile } from '@/lib/crm/attachments';

export const dynamic = 'force-dynamic';

/**
 * GET /api/customers/:id/attachments/:attachmentId/download —
 * unduh lampiran pelanggan (Fase 2 CRM). Terotorisasi penuh: izin
 * CRM_VIEW (termasuk gating modul chat), lampiran wajib milik
 * pelanggan + kantor pemanggil, path file wajib di dalam
 * uploads/crm/<organizationId>/ (anti traversal; path dari DB,
 * bukan klien, dan tidak pernah bocor ke respons). Kantor lain 404.
 * Selalu attachment (bukan inline) + nosniff.
 */
export async function GET(
  _req: Request,
  { params }: { params: { id: string; attachmentId: string } },
) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    if (!ctx.tenantCode) return apiErr('Lampiran tidak ditemukan.', 404);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const row = await prisma.customerAttachment.findFirst({
      where: {
        id: params.attachmentId,
        customerId: params.id,
        organizationId: ctx.organizationId,
      },
      select: { fileName: true, mime: true, storagePath: true },
    });
    if (!row) return apiErr('Lampiran tidak ditemukan.', 404);
    const full = resolveCustomerAttachmentFile(ctx.organizationId, row.storagePath);
    if (!full) return apiErr('Lampiran tidak ditemukan.', 404);
    const buf = await readFile(full);
    const fileName = sanitizeAttachmentName(row.fileName || 'lampiran');
    return new Response(buf, {
      headers: {
        'Content-Type': row.mime || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${fileName.replace(/"/g, '')}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengunduh lampiran.', 500);
  }
}
