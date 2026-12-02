// Kunci idempotency provisioning + pendaftaran — WOORK Company
// Management 2.1, Fase 7.
//
// DESAIN (dipilih yang paling sederhana yang menutup race):
// - Kunci adalah string opaque yang disimpan di kolom @unique
//   (TenantRegistration.idempotencyKey / ProvisioningJob.idempotencyKey).
//   Unique constraint di database adalah arbiter terakhir: dua submit
//   bersamaan dengan kunci yang sama — satu menang insert, satunya kena
//   P2002 lalu MEMBACA ULANG baris yang sudah ada (bukan membuat yang
//   kedua). Pola yang sama dipakai claimNotification E-Sign.
// - Client BOLEH mengirim kunci (satu kunci per pengisian form — form
//   /register + wizard publik mengirim crypto.randomUUID() yang dibuat
//   sekali saat mount). Bila client tidak mengirim, server MENURUNKAN
//   kunci dari data (deterministik) supaya double-submit tetap tertahan
//   tanpa perubahan client:
//   - pendaftaran: sha256(companyName | adminEmail | nib | paket | siklus
//     | pilihan mulai) — submit ganda dengan data identik = kunci sama.
//   - provisioning (Jalur A): sha256(slug | adminEmail).
// - Kunci yang diturunkan TIDAK dipakai untuk memblokir pendaftaran ulang
//   yang sah: bila kunci yang sama menunjuk pendaftaran REJECTED, dibuat
//   pendaftaran baru dengan kunci acak (hak daftar ulang tetap ada).
// - Kunci provisioning TIDAK dipakai ulang oleh retry: retryProvisioning
//   membuat job BARU tanpa kunci (retry adalah percobaan baru atas tenant
//   yang sama, bukan permintaan buat tenant yang baru).
import { createHash, randomUUID } from 'node:crypto';

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

/**
 * Validasi kunci dari client. Mengembalikan kunci yang sudah di-trim bila
 * valid, null bila tidak dikirim (undefined/null/''). Melempar bila
 * dikirim tapi formatnya tidak valid — kunci yang salah adalah bug client,
 * jangan diam-diam diganti kunci lain.
 */
export function normalizeIdempotencyKey(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new Error('Kunci idempotency tidak valid.');
  const key = raw.trim();
  if (key === '') return null;
  if (!KEY_RE.test(key)) {
    throw new Error(
      'Kunci idempotency tidak valid (8–128 karakter: huruf, angka, titik, garis bawah, strip, titik dua).',
    );
  }
  return key;
}

function shaKey(prefix: string, parts: (string | null | undefined)[]): string {
  const hash = createHash('sha256')
    .update(parts.map((p) => (p ?? '').trim().toLowerCase()).join('|'))
    .digest('hex');
  return `${prefix}-${hash}`;
}

/** Kunci acak (dipakai bila pendaftaran lama dengan kunci sama sudah REJECTED). */
export function randomIdempotencyKey(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export interface RegistrationKeyInput {
  companyName: string;
  adminEmail: string;
  nib: string | null;
  userTierId: string | null;
  storageTierId: string | null;
  moduleKeys: string[];
  billingCycle: string;
  startChoice: string;
}

/**
 * Turunkan kunci pendaftaran dari data (deterministik): submit ganda
 * dengan data identik menghasilkan kunci yang sama, sehingga dedup
 * berjalan walau client tidak mengirim kunci.
 */
export function deriveRegistrationIdempotencyKey(input: RegistrationKeyInput): string {
  return shaKey('reg', [
    input.companyName,
    input.adminEmail,
    input.nib,
    input.userTierId,
    input.storageTierId,
    [...input.moduleKeys].sort().join(','),
    input.billingCycle,
    input.startChoice,
  ]);
}

/** Turunkan kunci provisioning Jalur A dari slug + email admin. */
export function deriveProvisioningIdempotencyKey(slug: string, adminEmail: string): string {
  return shaKey('prov', [slug, adminEmail]);
}
