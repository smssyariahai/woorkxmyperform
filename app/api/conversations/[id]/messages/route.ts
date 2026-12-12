import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { messageSchema } from '@/lib/validation';
import { aiService } from '@/lib/ai';
import { mergeMessageMetadata } from '@/lib/inbox/attachment';
import { sendConversationText } from '@/lib/inbox/outbound';

export const dynamic = 'force-dynamic';

/**
 * POST /api/conversations/:id/messages — kirim pesan (agent / Woo).
 * Fase 2 Inbox: pengiriman keluar semua kanal lewat dispatch bersama
 * lib/inbox/outbound.ts — WhatsApp, Facebook Messenger (baru: sebelum
 * ini balasan FACEBOOK hanya tersimpan lokal), dan Instagram. Hasil
 * jujur per kanal di respons (waSent/fbSent/igSent + error) dan di
 * metadata pesan (sentVia whatsapp|facebook|instagram[_failed]).
 * Catatan internal TIDAK lewat route ini (model Note terpisah).
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json();
    const parsed = messageSchema.safeParse(body);
    if (!parsed.success) return apiErr('Pesan tidak valid.', 422);
    const asWoo = body.asWoo === true;
    const text = parsed.data.body.trim();

    const conv = await prisma.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { customer: true },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);

    const message = await prisma.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: asWoo ? 'WOO' : 'AGENT',
        senderId: asWoo ? null : ctx.userId,
        body: text,
      },
    });
    // ConversationMessage TIDAK punya relasi `sender` di tenant client
    // (Lapisan F) — pengirimnya user yang sedang login (atau Woo).
    const sender = asWoo ? null : { id: ctx.userId, name: ctx.name };

    // Balasan (agen/Woo) berarti percakapan sedang ditangani → Proses.
    // Bila sebelumnya Selesai lalu dibalas manual, ikut terbuka kembali sebagai Proses.
    // Balasan manual agen manusia = ambil alih → bot AI nonaktif di percakapan ini.
    if (ctx.tenantCode) {
      // Fase 4: catat transisi + firstResponseAt untuk laporan.
      const { recordConversationStatus, recordFirstResponse } = await import('@/lib/inbox/status');
      await recordConversationStatus(prisma as any, {
        organizationId: ctx.organizationId,
        conversationId: conv.id,
        toStatus: 'IN_PROGRESS',
        actorId: asWoo ? null : ctx.userId,
        source: asWoo ? 'WOO_REPLY' : 'AGENT_REPLY',
        extraData: {
          lastMessageAt: new Date(),
          ...(!asWoo ? { botEnabled: false } : {}),
        },
      }).catch(() => null);
      await recordFirstResponse(prisma as any, conv.id, message.createdAt ?? new Date());
    } else {
      await prisma.conversation.update({
        where: { id: conv.id },
        data: {
          lastMessageAt: new Date(),
          ...(conv.status !== 'IN_PROGRESS' ? { status: 'IN_PROGRESS' } : {}),
          ...(!asWoo ? { botEnabled: false } : {}),
        },
      });
    }
    await prisma.customer.update({
      where: { id: conv.customerId },
      data: { lastMessageAt: new Date() },
    });

    // Woo mencatat insight pelanggan otomatis (ekstraksi heuristik dari isi percakapan)
    if (asWoo) {
      const history = await prisma.conversationMessage.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: 'asc' },
        take: 30,
      });
      const insight = await aiService.extractCustomerData(
        history.map((m) => ({ sender: m.senderType, body: m.body }))
      );
      await prisma.customer.update({
        where: { id: conv.customerId },
        data: {
          business: insight.business !== 'Belum diketahui' ? insight.business : undefined,
          interest: insight.interest !== 'Belum diketahui' ? insight.interest : undefined,
          stage: insight.stage,
        },
      });
    }

    // Kirim ke kanal asli — hasil jujur: UI harus tahu bila gagal.
    const sent = await sendConversationText(prisma as any, ctx.organizationId, {
      channelType: conv.channelType,
      channelAccountId: (conv as any).channelAccountId ?? null,
      customer: {
        phone: conv.customer.phone,
        waLid: (conv.customer as any).waLid ?? null,
      },
    }, text);
    let metadata = message.metadata;
    if (sent.sentVia) {
      metadata = mergeMessageMetadata(message.metadata, {
        sentVia: sent.sentVia,
        ...(sent.ok ? {} : { error: sent.error }),
        ...(sent.externalMessageId ? { externalMessageId: sent.externalMessageId } : {}),
      });
      await prisma.conversationMessage.update({
        where: { id: message.id },
        data: { metadata },
      }).catch((e) => console.error('[inbox] simpan status kirim gagal:', (e as Error).message));
      if (!sent.ok) {
        console.error(`[inbox] kirim keluar ${sent.channel} gagal:`, sent.error);
      }
    }
    const waSent = sent.channel === 'WHATSAPP' ? sent.ok : false;
    const waError = sent.channel === 'WHATSAPP' ? sent.error : null;
    const fbSent = sent.channel === 'FACEBOOK' ? sent.ok : false;
    const fbError = sent.channel === 'FACEBOOK' ? sent.error : null;
    const igSent = sent.channel === 'INSTAGRAM' ? sent.ok : false;
    const igError = sent.channel === 'INSTAGRAM' ? sent.error : null;

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'SEND_MESSAGE',
      module: 'INBOX',
      description: `${asWoo ? 'Woo' : ctx.name} mengirim pesan ke ${conv.customer.name}`,
      ipAddress: getClientIp(req),
    });

    // siarkan real-time ke semua client inbox organisasi ini
    try {
      const { publishMessage } = await import('@/lib/realtime');
      publishMessage(ctx.organizationId, {
        id: message.id,
        conversationId: message.conversationId,
        senderType: message.senderType,
        sender: sender ? { name: sender.name } : null,
        body: message.body,
        createdAt: message.createdAt instanceof Date ? message.createdAt.toISOString() : String(message.createdAt),
        messageType: message.messageType,
        metadata,
      });
    } catch {}

    return apiOk(
      { ...message, metadata, sender, waSent, waError, fbSent, fbError, igSent, igError },
      201,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengirim pesan.', 500);
  }
}
