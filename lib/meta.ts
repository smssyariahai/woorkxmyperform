/**
 * Integrasi Meta (Facebook & Instagram) via OAuth Login.
 * Butuh META_APP_ID & META_APP_SECRET di environment.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const GRAPH_VERSION = 'v21.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const OAUTH_DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;

export function metaConfigured(): boolean {
  return !!(process.env.META_APP_ID && process.env.META_APP_SECRET);
}

function appUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    'https://woork-saas.xsramazys.dev'
  ).replace(/\/$/, '');
}

export function metaRedirectUri(): string {
  return `${appUrl()}/api/channels/meta/callback`;
}

const SCOPES = {
  facebook: [
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_metadata',
    'pages_messaging',
  ],
  // Instagram Business dihubungkan via Halaman Facebook tertaut, jadi pakai scope pages_* yang sama.
  // (instagram_basic & instagram_manage_messages sudah deprecated/tidak valid di Facebook Login.)
  instagram: [
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_metadata',
    'pages_messaging',
  ],
} as const;

export type MetaProvider = keyof typeof SCOPES;

/** URL otorisasi Meta untuk memulai login. */
export function metaAuthUrl(provider: MetaProvider, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID || '',
    redirect_uri: metaRedirectUri(),
    scope: SCOPES[provider].join(','),
    state,
    response_type: 'code',
  });
  return `${OAUTH_DIALOG}?${params.toString()}`;
}

/** Tukar authorization code -> short-lived user token. */
export async function exchangeCode(code: string): Promise<{ access_token: string; expires_in: number }> {
  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID || '',
    client_secret: process.env.META_APP_SECRET || '',
    redirect_uri: metaRedirectUri(),
    code,
  });
  const r = await fetch(`${GRAPH}/oauth/access_token?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal menukar kode otorisasi.');
  return j;
}

/** Perpanjang ke long-lived token (60 hari). */
export async function extendToken(shortToken: string): Promise<{ access_token: string; expires_in: number }> {
  const params = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: process.env.META_APP_ID || '',
    client_secret: process.env.META_APP_SECRET || '',
    fb_exchange_token: shortToken,
  });
  const r = await fetch(`${GRAPH}/oauth/access_token?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal memperpanjang token.');
  return j;
}

export interface MetaPage {
  id: string;
  name: string;
  access_token: string;
  instagram_business_account?: { id: string };
  igUsername?: string;
}

/** Daftar Halaman Facebook milik user beserta akun IG yang tertaut. */
export async function getUserPages(userToken: string): Promise<MetaPage[]> {
  const params = new URLSearchParams({
    fields: 'id,name,access_token,instagram_business_account{id,username}',
    access_token: userToken,
    limit: '50',
  });
  const r = await fetch(`${GRAPH}/me/accounts?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal mengambil daftar Halaman.');
  return (j.data || []).map((p: any) => ({
    id: p.id,
    name: p.name,
    access_token: p.access_token,
    instagram_business_account: p.instagram_business_account,
    igUsername: p.instagram_business_account?.username,
  }));
}

export interface FbSendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  /** Kode error Graph (mis. 10 = izin/App Review, 190 = token mati). */
  errorCode?: number;
  errorSubcode?: number;
}

/**
 * Kirim pesan Messenger ke pelanggan Halaman Facebook (Fase 2 Inbox).
 * recipientId = PSID pengirim dari webhook (terikat per Halaman —
 * token Page yang dipakai WAJIB Halaman yang sama, lihat
 * Conversation.channelAccountId). messaging_type RESPONSE = balasan
 * dalam jendela 24 jam sejak pesan terakhir pelanggan; di luar itu
 * Meta menolak dan error-nya diteruskan jujur ke UI.
 *
 * Token dikirim via header Authorization (bukan query string) dan
 * TIDAK PERNAH ikut ke pesan error/metadata. fetchImpl dapat disuntik
 * untuk verifikasi headless (mock Graph API tanpa token asli).
 *
 * CATATAN App Review: selama app Meta masih dev mode, pesan hanya
 * terkirim ke akun berperan di app (admin/developer/tester); pelanggan
 * asli butuh pages_messaging lolos App Review.
 */
export async function sendFbMessage(
  pageAccessToken: string,
  recipientId: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FbSendResult> {
  if (!pageAccessToken) return { ok: false, error: 'Token Halaman Facebook tidak ditemukan.' };
  if (!recipientId) return { ok: false, error: 'Penerima Messenger tidak diketahui.' };
  try {
    const r = await fetchImpl(`${GRAPH}/me/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pageAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text },
        messaging_type: 'RESPONSE',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const code = typeof j.error?.code === 'number' ? j.error.code : undefined;
      const subcode = typeof j.error?.error_subcode === 'number' ? j.error.error_subcode : undefined;
      const detail = j.error?.message || `Facebook Graph menolak pesan (${r.status}).`;
      return {
        ok: false,
        error: code ? `${detail} (kode ${code}${subcode ? `/${subcode}` : ''})` : detail,
        errorCode: code,
        errorSubcode: subcode,
      };
    }
    return { ok: true, messageId: j.message_id ? String(j.message_id) : undefined };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Gagal menghubungi Facebook Graph.' };
  }
}

/**
 * Verifikasi signature webhook Meta (POST) — K-1.
 *
 * Meta menandatangani raw body dengan HMAC-SHA256 memakai App Secret
 * dan mengirimnya di header `X-Hub-Signature-256: sha256=<hex>`.
 * Perbandingan timing-safe. `secret` dapat disuntik untuk verifikasi
 * headless; default dari env META_APP_SECRET (sumber yang sama dengan
 * OAuth di atas — tidak ada secret kedua yang perlu dikelola).
 *
 * Mengembalikan:
 * - 'ok'           signature cocok
 * - 'invalid'      header hilang/format salah/tidak cocok
 * - 'unconfigured' META_APP_SECRET kosong — pemanggil WAJIB fail-closed
 *                  (tolak + log keras), jangan diam-diam menerima.
 */
export function verifyMetaWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string | undefined = process.env.META_APP_SECRET,
): 'ok' | 'invalid' | 'unconfigured' {
  if (!secret) return 'unconfigured';
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return 'invalid';
  const given = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return 'invalid';
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'invalid';
}

/** Verifikasi webhook Meta (GET). */
export function verifyWebhook(mode: string | null, token: string | null, challenge: string | null): string | null {
  // K-45: tanpa fallback hardcoded — META_VERIFY_TOKEN wajib diisi
  // di .env; kosong = verifikasi gagal (fail-closed).
  const verifyToken = process.env.META_VERIFY_TOKEN || '';
  if (!verifyToken || !token || !challenge || mode !== 'subscribe') return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}
