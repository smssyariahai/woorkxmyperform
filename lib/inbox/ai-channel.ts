// AI reply Woo untuk Facebook + Instagram (Fase 3 Inbox, 2026-12-11).
//
// Default MATI per kanal (InboxSettings.aiFacebookEnabled /
// aiInstagramEnabled) — tenant lama tidak berubah; admin mengaktifkan
// eksplisit di Saluran. Gerbang berurutan:
//   1. Toggle kanal ON
//   2. botEnabled percakapan (handover manusia mematikan)
//   3. Belum dipegang manusia (assignee MANUAL/AUTOMATION; assignment
//      AUTO round-robin tidak memblokir)
//   4. Jam kerja: bila jam kerja aktif dan di luar jam, AI diam dan
//      auto-responder "di luar jam" yang menjawab (urutan incoming)
//   5. Eskalasi eksplisit pelanggan (minta admin/manusia) -> antrean
//      tim + status NEW, tanpa balasan AI
//   6. Gerbang AI bersama WA (global 9Router, Bot owner, saldo) di
//      lib/bot/ai-responder.ts generateChannelAiReply
// Balasan terkirim via outbound Fase 2 (FB Graph API / IG termasuk
// sendIgDmUnified untuk akun Unified) dengan status gagal jujur di
// metadata; gagal kirim = kredit di-refund. Token tidak pernah masuk
// metadata/log. Instagram: jalur kode sama, terverifikasi mock —
// akun IG staging/PC belum terhubung, tidak diklaim live.
//
// Pemanggil WAJIB dalam konteks tenant (webhook Meta runWithTenant)
// karena gerbang kredit memakai proxy prisma.
import {
  generateChannelAiReply,
  finalizeChannelAiCharge,
  refundChannelAiCharge,
  type ChannelAiDeps,
} from '../bot/ai-responder';
import { assignmentSettingsFromRow } from './assignment-meta';
import { isWithinBusinessHours, settingsFromRow } from './business-hours-meta';
import { mergeMessageMetadata } from './attachment';
import { sendConversationText, type OutboundDeps } from './outbound';

const ESCALATION_RE =
  /\b(admin|manusia|cs|customer service|agen|agent|operator|petugas|staf|staff)\b/i;

export type ChannelAiResult =
  | { handled: true; kind: 'replied' | 'send-failed' | 'escalated'; reply?: string }
  | { handled: false; reason: string };

export async function maybeChannelAiReply(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    text: string;
    /** Idempotensi kredit: id pesan masuk / id eksternal Meta. */
    idempotencyKey: string;
    /** Fase 5 WEBSITE: opt-in dari WebsiteWidgetSettings.aiEnabled
     *  (bukan InboxSettings). undefined = pakai toggle InboxSettings. */
    enabledOverride?: boolean;
    now?: Date;
    deps?: OutboundDeps & ChannelAiDeps;
  },
): Promise<ChannelAiResult> {
  try {
    const conv = await client.conversation.findFirst({
      where: { id: args.conversationId, organizationId: args.organizationId },
      include: { customer: { select: { name: true, phone: true, waLid: true } } },
    });
    if (!conv) return { handled: false, reason: 'not-found' };
    if (
      conv.channelType !== 'FACEBOOK' &&
      conv.channelType !== 'INSTAGRAM' &&
      conv.channelType !== 'WEBSITE'
    ) {
      return { handled: false, reason: 'channel-not-supported' };
    }
    const row = await client.inboxSettings.findUnique({
      where: { organizationId: args.organizationId },
    });
    const settings = assignmentSettingsFromRow(row);
    const enabled =
      args.enabledOverride ??
      (conv.channelType === 'FACEBOOK'
        ? settings.aiFacebookEnabled
        : conv.channelType === 'INSTAGRAM'
          ? settings.aiInstagramEnabled
          : false);
    if (!enabled) return { handled: false, reason: 'channel-ai-off' };
    if (!conv.botEnabled) return { handled: false, reason: 'conv-off' };
    if (conv.assigneeId && conv.assignmentSource !== 'AUTO') {
      return { handled: false, reason: 'assigned-to-agent' };
    }
    const hours = settingsFromRow(row);
    if (hours.enabled && !isWithinBusinessHours(hours, args.now ?? new Date())) {
      return { handled: false, reason: 'outside-business-hours' };
    }
    if (!args.text.trim()) return { handled: false, reason: 'empty' };

    // Eskalasi eksplisit ke manusia: antrean tim, status NEW.
    if (ESCALATION_RE.test(args.text)) {
      await client.conversation.update({
        where: { id: conv.id },
        data: {
          assignedTo: 'TEAM',
          assigneeId: null,
          assignmentSource: 'TEAM',
          status: 'NEW',
        },
      });
      await client.conversationMessage.create({
        data: {
          conversationId: conv.id,
          senderType: 'SYSTEM',
          body: 'Pelanggan meminta bantuan manusia — diteruskan ke tim.',
        },
      }).catch(() => {});
      return { handled: true, kind: 'escalated' };
    }

    const gen = await generateChannelAiReply(
      args.organizationId,
      {
        conversationId: conv.id,
        text: args.text,
        idempotencyKey: args.idempotencyKey,
      },
      args.deps,
    );
    if (!gen.ok) return { handled: false, reason: gen.reason };

    const saved = await client.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: 'WOO',
        body: gen.reply,
        metadata: JSON.stringify({ aiBot: true, model: gen.model, channel: conv.channelType }),
      },
    });
    await client.conversation.update({
      where: { id: conv.id },
      data: { lastMessageAt: new Date() },
    });
    const res = await sendConversationText(
      client,
      args.organizationId,
      {
        channelType: conv.channelType,
        channelAccountId: conv.channelAccountId ?? null,
        customer: conv.customer,
      },
      gen.reply,
      args.deps,
    );
    await client.conversationMessage.update({
      where: { id: saved.id },
      data: {
        metadata: mergeMessageMetadata(saved.metadata, {
          ...(res.sentVia ? { sentVia: res.sentVia } : {}),
          ...(res.ok ? {} : { error: res.error }),
          ...(res.externalMessageId ? { externalMessageId: res.externalMessageId } : {}),
        }),
      },
    });
    if (!res.ok) {
      await refundChannelAiCharge(gen.usageId, res.error ?? 'Kirim gagal', args.deps);
      return { handled: true, kind: 'send-failed', reply: gen.reply };
    }
    await finalizeChannelAiCharge(gen.usageId, args.deps);
    try {
      const { publishMessage, publishConversation } = await import('../realtime');
      publishMessage(args.organizationId, {
        id: saved.id,
        conversationId: conv.id,
        senderType: 'WOO',
        sender: { name: 'Woo AI-Agent' },
        body: gen.reply,
        createdAt: new Date().toISOString(),
      });
      publishConversation(args.organizationId, conv.id);
    } catch {}
    return { handled: true, kind: 'replied', reply: gen.reply };
  } catch (e) {
    console.error('[inbox] AI kanal gagal:', (e as Error).message);
    return { handled: false, reason: 'error' };
  }
}
