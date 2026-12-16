/**
 * Hash token bearer yang tersimpan di DB (Fase 2 audit 2026-12-16, K-12).
 *
 * Token akses (reset password, E-Sign signer, MEET guest, status
 * pendaftaran, verifikasi email) adalah kredensial: siapa memegangnya
 * bisa bertindak. Menyimpannya plaintext berarti kebocoran DB/backup
 * langsung menjadi tautan yang bisa dipakai. Yang disimpan kini hanya
 * SHA-256 hex-nya; plaintext hanya ada di tautan yang dikirim ke
 * pemiliknya dan tidak bisa dibaca ulang dari DB (pola API key CRM).
 *
 * Konsekuensi desain: jalur yang dulu membaca token tersimpan untuk
 * membangun tautan (notifikasi E-Sign, undangan MEET, email keputusan
 * pendaftaran, token tanda tangan sendiri) kini ME-ROTASI token saat
 * tautan diterbitkan — tautan terbaru yang berlaku, yang lama mati.
 *
 * SHA-256 tanpa salt cukup di sini: tokennya sendiri acak >=122 bit
 * (UUID) sehingga tidak bisa ditebak/dibrute-force dari hash-nya.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Bandingkan token kiriman dengan hash tersimpan (timing-safe). */
export function tokenMatchesHash(
  storedHash: string | null | undefined,
  supplied: string | null | undefined,
): boolean {
  if (!storedHash || !supplied) return false;
  const a = Buffer.from(storedHash);
  const b = Buffer.from(hashToken(supplied));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
