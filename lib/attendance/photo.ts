// WOORK ATTENDANCE — foto selfie check in/out (Fase 2; hardening Fase 3).
//
// TIDAK ada tabel/model baru: foto "pending" dikenali dari namanya saja.
//   absensi/<userId>-<YYYY-MM-DD>-<in|out>-<rand8>.<ext>
// Upload (POST /api/absensi/photo) menyimpan file dengan nama itu dan
// mengembalikan photoId = path relatif di atas. Check-in/out (JSON, kontrak
// lama dipertahankan) menyertakan photoId; server memverifikasi sebelum
// menempelkannya ke record:
//   - nama file cocok pola + userId = pengunggah + tanggal = hari ini (WIB),
//   - jenis (in/out) cocok dengan aksi,
//   - file masih ada di disk,
//   - belum dipakai record mana pun di organisasi ini.
// Foto yang diunggah tapi tidak pernah dipakai (mis. pengguna batal check in)
// dibiarkan sebagai file yatim — tidak ada data sensitif di namanya dan
// tidak bisa ditempel ke record lain karena userId + tanggal terkunci.
//
// KEBIJAKAN SELFIE — metode mana yang wajib foto (Fase 3, diformalkan di
// isSelfieRequired; JANGAN ubah tanpa keputusan produk):
//   - WEB: wajib bila toggle requireSelfie ON — kamera tersedia di aplikasi.
//   - WHATSAPP: DIKECUALIKAN. Bot chat tidak punya alur ambil foto di
//     aplikasi; memaksa foto akan memblokir semua check-in WA saat toggle
//     ON. Bila photoId disertakan, tetap diverifikasi seperti metode lain.
//     Check-in WA saat toggle ON dicatat di audit log (lihat service.ts).
//   - MANUAL: DIKECUALIKAN. Koreksi HR mengubah jam/tanggal lampau; foto
//     tidak bisa diambil ulang secara retroaktif untuk momen yang sudah
//     lewat. Koreksi juga TIDAK BOLEH mengubah foto (lihat
//     assertNoPhotoInCorrection + buildCorrectionPatch di service.ts):
//     foto adalah bukti kehadiran pada momen check in/out, dan foto baru
//     yang diambil hari ini tidak membuktikan kehadiran di waktu yang
//     dikoreksi.
// Foto yang sudah menempel di record TIDAK PERNAH dihapus otomatis.
// Pembersihan hanya untuk file yatim (lihat ORPHAN_SELFIE_RETENTION_DAYS +
// scripts/cleanup-orphan-selfies.ts).
//
// Foto hilang bila DB di-restore/reset VM (uploads/ tidak ikut dump SQL) —
// sama seperti avatar dan dokumen perusahaan lainnya.

import { randomUUID } from 'crypto';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { prisma } from '../db';
import { audit } from '../audit';
import { dateKeyInTz } from '../daily/helpers';
import { AttendanceError } from './service';

export type SelfieKind = 'in' | 'out';

export const SELFIE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB (hasil kompresi SELFIE target 1 MB)
export const SELFIE_UPLOAD_DIR = 'absensi';

/**
 * Retensi foto yatim (Fase 3): file selfie yang tidak dirujuk record mana
 * pun dan lebih tua dari N hari dihapus oleh
 * scripts/cleanup-orphan-selfies.ts. N = 30 hari mencakup sebulan penuh
 * (periode payroll + jendela koreksi yang wajar); file yatim tidak punya
 * pemilik dan tidak bisa dilihat siapa pun, jadi penghapusannya tidak
 * menghilangkan bukti apa pun. Foto yang masih dirujuk record TIDAK
 * PERNAH dihapus skrip itu, berapa pun usianya.
 */
export const ORPHAN_SELFIE_RETENTION_DAYS = 30;

/** Metode check in/out yang DIKECUALIKAN dari kewajiban selfie (lihat atas). */
export const SELFIE_EXEMPT_METHODS = ['WHATSAPP', 'MANUAL'] as const;

/**
 * Apakah metode ini wajib melampirkan foto selfie bila toggle ON.
 * Satu-satunya tempat aturan ini diputuskan — checkIn/checkOut di
 * service.ts memanggil fungsi ini, bukan membandingkan method inline.
 */
export function isSelfieRequired(input: {
  method: 'WEB' | 'WHATSAPP' | 'MANUAL' | 'MOBILE';
  requireSelfie: boolean;
}): boolean {
  if (!input.requireSelfie) return false;
  // MOBILE (aplikasi native) sama seperti WEB: kamera tersedia.
  return input.method === 'WEB' || input.method === 'MOBILE';
}

/** Magic bytes JPG / PNG / WebP (cek header, bukan ekstensi / file.type). */
export function detectSelfieMime(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

/** Nama file penyimpanan untuk satu selfie yang baru diunggah. */
export function buildSelfieFileName(userId: string, kind: SelfieKind, ext: string): string {
  const todayKey = dateKeyInTz(new Date(), 'Asia/Jakarta');
  return `${userId}-${todayKey}-${kind}-${randomUUID().slice(0, 8)}${ext}`;
}

/** Pola nama file selfie yang sah (tanpa karakter traversal). */
const SELFIE_NAME_RE =
  /^([A-Za-z0-9_-]+)-(\d{4}-\d{2}-\d{2})-(in|out)-([A-Za-z0-9]+)\.(jpg|jpeg|png|webp)$/;

export interface ParsedSelfiePhotoId {
  userId: string;
  dateKey: string;
  kind: SelfieKind;
  fileName: string;
}

/** Urai photoId; null bila bukan path selfie yang sah. */
export function parseSelfiePhotoId(photoId: string): ParsedSelfiePhotoId | null {
  if (!photoId.startsWith(`${SELFIE_UPLOAD_DIR}/`)) return null;
  const fileName = photoId.slice(SELFIE_UPLOAD_DIR.length + 1);
  if (fileName !== fileName.split('/').pop() || fileName.includes('..')) return null;
  const m = SELFIE_NAME_RE.exec(fileName);
  if (!m) return null;
  return { userId: m[1], dateKey: m[2], kind: m[3] as SelfieKind, fileName };
}

/** URL penyaji (dengan otorisasi) untuk satu path foto selfie. */
export function selfiePhotoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `/api/absensi/photo?path=${encodeURIComponent(path)}`;
}

/**
 * Verifikasi photoId sebelum ditempel ke record. Mengembalikan path relatif
 * yang disimpan ke checkInPhotoPath/checkOutPhotoPath. Melempar
 * AttendanceError (400) bila tidak sah — pemanggil memutuskan apakah foto
 * wajib (WEB + requireSelfie ON) atau opsional.
 */
export async function verifySelfiePhoto(input: {
  organizationId: string;
  userId: string;
  kind: SelfieKind;
  photoId: string;
}): Promise<string> {
  const parsed = parseSelfiePhotoId(input.photoId);
  if (!parsed) {
    throw new AttendanceError('Foto selfie tidak valid.', 400);
  }
  if (parsed.userId !== input.userId) {
    throw new AttendanceError('Foto selfie bukan milik Anda.', 400);
  }
  if (parsed.kind !== input.kind) {
    throw new AttendanceError(
      `Foto ini untuk check ${parsed.kind === 'in' ? 'in' : 'out'}, bukan check ${input.kind === 'in' ? 'in' : 'out'}. Ambil foto baru.`,
      400
    );
  }
  const todayKey = dateKeyInTz(new Date(), 'Asia/Jakarta');
  if (parsed.dateKey !== todayKey) {
    throw new AttendanceError('Foto selfie sudah kedaluwarsa (bukan dari hari ini). Ambil foto baru.', 400);
  }
  const full = join(process.cwd(), 'uploads', SELFIE_UPLOAD_DIR, parsed.fileName);
  if (!existsSync(full)) {
    throw new AttendanceError('File foto selfie tidak ditemukan. Ambil foto baru.', 400);
  }
  // Belum dipakai record mana pun di organisasi ini.
  const used = await prisma.attendanceRecord.findFirst({
    where: {
      organizationId: input.organizationId,
      OR: [{ checkInPhotoPath: input.photoId }, { checkOutPhotoPath: input.photoId }],
    },
    select: { id: true },
  });
  if (used) {
    throw new AttendanceError('Foto selfie ini sudah dipakai. Ambil foto baru.', 400);
  }
  return input.photoId;
}

/**
 * Jejak audit untuk satu upload foto selfie (Fase 3). Dipanggil route
 * POST /api/absensi/photo SETELAH file tersimpan. Foto saat itu belum
 * ditempel ke record mana pun — penempelannya tercatat terpisah di audit
 * ATTENDANCE_CHECK_IN / ATTENDANCE_CHECK_OUT ("+ foto selfie"), dan
 * penggantian foto lama tercatat sebagai ATTENDANCE_REPLACE_SELFIE.
 * audit() best-effort (tidak pernah melempar).
 */
export async function auditSelfieUpload(input: {
  organizationId: string;
  userId: string;
  kind: SelfieKind;
  ipAddress?: string;
}): Promise<void> {
  await audit({
    organizationId: input.organizationId,
    userId: input.userId,
    action: 'ATTENDANCE_UPLOAD_SELFIE',
    module: 'ATTENDANCE',
    description: `Mengunggah foto selfie check ${input.kind} (belum ditempel ke record)`,
    ipAddress: input.ipAddress,
  });
}

/** Kunci foto yang TIDAK BOLEH muncul di requestedValue koreksi (Fase 3). */
const CORRECTION_PHOTO_KEYS = ['checkInPhotoPath', 'checkOutPhotoPath', 'photoId'] as const;

/**
 * Tolak lampiran/penggantian foto lewat koreksi absensi (Fase 3).
 * KEPUTUSAN: HR (ATTENDANCE_MANAGE) TIDAK BOLEH menambah/mengganti foto
 * saat menyetujui koreksi — foto adalah bukti kehadiran pada momen check
 * in/out, sedangkan koreksi mengubah jam/tanggal lampau; foto baru yang
 * diambil hari ini tidak membuktikan kehadiran di waktu yang dikoreksi,
 * dan verifikasi foto (verifySelfiePhoto) memang menolak foto yang
 * tanggalnya bukan hari ini. Koreksi hanya mengubah jam/status/tanggal.
 * Dipakai validasi POST /api/absensi/corrections; patch persetujuan
 * (buildCorrectionPatch) juga tidak pernah membaca kunci-kunci ini.
 */
export function assertNoPhotoInCorrection(requestedValue: unknown): void {
  if (!requestedValue || typeof requestedValue !== 'object') return;
  const found = CORRECTION_PHOTO_KEYS.filter((k) => k in (requestedValue as Record<string, unknown>));
  if (found.length > 0) {
    throw new AttendanceError(
      'Foto selfie tidak bisa diubah lewat koreksi absensi. Koreksi hanya mengubah jam check in/out, status, atau tanggal.',
      400
    );
  }
}

export interface OrphanSelfie {
  fileName: string;
  dateKey: string;
  fullPath: string;
}

/**
 * Daftar file selfie yatim di satu direktori: nama cocok pola selfie,
 * TIDAK dirujuk record mana pun (path relatif `absensi/<file>` tidak ada
 * di `referenced`), dan tanggal di nama file lebih tua dari
 * `olderThanDays` hari. Foto yang masih dirujuk TIDAK PERNAH masuk daftar
 * ini, berapa pun usianya. Dipakai scripts/cleanup-orphan-selfies.ts.
 */
export function findOrphanSelfies(input: {
  dir: string;
  referenced: Set<string>;
  olderThanDays?: number;
  now?: Date;
}): OrphanSelfie[] {
  const olderThanDays = input.olderThanDays ?? ORPHAN_SELFIE_RETENTION_DAYS;
  const todayKey = dateKeyInTz(input.now ?? new Date(), 'Asia/Jakarta');
  const today = new Date(`${todayKey}T00:00:00Z`).getTime();
  let names: string[];
  try {
    names = readdirSync(input.dir);
  } catch {
    return [];
  }
  const out: OrphanSelfie[] = [];
  for (const fileName of names) {
    const m = SELFIE_NAME_RE.exec(fileName);
    if (!m) continue;
    const rel = `${SELFIE_UPLOAD_DIR}/${fileName}`;
    if (input.referenced.has(rel)) continue;
    const ageMs = today - new Date(`${m[2]}T00:00:00Z`).getTime();
    if (ageMs <= olderThanDays * 24 * 60 * 60 * 1000) continue;
    out.push({ fileName, dateKey: m[2], fullPath: join(input.dir, fileName) });
  }
  return out;
}
