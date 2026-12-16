// Website Builder 2.0 (Fase 1, Langkah 6) — media library tenant.
//
// Storage TETAP LOKAL di disk (keputusan user 2026-12-01): folder
// `uploads/website/<organizationId>/`. Validasi mengikuti pola E-ARSIP
// (lib/earsip/server.ts): maks 10 MB/file, ekstensi + magic bytes.
// SVG diizinkan dengan pemeriksaan isi ketat (harus diawali <svg, tanpa
// <script / handler on* / javascript:) karena SVG adalah XML, bukan
// biner — tidak ada magic bytes.
//
// ASUMSI (dicatat, belum diputuskan user): kuota agregat per tenant
// 500 MB. Bila terlampaui, upload ditolak sampai ada file yang dihapus.
import { mkdir, writeFile, unlink } from 'fs/promises';
import { join } from 'path';
import { randomUUID } from 'crypto';

export const WEBSITE_MEDIA_DIR = 'uploads/website';
export const MAX_WEBSITE_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB / file
/** Kuota agregat media per tenant (ASUMSI Fase 1 — belum diputuskan user). */
export const WEBSITE_MEDIA_TOTAL_CAP_BYTES = 500 * 1024 * 1024; // 500 MB

const IMAGE_MAGIC: Record<string, { mime: string; check: (b: Buffer) => boolean }> = {
  '.png': {
    mime: 'image/png',
    check: (b) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  '.jpg': {
    mime: 'image/jpeg',
    check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  '.jpeg': {
    mime: 'image/jpeg',
    check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  '.webp': {
    mime: 'image/webp',
    check: (b) =>
      b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  '.gif': {
    mime: 'image/gif',
    check: (b) => {
      const head = b.subarray(0, 6).toString('ascii');
      return head === 'GIF87a' || head === 'GIF89a';
    },
  },
};

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.php', '.js', '.mjs', '.html', '.htm', '.zip', '.rar', '.7z',
  '.svgz', '.xml', '.swf', '.jar', '.war', '.py', '.rb', '.pl', '.ps1', '.vbs', '.com', '.scr',
]);

export function sanitizeWebsiteFileName(originalName: string): string | null {
  const base = originalName.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..') return null;
  const cleaned = base.replace(/[^A-Za-z0-9._\-() ]+/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned;
}

/**
 * Validasi file media. Mengembalikan { error } bila ditolak, atau
 * { ext, mime } bila diterima. Menolak: kosong / > 10 MB, ekstensi
 * terlarang di segmen mana pun, MIME tidak cocok, isi tidak cocok
 * dengan tipe yang diklaim (magic bytes; SVG diperiksa isi XML-nya).
 */
export function validateWebsiteMediaFile(
  file: File,
  buffer: Buffer,
): { error?: string; ext?: string; mime?: string } {
  if (file.size === 0 || buffer.length === 0) return { error: 'File kosong.' };
  if (file.size > MAX_WEBSITE_MEDIA_BYTES || buffer.length > MAX_WEBSITE_MEDIA_BYTES) {
    return { error: 'Ukuran file maksimal 10 MB.' };
  }
  const safeName = sanitizeWebsiteFileName(file.name);
  if (!safeName) return { error: 'Nama file tidak valid.' };
  const parts = safeName.toLowerCase().split('.');
  if (parts.length < 2) return { error: 'File harus memiliki ekstensi.' };
  for (const seg of parts.slice(1)) {
    if (BLOCKED_EXTENSIONS.has(`.${seg}`)) return { error: 'Jenis file ini tidak diizinkan.' };
  }
  const ext = `.${parts[parts.length - 1]}`;
  if (ext === '.svg') {
    // K-2: periksa SELURUH isi (bukan 4.096 byte pertama — script bisa
    // ditaruh sesudah padding komentar panjang). SVG tetap diizinkan
    // di media website karena logo/ilustrasi vektor memang kebutuhan
    // situs, TAPI penyajiannya memakai CSP sandbox + nosniff
    // (lib/file-serve.ts) sehingga kalaupun ada konten aktif yang
    // lolos pola di bawah, ia tidak jalan saat dibuka langsung.
    const whole = buffer.toString('utf8');
    const head = whole.trimStart().toLowerCase();
    if (!head.startsWith('<svg') && !head.startsWith('<?xml')) {
      return { error: 'Isi file tidak cocok dengan tipe yang diklaim.' };
    }
    if (
      /<script|javascript:|on\w+\s*=|<foreignobject|<iframe|<object|<embed|<form|data:text\/html|<!entity/i.test(
        whole,
      )
    ) {
      return { error: 'SVG mengandung konten aktif yang tidak diizinkan.' };
    }
    return { ext, mime: 'image/svg+xml' };
  }
  const rule = IMAGE_MAGIC[ext];
  if (!rule) {
    return { error: 'Tipe file tidak diizinkan. Hanya PNG, JPG, WEBP, GIF, dan SVG.' };
  }
  if (file.type && file.type !== rule.mime && file.type !== 'application/octet-stream') {
    return { error: 'Tipe file (MIME) tidak cocok dengan ekstensinya.' };
  }
  if (!rule.check(buffer)) return { error: 'Isi file tidak cocok dengan tipe yang diklaim.' };
  return { ext, mime: rule.mime };
}

/** Simpan file ke uploads/website/<organizationId>/<id>-<rand8><ext>. */
export async function saveWebsiteMediaFile(
  organizationId: string,
  mediaId: string,
  buffer: Buffer,
  ext: string,
): Promise<string> {
  const dir = join(process.cwd(), WEBSITE_MEDIA_DIR, organizationId);
  await mkdir(dir, { recursive: true });
  const stored = `${mediaId}-${randomUUID().slice(0, 8)}${ext}`;
  await writeFile(join(dir, stored), buffer);
  return `${WEBSITE_MEDIA_DIR}/${organizationId}/${stored}`;
}

/** Path absolut dari path relatif tersimpan; null bila kosong/tidak aman. */
export function websiteMediaFilePath(storedPath: string | null | undefined): string | null {
  if (!storedPath || typeof storedPath !== 'string') return null;
  const prefix = `${WEBSITE_MEDIA_DIR}/`;
  if (!storedPath.startsWith(prefix)) return null;
  const rest = storedPath.slice(prefix.length);
  if (!rest || rest.includes('..') || rest.includes('/') && rest.split('/').length !== 2) return null;
  const [orgId, file] = rest.split('/');
  if (!orgId || !file || file.includes('/') || file.includes('\\')) return null;
  return join(process.cwd(), WEBSITE_MEDIA_DIR, orgId, file);
}

/** Hapus file fisik (best effort — gagal hapus tidak menggagalkan request). */
export async function deleteWebsiteMediaFile(storedPath: string | null | undefined): Promise<void> {
  const abs = websiteMediaFilePath(storedPath);
  if (!abs) return;
  try {
    await unlink(abs);
  } catch {
    // best effort
  }
}
