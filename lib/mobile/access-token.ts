/**
 * Access token aplikasi native (Fase 0, 2026-12-17) — JWT HS256 pendek
 * (45 menit) yang ditandatangani secret TERPISAH dari AUTH_SECRET.
 *
 * File ini EDGE-SAFE (WebCrypto saja, tanpa node:*) karena middleware
 * harus memverifikasinya untuk menerbitkan header tenant ber-HMAC yang
 * sama persis dengan jalur cookie. Tanpa itu, request Bearer lolos
 * requireAuth tetapi query jatuh ke database legacy (salah database
 * diam-diam — temuan inti audit API native §1).
 *
 * Secret: env MOBILE_AUTH_SECRET bila diisi. Bila kosong, kunci
 * DITURUNKAN secara kriptografis dari AUTH_SECRET dengan label berbeda
 * (SHA-256("woork-mobile-auth-v1:" + AUTH_SECRET)) — server PC tidak
 * gagal start karena env baru kosong, tetapi token mobile tetap tidak
 * bisa dipalsukan dari token web dan sebaliknya. Rekomendasi produksi:
 * isi MOBILE_AUTH_SECRET sendiri (rotasinya hanya mengeluarkan sesi
 * mobile, sesi web tidak ikut mati).
 *
 * Klaim role/tenantStatus di token hanya PETUNJUK untuk middleware
 * (sama seperti JWT cookie). Otorisasi sebenarnya selalu membaca DB
 * segar di requireAuth: tokenVersion, membership, tenantStatus, role.
 */

export const MOBILE_ACCESS_TTL_SEC = 45 * 60;

export interface MobileAccessClaims {
  sub: string;
  email: string;
  name: string;
  image: string | null;
  organizationId: string | null;
  organizationName: string | null;
  role: string | null;
  tenantCode: string | null;
  tenantId: string | null;
  tenantStatus: string | null;
  tokenVersion: number;
  loginDoor: 'office';
  isSuperAdmin: boolean;
  pendingRegistrationId: string | null;
  pendingRegistrationStatus: string | null;
  /** Keluarga refresh token perangkat ini (untuk switch-tenant). */
  fam: string | null;
  iat: number;
  exp: number;
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(s: string): Uint8Array | null {
  try {
    const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

let cachedKey: { source: string; key: Promise<CryptoKey> } | null = null;

async function signingKey(): Promise<CryptoKey | null> {
  const mobile = process.env.MOBILE_AUTH_SECRET || '';
  const auth = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || '';
  const source = mobile ? `mobile:${mobile}` : auth ? `derived:${auth}` : '';
  if (!source) return null;
  if (cachedKey?.source === source) return cachedKey.key;
  const enc = new TextEncoder();
  const keyPromise = (async () => {
    // Selalu hash dengan label: kunci mentah tidak pernah dipakai apa
    // adanya, dan turunan dari AUTH_SECRET terpisah domainnya.
    const material = mobile
      ? `woork-mobile-auth-v1:${mobile}`
      : `woork-mobile-auth-v1:derived:${auth}`;
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(material));
    return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
      'verify',
    ]);
  })();
  cachedKey = { source, key: keyPromise };
  return keyPromise;
}

/** Terbitkan access token. Mengembalikan null bila tidak ada secret sama sekali. */
export async function signMobileAccessToken(
  claims: Omit<MobileAccessClaims, 'iat' | 'exp' | 'loginDoor'>,
): Promise<string | null> {
  const key = await signingKey();
  if (!key) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT', kid: 'woork-mobile-v1' };
  const payload = {
    ...claims,
    loginDoor: 'office' as const,
    typ: 'mobile-access',
    aud: 'woork-mobile',
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + MOBILE_ACCESS_TTL_SEC,
  };
  const enc = new TextEncoder();
  const head = b64urlEncode(enc.encode(JSON.stringify(header)));
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64urlEncode(new Uint8Array(sig))}`;
}

/** Verifikasi tanda tangan + kedaluwarsa + tipe. null = tidak sah. */
export async function verifyMobileAccessToken(
  token: string | null | undefined,
): Promise<MobileAccessClaims | null> {
  if (!token || typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const key = await signingKey();
  if (!key) return null;
  const sig = b64urlDecode(parts[2]);
  if (!sig) return null;
  const enc = new TextEncoder();
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', key, sig as BufferSource, enc.encode(`${parts[0]}.${parts[1]}`));
  } catch {
    return null;
  }
  if (!ok) return null;
  const payloadBytes = b64urlDecode(parts[1]);
  if (!payloadBytes) return null;
  let payload: any;
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (payload?.typ !== 'mobile-access' || payload?.aud !== 'woork-mobile') return null;
  if (typeof payload.sub !== 'string' || !payload.sub) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
  return {
    sub: payload.sub,
    email: String(payload.email ?? ''),
    name: String(payload.name ?? ''),
    image: payload.image ?? null,
    organizationId: payload.organizationId ?? null,
    organizationName: payload.organizationName ?? null,
    role: payload.role ?? null,
    tenantCode: payload.tenantCode ?? null,
    tenantId: payload.tenantId ?? null,
    tenantStatus: payload.tenantStatus ?? null,
    tokenVersion: typeof payload.tokenVersion === 'number' ? payload.tokenVersion : 0,
    loginDoor: 'office',
    isSuperAdmin: payload.isSuperAdmin === true,
    pendingRegistrationId: payload.pendingRegistrationId ?? null,
    pendingRegistrationStatus: payload.pendingRegistrationStatus ?? null,
    fam: typeof payload.fam === 'string' ? payload.fam : null,
    iat: payload.iat ?? 0,
    exp: payload.exp,
  };
}

/** Ambil token dari header Authorization: Bearer <token>. */
export function bearerTokenFromHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1].trim() : null;
}
