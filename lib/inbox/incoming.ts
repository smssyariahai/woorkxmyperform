// Orkestrasi pesan masuk pelanggan (Fase 3 Inbox, 2026-12-11) —
// SATU urutan keputusan untuk WhatsApp + Facebook + Instagram:
//
//   0. CSAT (Fase 4, WhatsApp): rating 1-5 dalam jendela survei
//      ditangkap di sini — sebelum otomasi/BotFlow/AI — dan menghentikan
//      orkestrasi (tidak membuka kembali, tidak auto-assign). Balasan
//      non-rating diteruskan normal ke langkah berikutnya.
//   1. Aturan otomasi KEYWORD (assign/label/status/balas)
//   2. BotFlow kata kunci (WhatsApp saja, perilaku lama)
//   3. AI Woo (WA: maybeAiReply; FB/IG/WEBSITE: maybeChannelAiReply,
//      opt-in per kanal — WEBSITE dari WebsiteWidgetSettings.aiEnabled)
//   4. Auto-responder jam kerja (sambutan/di luar jam)
//   5. Auto-assign round-robin (hanya bila masih belum beragen)
//
// Balasan di langkah mana pun menekan balasan langkah berikutnya
// (tidak ada balasan ganda). Eskalasi AI ke manusia menekan
// auto-responder tetapi auto-assign tetap boleh mengisi agen dari
// pool/antrean tim. Assignment AUTO tidak memblokir bot/AI/auto-
// responder pesan berikutnya; MANUAL/AUTOMATION = handover.
// Catatan internal tidak pernah masuk jalur ini (bukan pesan).
// Kegagalan satu langkah tidak menggagalkan ingest pesan.
import { maybeAutoAssign } from './assignment';
import { runAutomationRules } from './automation';
import { maybeAutoReply } from './business-hours';
import type { OutboundDeps } from './outbound';
import type { ChannelAiDeps } from '../bot/ai-responder';

export interface IncomingResult {
  csatCaptured: boolean;
  automationReplied: boolean;
  botHandled: boolean;
  autoReplied: boolean;
  autoAssigned: boolean;
}

export async function processIncomingMessage(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    channelType: string;
    text: string;
    /** Id baris pesan masuk (idempotensi automation + kredit AI). */
    messageId: string;
    customerMessageCount: number;
    /** BotFlow+AI WA lama (hanya WhatsApp); return true bila menangani. */
    runWaBots?: () => Promise<boolean>;
    deps?: OutboundDeps & ChannelAiDeps;
    /** Fase 5: opt-in AI widget website (WebsiteWidgetSettings.aiEnabled). */
    websiteAiEnabled?: boolean;
    now?: Date;
  },
): Promise<IncomingResult> {
  const out: IncomingResult = {
    csatCaptured: false,
    automationReplied: false,
    botHandled: false,
    autoReplied: false,
    autoAssigned: false,
  };
  let handled = false;

  // 0. CSAT: rating ditangkap sebelum apa pun (Fase 4).
  if (args.channelType === 'WHATSAPP' && args.text.trim()) {
    const { captureCsatReply } = await import('./csat');
    const csat = await captureCsatReply(client, {
      organizationId: args.organizationId,
      conversationId: args.conversationId,
      text: args.text,
      deps: args.deps,
      now: args.now,
    }).catch(() => ({ captured: false as const, reason: 'error' as const }));
    if (csat.captured) {
      out.csatCaptured = true;
      return out;
    }
  }

  // 1. Aturan otomasi
  if (args.text.trim()) {
    const auto = await runAutomationRules(client, {
      organizationId: args.organizationId,
      conversationId: args.conversationId,
      triggerType: 'KEYWORD',
      value: args.text,
      eventKey: `msg:${args.messageId}`,
      deps: args.deps,
      now: args.now,
    }).catch(() => ({ replied: false, executedRuleIds: [] }));
    out.automationReplied = auto.replied;
    handled = auto.replied;
  }

  // 2+3. BotFlow/AI WhatsApp (jalur lama utuh) atau AI kanal Meta
  if (!handled) {
    if (args.channelType === 'WHATSAPP' && args.runWaBots) {
      out.botHandled = await args.runWaBots().catch(() => false);
      handled = out.botHandled;
    } else if (
      args.channelType === 'FACEBOOK' ||
      args.channelType === 'INSTAGRAM' ||
      args.channelType === 'WEBSITE'
    ) {
      const { maybeChannelAiReply } = await import('./ai-channel');
      const ai = await maybeChannelAiReply(client, {
        organizationId: args.organizationId,
        conversationId: args.conversationId,
        text: args.text,
        idempotencyKey: `${args.channelType === 'WEBSITE' ? 'web' : 'meta'}:${args.messageId}`,
        enabledOverride: args.channelType === 'WEBSITE' ? args.websiteAiEnabled === true : undefined,
        deps: args.deps,
        now: args.now,
      }).catch(() => ({ handled: false as const, reason: 'error' }));
      out.botHandled = ai.handled;
      handled = ai.handled;
    }
  }

  // 4. Auto-responder jam kerja
  if (!handled) {
    const res = await maybeAutoReply(client, {
      organizationId: args.organizationId,
      conversationId: args.conversationId,
      customerMessageCount: args.customerMessageCount,
      handledByBot: false,
      deps: args.deps,
      now: args.now,
    }).catch(() => null);
    out.autoReplied = !!res;
  }

  // 5. Auto-assign round-robin (tidak menimpa assignment yang ada)
  const assign = await maybeAutoAssign(client, args.organizationId, args.conversationId).catch(
    () => ({ assigned: false as const, reason: 'error' }),
  );
  out.autoAssigned = assign.assigned;
  return out;
}
