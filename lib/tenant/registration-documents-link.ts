// Linking dokumen pendaftaran Jalur B -> CompanyDocument tenant —
// WOORK Company Management 2.1, Fase 7.
//
// Masalah (audit §2.9): dokumen Jalur B tetap di
// uploads/registrations/<id>/ dan TIDAK dipindah/dihubungkan ke
// CompanyDocument tenant saat approve — OWNER tidak bisa melihat
// dokumen yang ia kirim di tab Dokumen /perusahaan.
//
// Dipanggil sebagai langkah LINKING_DOCS di runProvisioningSteps
// (setelah VERIFYING, sebelum DONE) bila provisioning membawa
// registrationId, dan best-effort dari approveRegistration bila tenant
// diadopsi dalam keadaan sudah ACTIVE (dibuat sebelum Fase 7).
//
// Aturan:
// - File DISALIN (bukan dipindah) dari uploads/registrations/<regId>/
//   ke uploads/perusahaan/<orgId>/ memakai savePerusahaanFile (nama
//   server-side uuid + ekstensi, pola upload normal Fase 5). Arsip
//   pendaftaran di master tetap utuh untuk audit Master (termasuk
//   pencatatan akses KTP).
// - Pemetaan tipe mengikuti registry Fase 5 (CompanyDocument.docType):
//   identitas NIB/AKTA/SK, KTP PIC, NPWP, dokumen koperasi. SUPPORTING
//   tidak punya padanan di registry — disimpan apa adanya sebagai
//   docType 'SUPPORTING' dan tampil di "Arsip Dokumen Sebelumnya" di
//   tab Dokumen (pola dokumen yang jenis usahanya berubah).
// - Metadata diisi seperti upload normal Fase 5: checksum sha256 file
//   yang disalin, originalSize = compressedSize (tidak dikompres ulang
//   saat linking), compressionSavingsPct = 0, securityStatus PENDING
//   (tanpa scanner malware), documentVersion 1, status DIAJUKAN.
// - Idempotency (retry tidak menduplikasi): dua jangkar —
//   CompanyDocument.registrationDocumentId (@unique, dicek sebelum
//   membuat) + TenantRegistrationDocument.linkedCompanyDocumentId
//   (ditulis setelah CompanyDocument dibuat; bila crash di antara
//   keduanya, retry menemukan baris tenant lewat jangkar pertama dan
//   hanya memperbaiki tautan master).
// - File pendaftaran yang hilang di disk = ERROR (provisioning gagal,
//   terlihat di job + bisa di-retry setelah file dipulihkan) — lebih
//   baik gagal berisik daripada tenant aktif dengan dokumen hilang
//   diam-diam.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { masterPrisma } from './master';
import { savePerusahaanFile } from '../perusahaan/server';
import { sha256Buffer } from '../perusahaan/pdf-engine';

/** Pemetaan docType pendaftaran -> docType CompanyDocument (registry Fase 5). */
export function mapRegistrationDocType(
  docType: string,
  docSubtype: string | null,
): { docType: string; label: string | null } {
  switch (docType) {
    case 'COMPANY_IDENTITY':
      if (docSubtype === 'NIB') return { docType: 'NIB', label: 'NIB' };
      if (docSubtype === 'AKTA') return { docType: 'AKTA_PENDIRIAN', label: 'AKTA' };
      if (docSubtype === 'SK_KEMENKUMHAM') return { docType: 'SK_KEMENKUMHAM', label: 'SK_KEMENKUMHAM' };
      return { docType: 'COMPANY_IDENTITY', label: docSubtype };
    case 'PIC_KTP':
      return { docType: 'KTP_PIC', label: null };
    case 'NPWP':
      return { docType: 'NPWP_PERUSAHAAN', label: null };
    case 'COOPERATIVE':
      if (docSubtype === 'SK_KOPERASI') return { docType: 'SK_KEMENKUMHAM', label: 'SK_KOPERASI' };
      if (docSubtype === 'AKTA_KOPERASI') return { docType: 'AKTA_PENDIRIAN', label: 'AKTA_KOPERASI' };
      return { docType: 'COOPERATIVE', label: docSubtype };
    case 'SUPPORTING':
      return { docType: 'SUPPORTING', label: null };
    default:
      return { docType, label: docSubtype };
  }
}

function registrationFilePath(storedPath: string, registrationId: string): string | null {
  const normalized = storedPath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (
    segments.length !== 4 ||
    segments[0] !== 'uploads' ||
    segments[1] !== 'registrations' ||
    segments[2] !== registrationId
  ) {
    return null;
  }
  const file = basename(segments[3]);
  if (!file || file === '.' || file === '..') return null;
  return join(process.cwd(), 'uploads', 'registrations', registrationId, file);
}

function extFromFileName(fileName: string, mimeType: string): string {
  const base = basename(fileName.replace(/\\/g, '/'));
  const dot = base.lastIndexOf('.');
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot).toLowerCase();
    if (['.pdf', '.jpg', '.jpeg', '.png'].includes(ext)) return ext;
  }
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  return '.jpg';
}

export interface LinkRegistrationDocumentsResult {
  linked: number;
  skipped: number;
  linkedDocumentIds: string[];
}

/**
 * Salin + hubungkan semua dokumen pendaftaran ke CompanyDocument tenant.
 * Aman diulang: dokumen yang sudah terhubung dilewati (bukan diduplikasi).
 */
export async function linkRegistrationDocumentsToTenant(
  client: TenantPrismaClient,
  opts: {
    tenantId: string;
    registrationId: string;
    /** Id User OWNER di DB tenant (mirror PlatformUser) — pengunggah dokumen. */
    uploadedById: string;
  },
): Promise<LinkRegistrationDocumentsResult> {
  const regDocs = await masterPrisma.tenantRegistrationDocument.findMany({
    where: { registrationId: opts.registrationId },
    orderBy: { createdAt: 'asc' },
  });
  let linked = 0;
  let skipped = 0;
  const linkedDocumentIds: string[] = [];

  for (const doc of regDocs) {
    // Jangkar 1 (master): sudah tertaut + baris tenant masih ada -> lewati.
    if (doc.linkedCompanyDocumentId) {
      const stillThere = await client.companyDocument.findUnique({
        where: { id: doc.linkedCompanyDocumentId },
        select: { id: true },
      });
      if (stillThere) {
        skipped++;
        linkedDocumentIds.push(stillThere.id);
        continue;
      }
      // Tautan master menunjuk baris tenant yang sudah dihapus — hubungkan ulang.
    } else {
      // Jangkar 2 (tenant): baris sudah ada dari percobaan sebelumnya
      // yang mati sebelum tautan master sempat ditulis -> perbaiki tautan saja.
      const existing = await client.companyDocument.findUnique({
        where: { registrationDocumentId: doc.id },
        select: { id: true },
      });
      if (existing) {
        await masterPrisma.tenantRegistrationDocument.update({
          where: { id: doc.id },
          data: { linkedCompanyDocumentId: existing.id },
        });
        skipped++;
        linkedDocumentIds.push(existing.id);
        continue;
      }
    }

    const fullPath = registrationFilePath(doc.storedPath, opts.registrationId);
    if (!fullPath) {
      throw new Error(
        `Dokumen pendaftaran ${doc.fileName} punya storedPath tidak valid (${doc.storedPath}) — linking dibatalkan.`,
      );
    }
    let buffer: Buffer;
    try {
      buffer = await readFile(fullPath);
    } catch {
      throw new Error(
        `File dokumen pendaftaran ${doc.fileName} tidak ditemukan di disk (${doc.storedPath}) — linking dibatalkan.`,
      );
    }
    if (buffer.length !== doc.fileSize) {
      console.warn(
        `[registration-docs-link] ukuran file di disk (${buffer.length}) berbeda dari catatan pendaftaran (${doc.fileSize}) untuk ${doc.fileName} — dipakai ukuran disk.`,
      );
    }
    const mapped = mapRegistrationDocType(doc.docType, doc.docSubtype);
    const { storedName, filePath } = await savePerusahaanFile(
      opts.tenantId,
      buffer,
      extFromFileName(doc.fileName, doc.mimeType),
    );
    const created = await client.companyDocument.create({
      data: {
        organizationId: opts.tenantId,
        docType: mapped.docType,
        label: mapped.label,
        originalName: doc.fileName,
        storedName,
        filePath,
        mimeType: doc.mimeType,
        originalMimeType: doc.mimeType,
        finalMimeType: doc.mimeType,
        originalSize: buffer.length,
        compressedSize: buffer.length,
        compressionSavingsPct: 0,
        checksum: sha256Buffer(buffer),
        securityStatus: 'PENDING',
        documentVersion: 1,
        status: 'DIAJUKAN',
        uploadedById: opts.uploadedById,
        registrationDocumentId: doc.id,
      },
    });
    await masterPrisma.tenantRegistrationDocument.update({
      where: { id: doc.id },
      data: { linkedCompanyDocumentId: created.id },
    });
    linked++;
    linkedDocumentIds.push(created.id);
  }

  return { linked, skipped, linkedDocumentIds };
}
