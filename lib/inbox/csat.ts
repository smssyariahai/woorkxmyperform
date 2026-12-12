// CSAT WhatsApp Fase 4 — kirim survei setelah RESOLVED + tangkap
// rating. Aturan lengkap: lib/inbox/csat-meta.ts.
import { csatSettingsFromRow, parseCsatRating } from './csat-meta';
import { normalizePhone } from '../wa/phone';
import type { OutboundDeps } from './outbound';

export { parseCsatRating };

/** Nomor WA valid untuk survei/broadcast: ternormalisasi 62 + 9-13 digit. */
export function isValidWaPhone(phone: string | null | undefined): boolean {
  if (!phone || phone.startsWith('meta:')) return false;
  const n = normalizePhone(phone);
  return !!n && /^62\d{8,13}$/.test(n);
}

export type CsatSendResult =
  | { sent: true; surveyId: string }
  | { sent: false; reason: string; surveyId?: string };

/**
 * Kirim survei CSAT untuk percakapan yang baru RESOLVED.
 * Tidak pernah melempar; kegagalan tercatat FAILED + error jujur.
 */
export async function maybeSendCsat(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    deps?: OutboundDeps;
    now?: Date;
  },
): Promise<CsatSendResult> {
  const now = args.now ?? new Date();
  try {
    if (!client.csatSurvey || !client.inboxSettings) {
      return { sent: false, reason: 'tenant_only' };
    }
    const settingsRow = await client.inboxSettings.findUnique({
      where: { organizationId: args.organizationId },
    });
    const settings = csatSettingsFromRow(settingsRow);
    if (!settings.csatEnabled) return { sent: false, reason: 'disabled' };

    const conv = await client.conversation.findFirst({
      where: { id: args.conversationId, organizationId: args.organizationId },
      include: { customer: { select: { id: true, phone: true, waLid: true, waOptOut: true } } },
    });
    if (!conv) return { sent: false, reason: 'not_found' };
    if (conv.channelType !== 'WHATSAPP') return { sent: false, reason: 'not_whatsapp' };
    if (conv.status !== 'RESOLVED') return { sent: false, reason: 'not_resolved' };
    if (conv.customer.waOptOut) return { sent: false, reason: 'opt_out' };
    if (!isValidWaPhone(conv.customer.phone)) return { sent: false, reason: 'invalid_phone' };

    // Cooldown + anti-spam resolved berulang: survei terakhir pelanggan
    // ini (SENT/ANSWERED/FAILED) dalam cooldown, atau survei yang masih
    // menunggu jawaban, menahan pengiriman baru.
    const cooldownStart = new Date(now.getTime() - settings.csatCooldownDays * 86_400_000);
    const recent = await client.csatSurvey.findFirst({
      where: {
        organizationId: args.organizationId,
        customerId: conv.customerId,
        status: { in: ['SENT', 'ANSWERED', 'FAILED'] },
        createdAt: { gte: cooldownStart },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, expiresAt: true },
    });
    if (recent) {
      const stillOpen =
        recent.status === 'SENT' && recent.expiresAt && recent.expiresAt > now;
      return { sent: false, reason: stillOpen ? 'pending_survey' : 'cooldown' };
    }

    const question = settings.csatQuestion;
    const send =
      args.deps?.sendWaText ??
      (async (orgId: string, to: any, body: string) => {
        const { sendText } = await import('../wa/manager');
        return sendText(orgId, to, body);
      });
    const res = await send(
      args.organizationId,
      { phone: conv.customer.phone, waLid: conv.customer.waLid ?? null },
      question,
    ).catch((e: any) => ({ ok: false, error: e?.message || 'Gagal mengirim survei CSAT.' }));

    const survey = await client.csatSurvey.create({
      data: {
        organizationId: args.organizationId,
        conversationId: conv.id,
        customerId: conv.customerId,
        agentId: conv.assigneeId ?? null,
        channelType: 'WHATSAPP',
        status: res.ok ? 'SENT' : 'FAILED',
        error: res.ok ? null : (res.error ?? 'Gagal mengirim survei CSAT.'),
        sentAt: res.ok ? now : null,
        expiresAt: res.ok ? new Date(now.getTime() + settings.csatWindowHours * 3_600_000) : null,
        createdAt: now,
      },
    });

    // Jejak di thread sebagai pesan WOO bertanda csat (tidak dihitung
    // first response; status kirim jujur).
    await client.conversationMessage
      .create({
        data: {
          conversationId: conv.id,
          senderType: 'WOO',
          body: question,
          metadata: JSON.stringify({
            csat: true,
            csatSurveyId: survey.id,
            sentVia: res.ok ? 'whatsapp' : 'whatsapp_failed',
            ...(res.ok ? {} : { error: res.error ?? 'Gagal mengirim survei CSAT.' }),
          }),
          createdAt: now,
        },
      })
      .catch(() => null);

    if (!res.ok) {
      console.error('[csat] kirim survei gagal:', res.error);
      return { sent: false, reason: 'send_failed', surveyId: survey.id };
    }
    return { sent: true, surveyId: survey.id };
  } catch (e: any) {
    console.error('[csat] maybeSendCsat gagal:', e?.message ?? e);
    return { sent: false, reason: 'error' };
  }
}

export type CsatCaptureResult =
  | { captured: true; surveyId: string; score: number }
  | { captured: false; reason: 'no_survey' | 'not_rating' | 'expired' | 'error' };

/**
 * Tangkap balasan rating SEBELUM otomasi/BotFlow/AI. Non-rating =
 * { captured:false, reason:'not_rating' } dan pesan diteruskan normal;
 * survei kedaluwarsa ditandai EXPIRED lalu pesan diteruskan normal.
 */
export async function captureCsatReply(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    text: string;
    deps?: OutboundDeps;
    now?: Date;
  },
): Promise<CsatCaptureResult> {
  const now = args.now ?? new Date();
  try {
    if (!client.csatSurvey) return { captured: false, reason: 'no_survey' };
    const survey = await client.csatSurvey.findFirst({
      where: {
        organizationId: args.organizationId,
        conversationId: args.conversationId,
        status: 'SENT',
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!survey) return { captured: false, reason: 'no_survey' };
    if (survey.expiresAt && survey.expiresAt <= now) {
      await client.csatSurvey.update({
        where: { id: survey.id },
        data: { status: 'EXPIRED' },
      });
      return { captured: false, reason: 'expired' };
    }
    const rating = parseCsatRating(args.text);
    if (!rating) return { captured: false, reason: 'not_rating' };

    // Klaim atomik SENT -> ANSWERED: balasan dobel tidak menimpa skor.
    const claimed = await client.csatSurvey.updateMany({
      where: { id: survey.id, status: 'SENT' },
      data: {
        status: 'ANSWERED',
        score: rating.score,
        comment: rating.comment,
        answeredAt: now,
      },
    });
    if (claimed.count !== 1) return { captured: false, reason: 'no_survey' };

    // Ucapan terima kasih singkat (best-effort; skor sudah tercatat).
    const conv = await client.conversation.findFirst({
      where: { id: args.conversationId, organizationId: args.organizationId },
      include: { customer: { select: { phone: true, waLid: true } } },
    });
    if (conv && isValidWaPhone(conv.customer.phone)) {
      const thanks = `Terima kasih atas penilaian ${rating.score}/5 Anda. Masukan Anda membantu kami meningkatkan layanan.`;
      const send =
        args.deps?.sendWaText ??
        (async (orgId: string, to: any, body: string) => {
          const { sendText } = await import('../wa/manager');
          return sendText(orgId, to, body);
        });
      const res = await send(
        args.organizationId,
        { phone: conv.customer.phone, waLid: conv.customer.waLid ?? null },
        thanks,
      ).catch((e: any) => ({ ok: false, error: e?.message }));
      await client.conversationMessage
        .create({
          data: {
            conversationId: conv.id,
            senderType: 'WOO',
            body: thanks,
            metadata: JSON.stringify({
              csat: true,
              csatThanks: true,
              csatSurveyId: survey.id,
              sentVia: res.ok ? 'whatsapp' : 'whatsapp_failed',
            }),
            createdAt: now,
          },
        })
        .catch(() => null);
    }
    return { captured: true, surveyId: survey.id, score: rating.score };
  } catch (e: any) {
    console.error('[csat] captureCsatReply gagal:', e?.message ?? e);
    return { captured: false, reason: 'error' };
  }
}

/** Tandai survei SENT yang lewat jendela sebagai EXPIRED (cron/pasif). */
export async function expireDueCsatSurveys(client: any, now: Date = new Date()): Promise<number> {
  if (!client.csatSurvey?.updateMany) return 0;
  const res = await client.csatSurvey
    .updateMany({
      where: { status: 'SENT', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    })
    .catch(() => ({ count: 0 }));
  return res.count;
}
