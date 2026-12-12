// Lampiran Inbox Fase 2 (2026-12-11): validasi + penyimpanan file
// gambar/dokumen WhatsApp dua arah.
//
// Aturan (konsisten modul E-Arsip lib/earsip/server.ts):
// - Maks 10 MB; tipe hanya JPG/PNG/WEBP (gambar) dan
//   PDF/DOC/DOCX/XLS/XLSX (dokumen); ekstensi ganda berbahaya ditolak;
//   isi file WAJIB cocok magic bytes tipe yang diklaim.
// - File disimpan di uploads/inbox/<organizationId>/<uuid>.<ext> —
//   nama file dibuat server, tidak pernah dari klien/pelanggan.
//   DB menyimpan path relatif dari uploads/inbox.
// - File HANYA disajikan lewat route terotorisasi
//   /api/conversations/:id/messages/:messageId/attachment.
//
// CATATAN BACKUP: uploads/ tidak ikut dump SQL. heal.sh memulihkan
// uploads-latest.tar.gz hanya bila direktori hilang/kosong — file
// lampiran yang dibuat setelah tar terakhir tetap bisa hilang saat
// reset VM. Utang tercatat di laporan Fase 2, bukan diklaim selesai.
import { mkdir, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { basename, join, resolve, sep } from 'path';
import { randomUUID } from 'crypto';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export type AttachmentKind = 'image' | 'document';

/** Ekstensi -> { mime, kind } yang diizinkan (satu-satunya yang diterima). */
export const ATTACHMENT_ALLOWED: Record<string, { mime: string; kind: AttachmentKind }> = {
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.png': { mime: 'image/png', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.pdf': { mime: 'application/pdf', kind: 'document' },
  '.doc': { mime: 'application/msword', kind: 'document' },
  '.docx': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    kind: 'document',
  },
  '.xls': { mime: 'application/vnd.ms-excel', kind: 'document' },
  '.xlsx': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    kind: 'document',
  },
};

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.js', '.mjs', '.ts', '.php', '.py',
  '.rb', '.pl', '.com', '.scr', '.msi', '.jar', '.war', '.apk', '.vbs', '.wsf',
  '.html', '.htm', '.svg', '.zip', '.rar', '.7z', '.tar', '.gz',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

/** Nama file aman untuk ditampilkan/diunduh (bukan untuk path di disk). */
export function sanitizeAttachmentName(name: string | null | undefined): string {
  const base = basename(String(name ?? '').replace(/\\/g, '/'))
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return base || 'lampiran';
}

function magicOk(ext: string, buffer: Buffer): boolean {
  switch (ext) {
    case '.pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case '.png':
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case '.jpg':
    case '.jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case '.docx':
    case '.xlsx':
      return buffer[0] === 0x50 && buffer[1] === 0x4b; // ZIP (PK)
    case '.doc':
    case '.xls':
      return buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0; // OLE
    default:
      return false;
  }
}

export interface ValidatedAttachment {
  ext: string;
  mime: string;
  kind: AttachmentKind;
  fileName: string;
  size: number;
}

/**
 * Validasi lampiran keluar (unggahan agen). `declaredMime` dari browser
 * boleh kosong/generik, tapi bila jelas berbeda dari ekstensi = tolak.
 */
export function validateAttachmentUpload(input: {
  fileName: string;
  declaredMime?: string | null;
  buffer: Buffer;
}): { ok: true; value: ValidatedAttachment } | { ok: false; error: string } {
  const { buffer } = input;
  if (buffer.length === 0) return { ok: false, error: 'File kosong.' };
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return { ok: false, error: 'Ukuran file maksimal 10 MB.' };
  }
  const safeName = sanitizeAttachmentName(input.fileName);
  const parts = safeName.toLowerCase().split('.');
  if (parts.length < 2) return { ok: false, error: 'File harus memiliki ekstensi.' };
  for (const seg of parts.slice(1)) {
    if (BLOCKED_EXTENSIONS.has(`.${seg}`)) {
      return { ok: false, error: 'Jenis file ini tidak diizinkan.' };
    }
  }
  const ext = `.${parts[parts.length - 1]}`;
  const allowed = ATTACHMENT_ALLOWED[ext];
  if (!allowed) {
    return {
      ok: false,
      error: 'Tipe file tidak diizinkan. Hanya JPG, PNG, WEBP, PDF, DOC, DOCX, XLS, dan XLSX.',
    };
  }
  const declared = (input.declaredMime ?? '').split(';')[0].trim().toLowerCase();
  if (declared && declared !== allowed.mime && declared !== 'application/octet-stream') {
    return { ok: false, error: 'Tipe file (MIME) tidak cocok dengan ekstensinya.' };
  }
  if (!magicOk(ext, buffer)) {
    return { ok: false, error: 'Isi file tidak cocok dengan tipe yang diklaim.' };
  }
  return {
    ok: true,
    value: { ext, mime: allowed.mime, kind: allowed.kind, fileName: safeName, size: buffer.length },
  };
}

/**
 * Validasi media MASUK WhatsApp: tipe diklaim dari mime Baileys +
 * nama file dokumen bila ada. Ekstensi diturunkan dari mime yang
 * diizinkan; magic bytes tetap wajib cocok. Mime di luar daftar
 * (video/audio/stiker/dll) ditolak jujur — pemanggil mencatatnya
 * sebagai pesan placeholder, bukan membuang diam-diam.
 */
export function validateIncomingMedia(input: {
  mimeType?: string | null;
  fileName?: string | null;
  buffer: Buffer;
}): { ok: true; value: ValidatedAttachment } | { ok: false; error: string } {
  const mime = (input.mimeType ?? '').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    return { ok: false, error: `Tipe media ${mime || 'tidak dikenal'} belum didukung.` };
  }
  const fallbackName = `lampiran${ext}`;
  const name = input.fileName ? sanitizeAttachmentName(input.fileName) : fallbackName;
  const named = name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`;
  return validateAttachmentUpload({ fileName: named, declaredMime: mime, buffer: input.buffer });
}

export function attachmentBaseDir(): string {
  return join(process.cwd(), 'uploads', 'inbox');
}

/** organizationId aman sebagai segmen path (id cuid/uuid saja). */
function safeOrgSegment(organizationId: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(organizationId) ? organizationId : null;
}

/**
 * Simpan buffer lampiran; kembalikan path relatif dari uploads/inbox
 * ("<organizationId>/<uuid>.<ext>") untuk disimpan di DB.
 */
export async function saveAttachmentFile(
  organizationId: string,
  ext: string,
  buffer: Buffer,
): Promise<string> {
  const org = safeOrgSegment(organizationId);
  if (!org) throw new Error('organizationId tidak valid untuk penyimpanan lampiran.');
  if (!ATTACHMENT_ALLOWED[ext]) throw new Error('Ekstensi lampiran tidak diizinkan.');
  const dir = join(attachmentBaseDir(), org);
  await mkdir(dir, { recursive: true });
  const fileName = `${randomUUID()}${ext}`;
  await writeFile(join(dir, fileName), buffer);
  return `${org}/${fileName}`;
}

/**
 * Resolve path relatif DB -> path absolut, dengan penjagaan traversal:
 * hasil WAJIB di dalam uploads/inbox/<organizationId>/ milik kantor
 * pemanggil. Null bila path mencurigakan / file tidak ada.
 */
export function resolveAttachmentFile(
  organizationId: string,
  relativePath: string | null | undefined,
): string | null {
  const org = safeOrgSegment(organizationId);
  if (!org || !relativePath) return null;
  const orgDir = resolve(attachmentBaseDir(), org);
  const full = resolve(attachmentBaseDir(), relativePath);
  if (full !== orgDir && !full.startsWith(orgDir + sep)) return null;
  if (!existsSync(full)) return null;
  return full;
}

/** Gabungkan metadata pesan tanpa membuang kunci lama (lampiran dsb). */
export function mergeMessageMetadata(
  existing: string | null | undefined,
  patch: Record<string, unknown>,
): string {
  let base: Record<string, unknown> = {};
  try {
    const parsed = existing ? JSON.parse(existing) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed;
  } catch {
    base = {};
  }
  return JSON.stringify({ ...base, ...patch });
}

export interface AttachmentMeta {
  kind: AttachmentKind;
  fileName: string;
  mime: string;
  size: number;
  path: string;
}

/** Metadata lampiran untuk kolom metadata pesan (selain kolom attachment*). */
export function attachmentMetadata(value: ValidatedAttachment, path: string): AttachmentMeta {
  return { kind: value.kind, fileName: value.fileName, mime: value.mime, size: value.size, path };
}

/** URL terotorisasi untuk membuka lampiran satu pesan. */
export function attachmentUrl(conversationId: string, messageId: string): string {
  return `/api/conversations/${conversationId}/messages/${messageId}/attachment`;
}
