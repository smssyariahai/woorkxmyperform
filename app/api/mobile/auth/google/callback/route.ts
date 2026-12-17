import { resolveGoogleIdentity } from '@/lib/auth-core';
import { createMobileAuthCode } from '@/lib/mobile/service';
import {
  GOOGLE_STATE_COOKIE,
  MOBILE_DEEP_LINK,
  googleCredentials,
  googleRedirectUri,
} from '@/lib/mobile/google';

export const dynamic = 'force-dynamic';

function deepLink(params: Record<string, string>): Response {
  const qs = new URLSearchParams(params).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${MOBILE_DEEP_LINK}?${qs}`,
      'Set-Cookie': `${GOOGLE_STATE_COOKIE}=; Path=/api/mobile/auth/google; HttpOnly; SameSite=Lax; Max-Age=0`,
    },
  });
}

/**
 * GET /api/mobile/auth/google/callback?code&state
 * Menukar code OAuth, menjalankan cabang pasca-Google yang sama
 * dengan web, lalu redirect deep link berisi KODE SEKALI PAKAI saja
 * (umur 5 menit, hash tersimpan) — bukan token.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const code = url.searchParams.get('code') ?? '';
    const state = url.searchParams.get('state') ?? '';
    const cookieHeader = req.headers.get('cookie') ?? '';
    const cookieMatch = new RegExp(`${GOOGLE_STATE_COOKIE}=([^;]+)`).exec(cookieHeader);
    let saved: { state?: string; verifier?: string; deviceName?: string } = {};
    try {
      saved = JSON.parse(Buffer.from(cookieMatch?.[1] ?? '', 'base64url').toString('utf8'));
    } catch {
      saved = {};
    }
    if (!code || !state || !saved.state || saved.state !== state || !saved.verifier) {
      return deepLink({ error: 'state' });
    }
    const creds = await googleCredentials();
    if (!creds) return deepLink({ error: 'config' });
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: creds.id,
        client_secret: creds.secret,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
        code_verifier: saved.verifier,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) return deepLink({ error: 'exchange' });
    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) return deepLink({ error: 'exchange' });
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!infoRes.ok) return deepLink({ error: 'userinfo' });
    const profile = (await infoRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!profile.email) return deepLink({ error: 'userinfo' });
    const identity = await resolveGoogleIdentity({
      email: profile.email,
      name: profile.name ?? null,
      image: profile.picture ?? null,
      emailVerified: profile.email_verified === true,
    });
    if (!identity) return deepLink({ error: 'rejected' });
    const oneTimeCode = await createMobileAuthCode(identity, saved.deviceName || null);
    return deepLink({ code: oneTimeCode });
  } catch (e) {
    console.error('[mobile/auth/google/callback]', e);
    return deepLink({ error: 'server' });
  }
}
