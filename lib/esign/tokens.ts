import { randomUUID } from 'node:crypto';
import { hashToken } from '../token-hash';

/** Masa berlaku default tautan tanda tangan: 7 hari. */
export const ESIGN_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Buat token akses penandatangan (acak, tidak mengandung info sensitif). */
export function createAccessToken(ttlMs: number = ESIGN_TOKEN_TTL_MS): {
  token: string;
  expiresAt: Date;
} {
  return { token: randomUUID(), expiresAt: new Date(Date.now() + ttlMs) };
}

/** Apakah token masih berlaku pada waktu tertentu. */
export function isTokenValid(tokenExpiresAt: Date | null | undefined, now = new Date()): boolean {
  if (!tokenExpiresAt) return false;
  return tokenExpiresAt.getTime() > now.getTime();
}

/** Field update Prisma untuk mencabut token akses (mengosongkan token). */
export function revokeTokenData(): { accessToken: null; tokenExpiresAt: null } {
  return { accessToken: null, tokenExpiresAt: null };
}

/**
 * K-12: rotasi token signer — buat token baru, simpan HASH-nya,
 * kembalikan plaintext untuk tautan yang diterbitkan sekarang.
 * Token lama langsung tidak berlaku. `client` adalah prisma proxy /
 * tenant client (model esignSigner).
 */
export async function rotateSignerToken(
  client: { esignSigner: { update: (args: any) => Promise<any> } },
  signerId: string,
  ttlMs: number = ESIGN_TOKEN_TTL_MS,
): Promise<string> {
  const { token, expiresAt } = createAccessToken(ttlMs);
  await client.esignSigner.update({
    where: { id: signerId },
    data: { accessToken: hashToken(token), tokenExpiresAt: expiresAt },
  });
  return token;
}
