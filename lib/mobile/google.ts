/**
 * Login Google aplikasi native (Fase 0): browser sistem membuka
 * /api/mobile/auth/google/start -> OAuth Google (PKCE + state) ->
 * callback server menukar code, menjalankan cabang pasca-Google yang
 * SAMA dengan web (lib/auth-core resolveGoogleIdentity), lalu redirect
 * ke deep link id.woork.app://auth?code=<kode sekali pakai>.
 * Token TIDAK pernah tampil di URL deep link.
 *
 * Prasyarat konfigurasi (di luar kode): redirect URI
 *   https://<host>/api/mobile/auth/google/callback
 * harus didaftarkan di Google Cloud Console untuk OAuth client yang
 * sama (staging + produksi woork.id masing-masing).
 */
import { createHash, randomBytes } from 'node:crypto';
import { getSystemSettings } from '@/lib/system-settings';

export const GOOGLE_STATE_COOKIE = 'woork-mobile-google';
export const MOBILE_DEEP_LINK = 'id.woork.app://auth';

export async function googleCredentials(): Promise<{ id: string; secret: string } | null> {
  const settings = await getSystemSettings().catch(() => ({} as Record<string, string>));
  const id = settings.google_client_id || process.env.GOOGLE_CLIENT_ID || '';
  const secret = settings.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || '';
  return id && secret ? { id, secret } : null;
}

export function googleRedirectUri(req: Request): string {
  const url = new URL(req.url);
  return `${url.origin}/api/mobile/auth/google/callback`;
}

export function newPkce(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  return { verifier, challenge, state };
}
