/**
 * State OAuth + seal token cookie (Fase 2 audit 2026-12-16, K-18/K-19).
 *
 * K-18: tidak ada lagi fallback secret hardcoded di production —
 * AUTH_SECRET (atau NEXTAUTH_SECRET lama) wajib terisi; di development
 * fallback dev dipakai. sealToken kini enkripsi sungguhan AES-256-GCM
 * (dulu hanya HMAC + base64, isi token bisa dibaca siapa pun yang
 * memegang cookie). Format lama masih bisa di-unseal selama masa
 * transisi (cookie lama berumur menit), tapi seal baru selalu GCM.
 *
 * K-19: state OAuth membawa `exp` (10 menit) + nonce acak; verifyState
 * menolak yang kedaluwarsa dan yang nonce-nya sudah pernah dipakai
 * (replay). Daftar nonce terpakai in-memory per proses — cukup untuk
 * server tunggal WOORK (PC/staging satu proses); restart mengosongkan
 * daftar, tapi jendela replay tetap dibatasi expiry 10 menit +
 * callback yang memverifikasi sesi cocok dengan state (K-9).
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

export function authSecret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || '';
  if (s) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'AUTH_SECRET belum diatur. Server menolak berjalan di production tanpa secret sesi — isi AUTH_SECRET di .env lalu restart.',
    );
  }
  return 'woork-dev-secret-change-me';
}

const STATE_TTL_MS = 10 * 60_000;

/** Nonce state yang sudah dipakai (anti-replay), nonce -> waktu kedaluwarsa. */
const usedNonces = new Map<string, number>();

function pruneNonces(now: number) {
  if (usedNonces.size < 1000) return;
  for (const [nonce, exp] of usedNonces) {
    if (exp <= now) usedNonces.delete(nonce);
  }
}

/** Buat state OAuth bertanda tangan (anti-CSRF), berlaku 10 menit. */
export function signState(payload: Record<string, string>): string {
  const body = {
    ...payload,
    nonce: randomBytes(16).toString('hex'),
    exp: String(Date.now() + STATE_TTL_MS),
  };
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = createHmac('sha256', authSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

/** Verifikasi & baca state OAuth. Return null bila tidak valid/kedaluwarsa/replay. */
export function verifyState(state: string): Record<string, string> | null {
  try {
    const [data, sig] = state.split('.');
    if (!data || !sig) return null;
    const expected = createHmac('sha256', authSecret()).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString()) as Record<string, string>;
    const exp = Number(payload.exp);
    if (!payload.nonce || !Number.isFinite(exp) || exp <= Date.now()) return null;
    pruneNonces(Date.now());
    if (usedNonces.has(payload.nonce)) return null;
    usedNonces.set(payload.nonce, exp);
    return payload;
  } catch {
    return null;
  }
}

function sealKey(): Buffer {
  return createHash('sha256').update(authSecret()).digest();
}

/** Enkripsi token untuk cookie (AES-256-GCM). */
export function sealToken(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    'v2',
    iv.toString('base64url'),
    tag.toString('base64url'),
    data.toString('base64url'),
  ].join('.');
}

export function unsealToken(sealed: string): string | null {
  try {
    const parts = sealed.split('.');
    if (parts[0] === 'v2') {
      const [, ivB64, tagB64, dataB64] = parts;
      if (!ivB64 || !tagB64 || !dataB64) return null;
      const decipher = createDecipheriv(
        'aes-256-gcm',
        sealKey(),
        Buffer.from(ivB64, 'base64url'),
      );
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    }
    // Format lama (HMAC + base64 plaintext) — hanya untuk cookie yang
    // diterbitkan sebelum Fase 2; seal baru tidak pernah memakai ini.
    const [iv, data, sig] = parts;
    if (!iv || !data || !sig) return null;
    const value = Buffer.from(data, 'base64url').toString();
    const expected = createHmac('sha256', authSecret()).update(iv + '.' + value).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return value;
  } catch {
    return null;
  }
}
