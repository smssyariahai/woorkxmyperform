import { apiErr } from '@/lib/utils';
import {
  GOOGLE_STATE_COOKIE,
  googleCredentials,
  googleRedirectUri,
  newPkce,
} from '@/lib/mobile/google';

export const dynamic = 'force-dynamic';

/**
 * GET /api/mobile/auth/google/start?deviceName=...
 * Dibuka browser sistem dari aplikasi; redirect ke OAuth Google.
 * State + PKCE verifier disimpan di cookie httpOnly 10 menit.
 */
export async function GET(req: Request) {
  const creds = await googleCredentials();
  if (!creds) return apiErr('Login Google belum dikonfigurasi di server.', 503);
  const { verifier, challenge, state } = newPkce();
  const deviceName = new URL(req.url).searchParams.get('deviceName')?.slice(0, 120) ?? '';
  const params = new URLSearchParams({
    client_id: creds.id,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  const cookieValue = Buffer.from(JSON.stringify({ state, verifier, deviceName })).toString(
    'base64url',
  );
  return new Response(null, {
    status: 302,
    headers: {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      'Set-Cookie': `${GOOGLE_STATE_COOKIE}=${cookieValue}; Path=/api/mobile/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${
        new URL(req.url).protocol === 'https:' ? '; Secure' : ''
      }`,
    },
  });
}
