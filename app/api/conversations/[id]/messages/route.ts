import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { messageSchema } from '@/lib/validation';
import { aiService } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** POST /api/conversations/:id/messages — kirim pesan (agent / Woo) */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json();
    const parsed = messageSchema.safeParse(body);
    if (!parsed.success) return apiErr('Pesan tidak valid.', 422);
    const asWoo = body.asWoo === true;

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
        body: parsed.data.body.trim(),
      },
    });
    // ConversationMessage TIDAK punya relasi `sender` di tenant client
    // (Lapisan F) — pengirimnya user yang sedang login (atau Woo).
    const sender = asWoo ? null : { id: ctx.userId, name: ctx.name };

    // Balasan (agen/Woo) berarti percakapan sedang ditangani → Proses.
    // Bila sebelumnya Selesai lalu dibalas manual, ikut terbuka kembali sebagai Proses.
    // Balasan manual agen manusia = ambil alih → bot AI nonaktif di percakapan ini.
    await prisma.conversation.update({
      where: { id: conv.id },
      data: {
        lastMessageAt: new Date(),
        ...(conv.status !== 'IN_PROGRESS' ? { status: 'IN_PROGRESS' } : {}),
        ...(!asWoo ? { botEnabled: false } : {}),
      },
    });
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

    // Kirim via WhatsApp asli — hasil jujur: UI harus tahu bila gagal.
    let waSent = false;
    let waError: string | null = null;
    if (conv.channelType === 'WHATSAPP') {
      try {
        const { sendText } = await import('@/lib/wa/manager');
        const res = await sendText(
          ctx.organizationId,
          { phone: conv.customer.phone, waLid: (conv.customer as any).waLid ?? null },
          parsed.data.body.trim()
        );
        waSent = res.ok;
        waError = res.ok ? null : (res.error ?? 'Gagal mengirim via WhatsApp');
        await prisma.conversationMessage.update({
          where: { id: message.id },
          data: {
            metadata: JSON.stringify(
              res.ok ? { sentVia: 'whatsapp' } : { sentVia: 'whatsapp_failed', error: waError }
            ),
          },
        });
      } catch (e) {
        waError = 'Gagal mengirim via WhatsApp: ' + (e as Error).message;
        console.error('[wa] kirim keluar gagal:', waError);
        await prisma.conversationMessage.update({
          where: { id: message.id },
          data: { metadata: JSON.stringify({ sentVia: 'whatsapp_failed', error: waError }) },
        }).catch(() => {});
      }
    }

    // Kirim DM Instagram asli — jalur Unified (system user token), jalur
    // direct klasik (token IG), jalur lama via Halaman Facebook
    // (pageAccessToken), atau jalur bridge InPY (source 'ig-bridge':
    // balasan masuk antrean, dikirim bridge saat polling outbox).
    // Hasil jujur, best-effort.
    let igSent = false;
    let igError: string | null = null;
    let igQueued = false;
    if (conv.channelType === 'INSTAGRAM') {
      try {
        const igChannel = await prisma.channel.findFirst({
          where: { organizationId: ctx.organizationId, type: 'INSTAGRAM' },
          select: { id: true },
        });
        const account = igChannel
          ? await prisma.channelAccount.findFirst({
              where: { organizationId: ctx.organizationId, channelId: igChannel.id, status: 'CONNECTED' },
              orderBy: { connectedAt: 'desc' },
              select: { credentials: true },
            })
          : null;
        const creds = account ? JSON.parse(account.credentials || '{}') : {};
        // penerima = IGSID (phone pelanggan Meta disimpan sebagai 'meta:<id>')
        const recipientId = String(conv.customer.phone || '').replace(/^meta:/, '');
        if (!recipientId) {
          igError = 'Penerima DM tidak diketahui.';
        } else if (!account) {
          igError = 'Akun Instagram belum terhubung.';
        } else if (creds.source === 'ig-bridge') {
          // Jalur bridge InPY (instagrapi): balasan MASUK ANTREAN, dikirim
          // bridge saat polling outbox berikutnya (~12 detik). Thread IG
          // diambil dari pesan masuk terakhir di percakapan ini.
          const lastIn = await prisma.conversationMessage.findFirst({
            where: { conversationId: conv.id, senderType: 'CUSTOMER' },
            orderBy: { createdAt: 'desc' },
            select: { metadata: true },
          });
          let threadId: string | null = null;
          try {
            const md = JSON.parse(lastIn?.metadata || '{}');
            if (md.igThreadId) threadId = String(md.igThreadId);
          } catch {}
          if (!threadId) {
            igError = 'Thread Instagram belum ada — balasan hanya bisa dikirim setelah pelanggan mengirim DM.';
          } else {
            await prisma.conversationMessage.update({
              where: { id: message.id },
              data: {
                metadata: JSON.stringify({
                  sentVia: 'instagram_bridge_queued',
                  igThreadId: threadId,
                  igRecipientId: recipientId,
                  igAccountExternalId: String(creds.igUserId || ''),
                }),
              },
            });
            igQueued = true;
          }
        } else {
          const { sendIgDm, sendIgDmViaPage, sendIgDmUnified } = await import('@/lib/meta-instagram');
          const res =
            creds.systemUserToken && creds.igId
              ? await sendIgDmUnified(creds.systemUserToken, creds.igId, recipientId, parsed.data.body.trim())
              : creds.igUserToken
                ? await sendIgDm(creds.igUserToken, recipientId, parsed.data.body.trim())
                : creds.pageAccessToken
                  ? await sendIgDmViaPage(creds.pageAccessToken, recipientId, parsed.data.body.trim())
                  : { ok: false, error: 'Kredensial Instagram tidak ditemukan.' };
          igSent = res.ok;
          igError = res.ok ? null : (res.error ?? 'Gagal mengirim DM Instagram');
        }
        // Bila sudah masuk antrean bridge, metadata sudah ditulis di atas.
        if (!igQueued) {
          await prisma.conversationMessage.update({
            where: { id: message.id },
            data: {
              metadata: JSON.stringify(
                igSent ? { sentVia: 'instagram' } : { sentVia: 'instagram_failed', error: igError }
              ),
            },
          });
        }
      } catch (e) {
        igError = 'Gagal mengirim DM Instagram: ' + (e as Error).message;
        console.error('[ig] kirim keluar gagal:', igError);
        await prisma.conversationMessage.update({
          where: { id: message.id },
          data: { metadata: JSON.stringify({ sentVia: 'instagram_failed', error: igError }) },
        }).catch(() => {});
      }
    }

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
      });
    } catch {}

    return apiOk({ ...message, sender, waSent, waError, igSent, igError, igQueued }, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengirim pesan.', 500);
  }
}
