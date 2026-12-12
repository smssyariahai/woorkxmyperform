import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  attachmentMetadata,
  attachmentUrl,
  mergeMessageMetadata,
  saveAttachmentFile,
  validateAttachmentUpload,
} from '@/lib/inbox/attachment';
import { sendWaAttachment } from '@/lib/inbox/outbound';

export const dynamic = 'force-dynamic';

/**
 * POST /api/conversations/:id/messages/attachment — kirim lampiran
 * gambar/dokumen WhatsApp (Fase 2 Inbox, multipart: file + caption?).
 * Validasi ukuran/tipe/magic bytes lib/inbox/attachment.ts; file
 * disimpan uploads/inbox/<orgId>/; status kirim jujur (waSent/waError
 * + metadata sentVia). Hanya kanal WHATSAPP — kanal lain ditolak 422
 * jujur, bukan tersimpan lokal diam-diam. Kolom lampiran hanya ada di
 * skema tenant (pola Fase 1).
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    if (!ctx.tenantCode) {
      return apiErr('Lampiran hanya tersedia untuk kantor tenant.', 400);
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);

    const conv = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { customer: true },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);
    if (conv.channelType !== 'WHATSAPP') {
      return apiErr('Lampiran saat ini hanya untuk percakapan WhatsApp.', 422);
    }

    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return apiErr('File wajib dilampirkan.', 422);
    const captionRaw = form?.get('caption');
    const caption = typeof captionRaw === 'string' ? captionRaw.trim().slice(0, 1000) : '';

    const buffer = Buffer.from(await file.arrayBuffer());
    const validated = validateAttachmentUpload({
      fileName: file.name,
      declaredMime: file.type,
      buffer,
    });
    if (!validated.ok) return apiErr(validated.error, 422);
    const att = validated.value;

    const path = await saveAttachmentFile(ctx.organizationId, att.ext, buffer);
    const message = await client.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: 'AGENT',
        senderId: ctx.userId,
        body: caption,
        messageType: att.kind === 'image' ? 'IMAGE' : 'DOCUMENT',
        attachmentName: att.fileName,
        attachmentMime: att.mime,
        attachmentSize: att.size,
        attachmentPath: path,
        metadata: JSON.stringify({ attachment: attachmentMetadata(att, path) }),
      },
    });
    const sender = { id: ctx.userId, name: ctx.name };

    // Balasan manual agen = ambil alih (pola route pesan teks).
    await client.conversation.update({
      where: { id: conv.id },
      data: {
        lastMessageAt: new Date(),
        ...(conv.status !== 'IN_PROGRESS' ? { status: 'IN_PROGRESS' } : {}),
        botEnabled: false,
      },
    });
    await client.customer.update({
      where: { id: conv.customerId },
      data: { lastMessageAt: new Date() },
    });

    const sent = await sendWaAttachment(
      ctx.organizationId,
      { phone: conv.customer.phone, waLid: conv.customer.waLid ?? null },
      { kind: att.kind, buffer, fileName: att.fileName, mime: att.mime, caption },
    );
    const metadata = mergeMessageMetadata(message.metadata, {
      sentVia: sent.ok ? 'whatsapp' : 'whatsapp_failed',
      ...(sent.ok ? {} : { error: sent.error }),
      ...(sent.externalMessageId ? { externalMessageId: sent.externalMessageId } : {}),
    });
    await client.conversationMessage.update({
      where: { id: message.id },
      data: { metadata },
    }).catch((e: any) => console.error('[inbox] simpan status lampiran gagal:', e?.message));
    if (!sent.ok) console.error('[inbox] kirim lampiran WA gagal:', sent.error);

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'SEND_MESSAGE',
      module: 'INBOX',
      description: `${ctx.name} mengirim lampiran ${att.fileName} ke ${conv.customer.name}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});

    const url = attachmentUrl(conv.id, message.id);
    try {
      const { publishMessage } = await import('@/lib/realtime');
      publishMessage(ctx.organizationId, {
        id: message.id,
        conversationId: conv.id,
        senderType: 'AGENT',
        sender: { name: sender.name },
        body: caption,
        createdAt: message.createdAt.toISOString(),
        messageType: message.messageType,
        metadata,
        attachmentName: att.fileName,
        attachmentMime: att.mime,
        attachmentSize: att.size,
        attachmentUrl: url,
      });
    } catch {}

    return apiOk(
      {
        ...message,
        metadata,
        sender,
        attachmentUrl: url,
        waSent: sent.ok,
        waError: sent.error,
      },
      201,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    console.error('[inbox] lampiran gagal:', e?.message);
    return apiErr('Gagal mengirim lampiran.', 500);
  }
}
