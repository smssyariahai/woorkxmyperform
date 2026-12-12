import { readFile } from 'fs/promises';
import { requirePermission } from '@/lib/auth-helpers';
import { apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { resolveAttachmentFile, sanitizeAttachmentName } from '@/lib/inbox/attachment';

export const dynamic = 'force-dynamic';

/**
 * GET /api/conversations/:id/messages/:messageId/attachment — sajikan
 * file lampiran (Fase 2 Inbox). Terotorisasi penuh: izin INBOX_VIEW
 * (termasuk gating modul chat), percakapan wajib milik kantor pemanggil,
 * pesan wajib milik percakapan itu, dan path file wajib di dalam
 * uploads/inbox/<organizationId>/ (anti path traversal — path dari DB,
 * bukan dari klien). Kantor/user lain menerima 404.
 */
export async function GET(
  _req: Request,
  { params }: { params: { id: string; messageId: string } },
) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    if (!ctx.tenantCode) return apiErr('Lampiran tidak ditemukan.', 404);
    const client: any = await getTenantClientForCode(ctx.tenantCode);

    const conv = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true },
    });
    if (!conv) return apiErr('Lampiran tidak ditemukan.', 404);

    const message = await client.conversationMessage.findFirst({
      where: { id: params.messageId, conversationId: conv.id },
      select: {
        attachmentName: true,
        attachmentMime: true,
        attachmentPath: true,
        messageType: true,
      },
    });
    if (!message?.attachmentPath) return apiErr('Lampiran tidak ditemukan.', 404);

    const full = resolveAttachmentFile(ctx.organizationId, message.attachmentPath);
    if (!full) return apiErr('Lampiran tidak ditemukan.', 404);

    const buf = await readFile(full);
    const fileName = sanitizeAttachmentName(message.attachmentName || 'lampiran');
    const inline = message.messageType === 'IMAGE';
    return new Response(buf, {
      headers: {
        'Content-Type': message.attachmentMime || 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${fileName.replace(/"/g, '')}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat lampiran.', 500);
  }
}
