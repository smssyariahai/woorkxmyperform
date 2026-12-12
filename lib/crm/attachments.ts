// Lampiran file per pelanggan (Fase 2 CRM, 2026-12-11).
//
// Aturan SAMA dengan lampiran Inbox/E-Arsip (lib/inbox/attachment.ts
// dipakai ulang untuk validasi): maks 10 MB; JPG/PNG/WEBP/PDF/DOC/
// DOCX/XLS/XLSX; ekstensi ganda berbahaya ditolak; magic bytes wajib
// cocok. File di uploads/crm/<organizationId>/<uuid>.<ext> — nama
// dibuat server. DB menyimpan path relatif; path mentah TIDAK
// pernah dikirim ke klien (DTO di bawah tanpa storagePath).
//
// CATATAN BACKUP: uploads/ tidak ikut dump SQL. heal.sh memulihkan
// uploads-latest.tar.gz hanya bila direktori hilang/kosong — file
// lampiran pelanggan setelah tar terakhir tetap bisa hilang saat
// reset VM. Utang tercatat, bukan diklaim selesai.
import { mkdir, unlink, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join, resolve, sep } from 'path';
import { randomUUID } from 'crypto';
import {
  ATTACHMENT_ALLOWED,
  validateAttachmentUpload,
  type ValidatedAttachment,
} from '../inbox/attachment';

export { validateAttachmentUpload };
export type { ValidatedAttachment };

export function customerAttachmentBaseDir(): string {
  return join(process.cwd(), 'uploads', 'crm');
}

function safeOrgSegment(organizationId: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(organizationId) ? organizationId : null;
}

/** Simpan buffer; kembalikan path relatif dari uploads/crm untuk DB. */
export async function saveCustomerAttachmentFile(
  organizationId: string,
  ext: string,
  buffer: Buffer,
): Promise<string> {
  const org = safeOrgSegment(organizationId);
  if (!org) throw new Error('organizationId tidak valid untuk penyimpanan lampiran.');
  if (!ATTACHMENT_ALLOWED[ext]) throw new Error('Ekstensi lampiran tidak diizinkan.');
  const dir = join(customerAttachmentBaseDir(), org);
  await mkdir(dir, { recursive: true });
  const fileName = `${randomUUID()}${ext}`;
  await writeFile(join(dir, fileName), buffer);
  return `${org}/${fileName}`;
}

/**
 * Resolve path relatif DB -> path absolut dengan penjagaan
 * traversal: hasil WAJIB di dalam uploads/crm/<organizationId>/
 * milik kantor pemanggil. Null bila mencurigakan / file tidak ada.
 */
export function resolveCustomerAttachmentFile(
  organizationId: string,
  relativePath: string | null | undefined,
): string | null {
  const org = safeOrgSegment(organizationId);
  if (!org || !relativePath) return null;
  const orgDir = resolve(customerAttachmentBaseDir(), org);
  const full = resolve(customerAttachmentBaseDir(), relativePath);
  if (full !== orgDir && !full.startsWith(orgDir + sep)) return null;
  if (!existsSync(full)) return null;
  return full;
}

/** Hapus file fisik (best-effort; baris DB adalah kebenaran). */
export async function deleteCustomerAttachmentFile(
  organizationId: string,
  relativePath: string | null | undefined,
): Promise<void> {
  const full = resolveCustomerAttachmentFile(organizationId, relativePath);
  if (!full) return;
  await unlink(full).catch(() => {});
}

export interface CustomerAttachmentRow {
  id: string;
  customerId: string;
  fileName: string;
  mime: string;
  size: number;
  uploadedById: string;
  createdAt: Date;
}

/** DTO klien: TANPA storagePath. downloadUrl = route terotorisasi. */
export function toCustomerAttachmentDto(
  row: CustomerAttachmentRow,
  uploaderName?: string | null,
) {
  return {
    id: row.id,
    customerId: row.customerId,
    fileName: row.fileName,
    mime: row.mime,
    size: row.size,
    uploadedById: row.uploadedById,
    uploadedByName: uploaderName ?? null,
    createdAt: row.createdAt,
    downloadUrl: `/api/customers/${row.customerId}/attachments/${row.id}/download`,
  };
}
