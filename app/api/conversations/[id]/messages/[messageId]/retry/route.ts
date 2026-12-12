import { readFile } from 'fs/promises';
import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  mergeMessageMetadata,
  resolveAttachmentFile,
} from '@/lib/inbox/attachment';
import { sendConversationText, sendWaAttachment } from '@/lib/inbox/outbound';

export const dynamic = 'force-dynamic';

/**
 * POST /api/conversations/:id/messages/:messageId/retry — kirim ulang
 * pesan yang gagal. Fase 2 Inbox: semua kanal teks (WhatsApp, Facebook
 * Messenger, Instagram) + lampiran WhatsApp (file dibaca ulang dari
 * uploads/inbox). Status hasil jujur disimpan ke metadata (merge,
 * metadata lampiran tidak hilang).
 */
export async function POST(
  _req: Request,
  { params }: { params: { id: string; messageId: string } }
) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const tenant = ctx.tenantCode ? await getTenantClientForCode(ctx.tenantCode) : null;
    const client: any = tenant ?? prisma;

    const conv = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { customer: true },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);

    const msg = await client.conversationMessage.findFirst({
      where: {
        id: params.messageId,
        conversationId: conv.id,
        senderType: { in: ['AGENT', 'WOO'] },
      },
    });
    if (!msg) return apiErr('Pesan tidak ditemukan.', 404);

    const customer = {
      phone: conv.customer.phone,
      waLid: conv.customer.waLid ?? null,
    };
    let ok = false;
    let error: string | null = null;
    let sentVia: string | null = null;
    let externalMessageId: string | undefined;

    if (msg.attachmentPath) {
      if (conv.channelType !== 'WHATSAPP') {
        return apiErr('Kirim ulang lampiran hanya untuk percakapan WhatsApp.', 422);
      }
      const full = resolveAttachmentFile(ctx.organizationId, msg.attachmentPath);
      if (!full) return apiErr('File lampiran tidak ditemukan di server.', 404);
      const buffer = await readFile(full);
      const res = await sendWaAttachment(ctx.organizationId, customer, {
        kind: msg.messageType === 'IMAGE' ? 'image' : 'document',
        buffer,
        fileName: msg.attachmentName || 'lampiran',
        mime: msg.attachmentMime || 'application/octet-stream',
        caption: msg.body || undefined,
      });
      ok = res.ok;
      error = res.error;
      externalMessageId = res.externalMessageId;
      sentVia = ok ? 'whatsapp' : 'whatsapp_failed';
    } else {
      if (!msg.body?.trim()) return apiErr('Pesan kosong tidak bisa dikirim ulang.', 422);
      const res = await sendConversationText(client, ctx.organizationId, {
        channelType: conv.channelType,
        channelAccountId: conv.channelAccountId ?? null,
        customer,
      }, msg.body);
      if (!res.channel) {
        return apiErr('Kirim ulang tidak tersedia untuk kanal ini.', 422);
      }
      ok = res.ok;
      error = res.error;
      externalMessageId = res.externalMessageId;
      sentVia = res.sentVia;
    }

    const metadata = mergeMessageMetadata(msg.metadata, {
      sentVia,
      ...(ok ? { error: undefined } : { error }),
      ...(externalMessageId ? { externalMessageId } : {}),
      retriedAt: new Date().toISOString(),
    });
    // error:undefined hilang saat JSON.stringify — status sukses tidak
    // lagi membawa error lama.
    const updated = await client.conversationMessage.update({
      where: { id: msg.id },
      data: { metadata },
    });

    return apiOk({
      ...updated,
      waSent: conv.channelType === 'WHATSAPP' ? ok : false,
      waError: conv.channelType === 'WHATSAPP' ? error : null,
      fbSent: conv.channelType === 'FACEBOOK' ? ok : false,
      fbError: conv.channelType === 'FACEBOOK' ? error : null,
      igSent: conv.channelType === 'INSTAGRAM' ? ok : false,
      igError: conv.channelType === 'INSTAGRAM' ? error : null,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e?.message === 'UNAUTHORIZED') return apiErr('Tidak diizinkan.', 403);
    return apiErr(e?.message || 'Gagal mengirim ulang.', 500);
  }
}
