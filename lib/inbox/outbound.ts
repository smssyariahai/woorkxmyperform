// Pengiriman keluar Inbox Fase 2 (2026-12-11): satu jalur dispatch
// teks per kanal (WhatsApp / Facebook Messenger / Instagram) dipakai
// balasan agen, kirim ulang (retry), dan auto-responder jam kerja —
// supaya status gagal jujur dan konsisten di semua permukaan.
//
// Sebelum Fase 2, balasan ke percakapan FACEBOOK hanya tersimpan lokal
// (tidak pernah dikirim, tidak ada status gagal). Sekarang dikirim via
// Graph API memakai token Page dari ChannelAccount tenant yang benar:
// akun asal percakapan (Conversation.channelAccountId, diisi webhook)
// didahulukan; data lama tanpa akun asal jatuh ke akun CONNECTED
// terakhir tipe channel itu (pola IG Fase 1).
//
// Token tidak pernah masuk hasil/metadata/log dari modul ini.
import { sendFbMessage } from '../meta';
import { metaRecipientId } from '../crm/identity';
import type { AttachmentKind } from './attachment';

export interface OutboundClient {
  channel: {
    findFirst(args: any): Promise<{ id: string } | null>;
  };
  channelAccount: {
    findFirst(args: any): Promise<{ id: string; credentials: string; externalId: string | null } | null>;
  };
}

export interface OutboundConversation {
  channelType: string;
  channelAccountId?: string | null;
  customer: { phone: string | null; waLid?: string | null; channelIdentity?: string | null };
}

export interface OutboundResult {
  /** Kanal yang dicoba; null = tidak ada pengiriman eksternal (mis. WEBSITE). */
  channel: 'WHATSAPP' | 'FACEBOOK' | 'INSTAGRAM' | null;
  ok: boolean;
  error: string | null;
  externalMessageId?: string;
  /** Nilai metadata.sentVia yang jujur untuk disimpan di pesan. */
  sentVia: string | null;
}

export interface OutboundDeps {
  sendWaText?: (
    orgId: string,
    to: { phone: string | null; waLid: string | null },
    text: string,
  ) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
  sendFb?: typeof sendFbMessage;
  sendIg?: (creds: Record<string, any>, recipientId: string, text: string) => Promise<{
    ok: boolean;
    error?: string;
    messageId?: string;
  }>;
}

function parseCreds(raw: string | null | undefined): Record<string, any> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Akun channel terhubung untuk outbound: akun asal percakapan bila ada
 * dan masih CONNECTED milik kantor+tipe ini, selain itu akun CONNECTED
 * terakhir tipe tersebut.
 */
export async function resolveOutboundAccount(
  client: OutboundClient,
  organizationId: string,
  channelType: string,
  channelAccountId?: string | null,
): Promise<{ id: string; credentials: string; externalId: string | null } | null> {
  const channel = await client.channel.findFirst({
    where: { organizationId, type: channelType },
    select: { id: true },
  });
  if (!channel) return null;
  if (channelAccountId) {
    const origin = await client.channelAccount.findFirst({
      where: {
        id: channelAccountId,
        organizationId,
        channelId: channel.id,
        status: 'CONNECTED',
      },
      select: { id: true, credentials: true, externalId: true },
    });
    if (origin) return origin;
  }
  return client.channelAccount.findFirst({
    where: { organizationId, channelId: channel.id, status: 'CONNECTED' },
    orderBy: { connectedAt: 'desc' },
    select: { id: true, credentials: true, externalId: true },
  });
}

async function defaultSendIg(
  creds: Record<string, any>,
  recipientId: string,
  text: string,
): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  // sendIgDmUnified hanya ada di lib/meta-instagram versi Unified (staging);
  // versi classic yang ter-push ke GitHub/PC tidak mengekspornya. Akses
  // opsional agar build PC tidak pecah — di PC jalur classic yang dipakai.
  const mod = (await import('../meta-instagram')) as typeof import('../meta-instagram') & {
    sendIgDmUnified?: (
      systemUserToken: string,
      igId: string,
      recipientId: string,
      text: string,
    ) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
  };
  const { sendIgDm, sendIgDmViaPage, sendIgDmUnified } = mod;
  if (creds.systemUserToken && creds.igId && sendIgDmUnified) {
    return sendIgDmUnified(creds.systemUserToken, String(creds.igId), recipientId, text);
  }
  if (creds.igUserToken) return sendIgDm(creds.igUserToken, recipientId, text);
  if (creds.pageAccessToken) return sendIgDmViaPage(creds.pageAccessToken, recipientId, text);
  return { ok: false, error: 'Kredensial Instagram tidak ditemukan.' };
}

/**
 * Kirim teks ke pelanggan sesuai kanal percakapan. Tidak pernah
 * melempar: kegagalan dikembalikan sebagai { ok:false, error } agar
 * pemanggil menyimpan status jujur di metadata pesan.
 */
export async function sendConversationText(
  client: OutboundClient,
  organizationId: string,
  conv: OutboundConversation,
  text: string,
  deps: OutboundDeps = {},
): Promise<OutboundResult> {
  const type = conv.channelType;
  try {
    if (type === 'WHATSAPP') {
      const send =
        deps.sendWaText ??
        (async (orgId, to, body) => {
          const { sendText } = await import('../wa/manager');
          return sendText(orgId, to, body);
        });
      const res = await send(
        organizationId,
        { phone: conv.customer.phone, waLid: conv.customer.waLid ?? null },
        text,
      );
      return {
        channel: 'WHATSAPP',
        ok: res.ok,
        error: res.ok ? null : (res.error ?? 'Gagal mengirim via WhatsApp'),
        externalMessageId: res.messageId,
        sentVia: res.ok ? 'whatsapp' : 'whatsapp_failed',
      };
    }

    if (type === 'FACEBOOK') {
      const recipientId = metaRecipientId(conv.customer) ?? '';
      if (!recipientId) {
        return {
          channel: 'FACEBOOK',
          ok: false,
          error: 'Penerima Messenger tidak diketahui.',
          sentVia: 'facebook_failed',
        };
      }
      const account = await resolveOutboundAccount(
        client,
        organizationId,
        'FACEBOOK',
        conv.channelAccountId,
      );
      if (!account) {
        return {
          channel: 'FACEBOOK',
          ok: false,
          error: 'Halaman Facebook belum terhubung.',
          sentVia: 'facebook_failed',
        };
      }
      const creds = parseCreds(account.credentials);
      const token = typeof creds.pageAccessToken === 'string' ? creds.pageAccessToken : '';
      if (!token) {
        return {
          channel: 'FACEBOOK',
          ok: false,
          error: 'Token Halaman Facebook tidak ditemukan. Hubungkan ulang di menu Saluran.',
          sentVia: 'facebook_failed',
        };
      }
      const res = await (deps.sendFb ?? sendFbMessage)(token, recipientId, text);
      return {
        channel: 'FACEBOOK',
        ok: res.ok,
        error: res.ok ? null : (res.error ?? 'Gagal mengirim via Facebook Messenger'),
        externalMessageId: res.messageId,
        sentVia: res.ok ? 'facebook' : 'facebook_failed',
      };
    }

    if (type === 'INSTAGRAM') {
      const recipientId = metaRecipientId(conv.customer) ?? '';
      if (!recipientId) {
        return {
          channel: 'INSTAGRAM',
          ok: false,
          error: 'Penerima DM tidak diketahui.',
          sentVia: 'instagram_failed',
        };
      }
      const account = await resolveOutboundAccount(
        client,
        organizationId,
        'INSTAGRAM',
        conv.channelAccountId,
      );
      if (!account) {
        return {
          channel: 'INSTAGRAM',
          ok: false,
          error: 'Akun Instagram belum terhubung.',
          sentVia: 'instagram_failed',
        };
      }
      const res = await (deps.sendIg ?? defaultSendIg)(
        parseCreds(account.credentials),
        recipientId,
        text,
      );
      return {
        channel: 'INSTAGRAM',
        ok: res.ok,
        error: res.ok ? null : (res.error ?? 'Gagal mengirim DM Instagram'),
        externalMessageId: res.messageId,
        sentVia: res.ok ? 'instagram' : 'instagram_failed',
      };
    }

    // WEBSITE / kanal lain: tidak ada pengiriman eksternal (perilaku lama).
    return { channel: null, ok: true, error: null, sentVia: null };
  } catch (e: any) {
    const channel =
      type === 'WHATSAPP' || type === 'FACEBOOK' || type === 'INSTAGRAM' ? type : null;
    return {
      channel,
      ok: false,
      error: e?.message || 'Gagal mengirim pesan.',
      sentVia: channel ? `${channel.toLowerCase()}_failed` : null,
    };
  }
}

export interface WaAttachmentDeps {
  sendWaImage?: (
    orgId: string,
    to: { phone: string | null; waLid: string | null },
    image: Buffer,
    caption?: string,
  ) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
  sendWaDocument?: (
    orgId: string,
    to: { phone: string | null; waLid: string | null },
    doc: Buffer,
    fileName: string,
    caption?: string,
    mime?: string,
  ) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
}

/** Kirim lampiran WhatsApp (gambar via sendImage, dokumen via sendDocument). */
export async function sendWaAttachment(
  organizationId: string,
  customer: { phone: string | null; waLid?: string | null },
  input: { kind: AttachmentKind; buffer: Buffer; fileName: string; mime: string; caption?: string },
  deps: WaAttachmentDeps = {},
): Promise<{ ok: boolean; error: string | null; externalMessageId?: string }> {
  const to = { phone: customer.phone, waLid: customer.waLid ?? null };
  try {
    if (input.kind === 'image') {
      const send =
        deps.sendWaImage ??
        (async (orgId, target, image, caption) => {
          const { sendImage } = await import('../wa/manager');
          return sendImage(orgId, target, image, caption);
        });
      const res = await send(organizationId, to, input.buffer, input.caption || undefined);
      return {
        ok: res.ok,
        error: res.ok ? null : (res.error ?? 'Gagal mengirim gambar via WhatsApp'),
        externalMessageId: res.messageId,
      };
    }
    const send =
      deps.sendWaDocument ??
      (async (orgId, target, doc, fileName, caption, mime) => {
        const { sendDocument } = await import('../wa/manager');
        return sendDocument(orgId, target, doc, fileName, caption, mime);
      });
    const res = await send(
      organizationId,
      to,
      input.buffer,
      input.fileName,
      input.caption || undefined,
      input.mime,
    );
    return {
      ok: res.ok,
      error: res.ok ? null : (res.error ?? 'Gagal mengirim dokumen via WhatsApp'),
      externalMessageId: res.messageId,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Gagal mengirim lampiran via WhatsApp.' };
  }
}
