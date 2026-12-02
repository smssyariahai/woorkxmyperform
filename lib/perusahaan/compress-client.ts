// Kompresi gambar client-side — Fase 3 Company Management 2.1 (Q6).
//
// Library: `browser-image-compression` (Web Worker + orientasi EXIF
// otomatis + progress + cancel via AbortSignal, murni client-side).
// Worker disajikan LOKAL dari /public/vendor/browser-image-compression.js
// (salinan dist lib, `libURL`) agar tidak bergantung pada CDN.
//
// Profil kompresi per jenis dokumen (target akhir):
//   A Identity  (KTP / KTP pengurus / KTP PIC) : input maks 20 MB -> 1-2 MB
//   B Selfie    (selfie + KTP)                : input maks 20 MB -> 1 MB
//   C Location  (foto lokasi usaha/perusahaan) : input maks 25 MB -> 2 MB
//   D Logo      (logo perusahaan)             : input maks 10 MB -> ~1 MB,
//                                               sisi maks 512px (selaras
//                                               LogoCropperModal 512x512),
//                                               tipe asli dipertahankan
//                                               (PNG tetap PNG — transparansi).
//
// Aturan yang dipertahankan dari layanan lama (lib/perusahaan/compress.ts):
// - Bila kompresi gagal ATAU hasil lebih besar dari aslinya (dan aslinya
//   sudah di bawah target), file ASLI dikembalikan — upload tidak gagal
//   hanya karena kompresi.
// - Batas akhir server per dokumen (DocTypeDef.maxBytes) tetap otoritatif:
//   target efektif = min(target profil, maxBytes dokumen).
//
// Yang TIDAK dilakukan di sini (tetap di server — jangan dilonggarkan):
// validasi magic bytes backend, batas per dokumen, dan kompresi PDF
// server-side (worker Fase 4: lib/perusahaan/pdf-worker.ts).

import imageCompression from 'browser-image-compression';

const MB = 1024 * 1024;

/** Worker lib disajikan lokal (tanpa CDN). */
const LIB_URL = '/vendor/browser-image-compression.js';

export type CompressionProfileId = 'IDENTITY' | 'SELFIE' | 'LOCATION' | 'LOGO';

export interface CompressionProfile {
  id: CompressionProfileId;
  label: string;
  /** File di atas ini ditolak SEBELUM kompresi (server juga menolak). */
  maxInputBytes: number;
  /** Target ukuran akhir (MB) — lihat catatan target efektif di bawah. */
  targetBytes: number;
  /** Sisi terpanjang maksimal (px), rasio aspek dipertahankan. */
  maxWidthOrHeight: number;
  initialQuality: number;
  /** 'image/jpeg' = foto diubah ke JPEG; 'keep' = tipe asli dipertahankan. */
  outputType: 'image/jpeg' | 'keep';
}

export const COMPRESSION_PROFILES: Record<CompressionProfileId, CompressionProfile> = {
  IDENTITY: {
    id: 'IDENTITY',
    label: 'Dokumen identitas',
    maxInputBytes: 20 * MB,
    targetBytes: 1.5 * MB,
    maxWidthOrHeight: 2000,
    initialQuality: 0.9,
    outputType: 'image/jpeg',
  },
  SELFIE: {
    id: 'SELFIE',
    label: 'Selfie dengan KTP',
    maxInputBytes: 20 * MB,
    targetBytes: 1 * MB,
    maxWidthOrHeight: 1600,
    initialQuality: 0.88,
    outputType: 'image/jpeg',
  },
  LOCATION: {
    id: 'LOCATION',
    label: 'Foto lokasi usaha',
    maxInputBytes: 25 * MB,
    targetBytes: 2 * MB,
    maxWidthOrHeight: 2000,
    initialQuality: 0.9,
    outputType: 'image/jpeg',
  },
  LOGO: {
    id: 'LOGO',
    label: 'Logo perusahaan',
    maxInputBytes: 10 * MB,
    targetBytes: 1 * MB,
    maxWidthOrHeight: 512,
    initialQuality: 0.92,
    outputType: 'keep',
  },
};

/** Pemetaan docType (DocTypeDef.key di lib/perusahaan/constants.ts) -> profil. */
const DOC_TYPE_PROFILES: Record<string, CompressionProfileId> = {
  KTP: 'IDENTITY',
  KTP_PENGURUS: 'IDENTITY',
  KTP_PIC: 'IDENTITY',
  SELFIE_KTP: 'SELFIE',
  FOTO_LOKASI_USAHA: 'LOCATION',
  FOTO_LOKASI_PERUSAHAAN: 'LOCATION',
};

export function profileForDocType(docTypeKey: string): CompressionProfileId {
  return DOC_TYPE_PROFILES[docTypeKey] ?? 'IDENTITY';
}

// ---------------------------------------------------------------------------
// Validasi magic bytes client-side (cek header file SEBELUM kompresi).
// Server tetap memvalidasi ulang — ini hanya umpan balik dini di UI.
// ---------------------------------------------------------------------------

export type DetectedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Baca tipe gambar dari header file (bukan dari ekstensi / file.type). */
export async function detectImageMime(file: Blob): Promise<DetectedImageMime | null> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (JPEG_MAGIC.every((b, i) => head[i] === b)) return 'image/jpeg';
  if (PNG_MAGIC.every((b, i) => head[i] === b)) return 'image/png';
  // WebP: "RIFF" + 4 byte ukuran + "WEBP".
  if (
    head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
    head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Validasi gambar dari header file. Mengembalikan mime yang terdeteksi bila
 * cocok dengan tipe yang dideklarasikan (atau bila tipe tidak dideklarasikan
 * tapi header gambar dikenali). Gagal bila header bukan JPG/PNG/WebP.
 */
export async function validateImageMagicBytes(
  file: File,
): Promise<{ ok: true; mime: DetectedImageMime } | { ok: false; reason: string }> {
  const mime = await detectImageMime(file);
  if (!mime) {
    return {
      ok: false,
      reason: 'File bukan gambar JPG, PNG, atau WebP yang valid (header file tidak cocok).',
    };
  }
  if (file.type && file.type !== mime) {
    return {
      ok: false,
      reason: `Tipe file (${file.type}) tidak cocok dengan isi file (${mime}).`,
    };
  }
  return { ok: true, mime };
}

// ---------------------------------------------------------------------------
// Kompresi
// ---------------------------------------------------------------------------

export interface CompressOptions {
  /**
   * Batas akhir per dokumen (DocTypeDef.maxBytes / LOGO_MAX_BYTES).
   * Target efektif = min(target profil, maxBytes) — batas server menang
   * bila lebih kecil dari target profil (mis. KTP: profil 1,5 MB tapi
   * batas dokumen 1 MB -> target 1 MB).
   */
  maxBytes?: number;
  /** Progress nyata 0-100 dari lib (per iterasi kompresi). */
  onProgress?: (percent: number) => void;
  /** Cancel: hubungkan ke AbortController UI (tombol Batal). */
  signal?: AbortSignal;
}

export interface CompressResult {
  /** File hasil — file ASLI bila fallback / dilewati / dibatalkan. */
  file: File;
  /** Alias `file` (kompatibel dengan API lama compressImage). */
  blob: Blob;
  originalSize: number;
  compressedSize: number;
  /** Penghematan 0-100 (0 bila tidak dikompres / fallback). */
  savingsPercent: number;
  wasCompressed: boolean;
  /** Hasil akhir masih di atas batas (server akan menolak). */
  overLimit: boolean;
  /** Input melebihi maxInputBytes profil — ditolak sebelum kompresi. */
  inputTooLarge: boolean;
  /** Kompresi dibatalkan pengguna (AbortController). */
  cancelled: boolean;
  /** Kompresi gagal -> file asli dikembalikan agar upload tetap bisa jalan. */
  fallbackToOriginal: boolean;
  /** Pesan error kompresi (bila fallback), untuk log/toast. */
  error?: string;
  durationMs: number;
  profile: CompressionProfileId;
}

function savingsOf(originalSize: number, finalSize: number): number {
  if (!originalSize || finalSize >= originalSize) return 0;
  return Math.round(((originalSize - finalSize) / originalSize) * 100);
}

function toFile(blob: Blob, source: File, type: string): File {
  const name = source.name;
  const outName =
    type === 'image/jpeg' && !/\.jpe?g$/i.test(name)
      ? name.replace(/\.[^.]+$/, '') + '.jpg'
      : name;
  return blob instanceof File && blob.name === outName
    ? blob
    : new File([blob], outName, { type, lastModified: source.lastModified });
}

async function imageMaxSide(file: File): Promise<number | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const side = Math.max(bitmap.width, bitmap.height);
    bitmap.close();
    return side;
  } catch {
    return null;
  }
}

/**
 * Kompresi satu gambar dengan profil tertentu.
 *
 * Perilaku fallback (dipertahankan dari layanan lama):
 * - kompresi gagal (termasuk Worker tidak tersedia) -> file asli;
 * - hasil lebih besar dari aslinya DAN aslinya sudah di bawah target -> asli;
 * - dibatalkan -> file asli + `cancelled: true` (UI membatalkan upload).
 */
export async function compressImageWithProfile(
  file: File,
  profileId: CompressionProfileId,
  opts: CompressOptions = {},
): Promise<CompressResult> {
  const profile = COMPRESSION_PROFILES[profileId];
  const started = Date.now();
  const originalSize = file.size;
  const targetBytes = Math.min(
    profile.targetBytes,
    opts.maxBytes ?? Number.POSITIVE_INFINITY,
  );

  const finish = (
    out: File,
    wasCompressed: boolean,
    extra: Partial<Pick<CompressResult, 'overLimit' | 'inputTooLarge' | 'cancelled' | 'fallbackToOriginal' | 'error'>> = {},
  ): CompressResult => ({
    file: out,
    blob: out,
    originalSize,
    compressedSize: out.size,
    savingsPercent: savingsOf(originalSize, out.size),
    wasCompressed,
    overLimit: out.size > targetBytes,
    inputTooLarge: false,
    cancelled: false,
    fallbackToOriginal: false,
    durationMs: Date.now() - started,
    profile: profileId,
    ...extra,
  });

  // 1. Input di atas batas profil -> tolak sebelum kompresi apa pun.
  if (originalSize > profile.maxInputBytes) {
    return finish(file, false, { inputTooLarge: true, overLimit: true });
  }

  // 2. Validasi magic bytes (header) sebelum kompresi.
  const magic = await validateImageMagicBytes(file);
  if (!magic.ok) throw new Error(magic.reason);

  // 3. Sudah di bawah target DAN dimensi sudah dalam batas -> lewati.
  if (originalSize <= targetBytes) {
    const side = await imageMaxSide(file);
    if (side !== null && side <= profile.maxWidthOrHeight) {
      return finish(file, false);
    }
    // Dimensi di atas batas (atau tidak terbaca) -> tetap kompres (resize).
    if (side === null) return finish(file, false);
  }

  // 4. Kompresi via lib (Web Worker, orientasi EXIF diterapkan otomatis
  //    oleh lib — foto tegak, EXIF orientation tidak dipertahankan).
  try {
    const outBlob = await imageCompression(file, {
      maxSizeMB: targetBytes / MB,
      maxWidthOrHeight: profile.maxWidthOrHeight,
      useWebWorker: true,
      maxIteration: 10,
      initialQuality: profile.initialQuality,
      fileType: profile.outputType === 'keep' ? file.type : 'image/jpeg',
      onProgress: opts.onProgress,
      signal: opts.signal,
      libURL: LIB_URL,
    });
    const outFile = toFile(outBlob, file, outBlob.type || file.type);
    // Hasil lebih besar dari aslinya DAN aslinya sudah di bawah target ->
    // pakai file asli (perilaku lama).
    if (outFile.size > originalSize && originalSize <= targetBytes) {
      return finish(file, false);
    }
    return finish(outFile, outFile.size < originalSize);
  } catch (e) {
    if (opts.signal?.aborted) {
      return finish(file, false, { cancelled: true });
    }
    const message = e instanceof Error ? e.message : 'Gagal mengompres gambar.';
    // Fallback: kembalikan file asli agar upload tetap bisa dilanjutkan;
    // bila aslinya di atas target, overLimit=true dan UI menolak upload.
    return finish(file, false, { fallbackToOriginal: true, error: message });
  }
}

/** Kompresi mengikuti docType (KTP / SELFIE_KTP / FOTO_LOKASI / logo). */
export async function compressImageForDocType(
  file: File,
  docTypeKey: string,
  opts: CompressOptions = {},
): Promise<CompressResult> {
  return compressImageWithProfile(file, profileForDocType(docTypeKey), opts);
}

/** Kompresi logo perusahaan (profil D). */
export async function compressLogo(
  file: File,
  opts: CompressOptions = {},
): Promise<CompressResult> {
  return compressImageWithProfile(file, 'LOGO', opts);
}

/**
 * Kompatibilitas API lama: compressImage(file, maxBytes).
 * Profil IDENTITY dengan target efektif = maxBytes (batas dokumen).
 * Dipakai pemanggil lama; pemanggil baru sebaiknya memakai
 * compressImageForDocType / compressLogo agar profilnya eksplisit.
 */
export async function compressImage(
  file: File,
  maxBytes: number,
  opts: Pick<CompressOptions, 'onProgress' | 'signal'> = {},
): Promise<CompressResult> {
  return compressImageWithProfile(file, 'IDENTITY', { ...opts, maxBytes });
}
