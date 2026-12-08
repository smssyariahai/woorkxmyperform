/**
 * Integrasi Instagram LANGSUNG (Instagram API with Instagram Login).
 * Jalur BARU, di samping jalur lama via Halaman Facebook (lib/meta.ts).
 * Jalur lama TIDAK diubah — file ini berdiri sendiri.
 *
 * Butuh INSTAGRAM_APP_ID & INSTAGRAM_APP_SECRET di environment.
 * Catatan: INSTAGRAM_APP_ID adalah ID dari produk Instagram di dashboard
 * Meta (bukan META_APP_ID Facebook) — lihat Pengaturan Aplikasi > Basic
 * pada aplikasi yang sama, atau produk Instagram di dashboard.
 */

const GRAPH_IG_VERSION = 'v21.0';
const GRAPH_IG = `https://graph.instagram.com/${GRAPH_IG_VERSION}`;
// Endpoint token Instagram Login tidak pakai versi (docs Meta).
const GRAPH_IG_OAUTH = 'https://graph.instagram.com';
const GRAPH_FB = `https://graph.facebook.com/${GRAPH_IG_VERSION}`;
const IG_OAUTH = 'https://www.instagram.com/oauth/authorize';

export function instagramConfigured(): boolean {
  return !!(process.env.INSTAGRAM_APP_ID && process.env.INSTAGRAM_APP_SECRET);
}

function appUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    'https://woork-saas.xsramazys.dev'
  ).replace(/\/$/, '');
}

export function igRedirectUri(): string {
  return `${appUrl()}/api/channels/instagram/callback`;
}

const IG_SCOPES = ['instagram_business_basic', 'instagram_business_manage_messages'];

/** URL otorisasi Instagram Login (login di instagram.com). */
export function igAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID || '',
    redirect_uri: igRedirectUri(),
    scope: IG_SCOPES.join(','),
    response_type: 'code',
    state,
  });
  return `${IG_OAUTH}?${params.toString()}`;
}

export interface IgShortToken {
  access_token: string;
  user_id: number;
}

export interface IgLongToken {
  access_token: string;
  token_type: string;
  expires_in: number;
}

/** Tukar authorization code -> short-lived token (1 jam). */
export async function igExchangeCode(code: string): Promise<IgShortToken> {
  const params = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID || '',
    client_secret: process.env.INSTAGRAM_APP_SECRET || '',
    grant_type: 'authorization_code',
    redirect_uri: igRedirectUri(),
    code,
  });
  const r = await fetch(`${GRAPH_IG_OAUTH}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal menukar kode otorisasi Instagram.');
  return j;
}

/** Perpanjang ke long-lived token (60 hari). */
export async function igExchangeLongLived(shortToken: string): Promise<IgLongToken> {
  const params = new URLSearchParams({
    grant_type: 'ig_exchange_token',
    client_secret: process.env.INSTAGRAM_APP_SECRET || '',
    access_token: shortToken,
  });
  const r = await fetch(`${GRAPH_IG_OAUTH}/access_token?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal memperpanjang token Instagram.');
  return j;
}

/** Perbarui long-lived token (sebelum kedaluwarsa). */
export async function igRefreshLongLived(longToken: string): Promise<IgLongToken> {
  const params = new URLSearchParams({
    grant_type: 'ig_refresh_token',
    access_token: longToken,
  });
  const r = await fetch(`${GRAPH_IG_OAUTH}/refresh_access_token?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal memperbarui token Instagram.');
  return j;
}

export interface IgMe {
  id: string;
  username: string;
}

/** Profil akun Instagram dari token user. */
export async function getIgMe(userToken: string): Promise<IgMe> {
  const params = new URLSearchParams({ fields: 'id,username', access_token: userToken });
  const r = await fetch(`${GRAPH_IG}/me?${params.toString()}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Gagal mengambil profil Instagram.');
  return { id: String(j.id), username: j.username };
}

export interface IgSendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Kirim DM Instagram via Instagram Login (token user IG langsung).
 * recipientId = IGSID penerima (sender id dari webhook).
 */
export async function sendIgDm(
  igUserToken: string,
  recipientId: string,
  text: string
): Promise<IgSendResult> {
  try {
    const r = await fetch(`${GRAPH_IG}/me/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${igUserToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ recipient: { id: recipientId }, message: { text } }),
    });
    const j = await r.json();
    if (!r.ok || j.error) {
      return { ok: false, error: j.error?.message || `Instagram menolak pesan (${r.status}).` };
    }
    return { ok: true, messageId: j.message_id ? String(j.message_id) : undefined };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Gagal menghubungi Instagram.' };
  }
}

/**
 * Kirim DM Instagram via Facebook Graph (akun IG jalur LAMA — tertaut ke
 * Halaman Facebook, token yang disimpan adalah pageAccessToken).
 */
export async function sendIgDmViaPage(
  pageAccessToken: string,
  recipientId: string,
  text: string
): Promise<IgSendResult> {
  try {
    const params = new URLSearchParams({ access_token: pageAccessToken });
    const r = await fetch(`${GRAPH_FB}/me/messages?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text },
        messaging_type: 'RESPONSE',
      }),
    });
    const j = await r.json();
    if (!r.ok || j.error) {
      return { ok: false, error: j.error?.message || `Facebook Graph menolak pesan (${r.status}).` };
    }
    return { ok: true, messageId: j.message_id ? String(j.message_id) : undefined };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Gagal menghubungi Facebook Graph.' };
  }
}
