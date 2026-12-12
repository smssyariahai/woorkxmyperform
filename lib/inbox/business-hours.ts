// Auto-responder jam kerja sisi server (Fase 2 Inbox, 2026-12-11).
// Aturan + tipe murni di business-hours-meta.ts (aman untuk client);
// file ini hanya maybeAutoReply yang menyentuh DB + pengiriman kanal.
import { mergeMessageMetadata } from './attachment';
import { sendConversationText, type OutboundClient, type OutboundDeps } from './outbound';
import {
  decideAutoReply,
  settingsFromRow,
  type AutoReplyKind,
} from './business-hours-meta';

export * from './business-hours-meta';

export interface AutoReplyClient extends OutboundClient {
  inboxSettings: {
    findUnique(args: any): Promise<any>;
  };
  conversation: {
    findFirst(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
  conversationMessage: {
    count(args: any): Promise<number>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
}

/**
 * Terapkan auto-responder untuk satu pesan masuk pelanggan yang sudah
 * tersimpan. Mengembalikan jenis yang terkirim/dicoba, atau null.
 * Tidak pernah melempar ke pemanggil (webhook/handler WA) — kegagalan
 * dicatat di metadata pesan auto-reply + console.
 *
 * `customerMessageCount` = jumlah pesan pelanggan di percakapan
 * TERMASUK yang baru masuk (1 = pertama).
 */
export async function maybeAutoReply(
  client: AutoReplyClient,
  args: {
    organizationId: string;
    conversationId: string;
    customerMessageCount: number;
    handledByBot: boolean;
    now?: Date;
    deps?: OutboundDeps;
  },
): Promise<{ kind: AutoReplyKind; ok: boolean; messageId: string } | null> {
  try {
    const row = await client.inboxSettings.findUnique({
      where: { organizationId: args.organizationId },
    });
    const settings = settingsFromRow(row);
    if (!settings.enabled) return null;

    const conv = await client.conversation.findFirst({
      where: { id: args.conversationId, organizationId: args.organizationId },
      include: { customer: { select: { phone: true, waLid: true } } },
    });
    if (!conv) return null;

    const now = args.now ?? new Date();
    const decision = decideAutoReply({
      settings,
      now,
      isFirstCustomerMessage: args.customerMessageCount <= 1,
      conversation: {
        botEnabled: conv.botEnabled ?? true,
        // Fase 3: assignment AUTO (round-robin) bukan handover manusia
        // — sambutan/di luar jam tetap boleh; MANUAL/AUTOMATION blokir.
        assigneeId: conv.assignmentSource === 'AUTO' ? null : (conv.assigneeId ?? null),
        lastAutoReplyAt: conv.lastAutoReplyAt ?? null,
        lastAutoReplyKind: conv.lastAutoReplyKind ?? null,
      },
      handledByBot: args.handledByBot,
    });
    if (!decision.kind) return null;

    const saved = await client.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: 'WOO',
        body: decision.message,
        metadata: JSON.stringify({ autoReply: decision.kind }),
      },
    });
    // Cooldown dibakar sejak percobaan (lihat aturan 3 di kepala file).
    await client.conversation.update({
      where: { id: conv.id },
      data: { lastAutoReplyAt: now, lastAutoReplyKind: decision.kind, lastMessageAt: now },
    });

    const res = await sendConversationText(
      client,
      args.organizationId,
      {
        channelType: conv.channelType,
        channelAccountId: conv.channelAccountId ?? null,
        customer: conv.customer,
      },
      decision.message,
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
    try {
      const { publishMessage, publishConversation } = await import('../realtime');
      publishMessage(args.organizationId, {
        id: saved.id,
        conversationId: conv.id,
        senderType: 'WOO',
        sender: { name: 'Woo AI-Agent' },
        body: decision.message,
        createdAt: now.toISOString(),
        metadata: mergeMessageMetadata(saved.metadata, {
          ...(res.sentVia ? { sentVia: res.sentVia } : {}),
          ...(res.ok ? {} : { error: res.error }),
        }),
      });
      publishConversation(args.organizationId, conv.id);
    } catch {}
    return { kind: decision.kind, ok: res.ok, messageId: saved.id };
  } catch (e) {
    console.error('[inbox] auto-responder gagal:', (e as Error).message);
    return null;
  }
}
