// GET /api/perusahaan/dokumen — daftar dokumen legalitas org ini.
// POST — upload dokumen baru (multipart: docType, label?, originalSize?, file).
//
// Aturan:
// - docType harus berlaku untuk businessType org saat ini.
// - Foto dikompres client-side sebelum upload; server memvalidasi ulang
//   ukuran akhir + MIME + magic bytes. PDF di atas batas DITOLAK (422)
//   — kompresi PDF jalan async SETELAH upload (Fase 4): file PDF yang
//   lolos validasi disimpan apa adanya, lalu job kompresi di-enqueue ke
//   worker (Ghostscript/qpdf) yang mengecilkan file di tempat bila bisa.
//   `optimizePdf` (pdf-lib re-save) sudah TIDAK dipakai jalur ini.
// - docType non-multiple yang sudah ada -> GANTI: file lama dihapus HANYA
//   setelah file baru berhasil disimpan + baris DB diperbarui.
// - docType multiple -> tambah baris baru.
import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { formatBytes } from '@/lib/perusahaan/constants';
import { findDocumentRequirement } from '@/lib/perusahaan/document-requirements';
import { computeCompleteness } from '@/lib/perusahaan/completeness';
import { sha256Buffer } from '@/lib/perusahaan/pdf-engine';
import {
  checkStorageQuotaForUpload,
  type StorageUsageClient,
} from '@/lib/perusahaan/storage-quota';
import {
  archivePerusahaanFile,
  deletePerusahaanFile,
  savePerusahaanFile,
  validatePerusahaanFile,
} from '@/lib/perusahaan/server';
import {
  cancelActiveJobsForDocument,
  enqueueDocumentCompressionJob,
  processDocumentJob,
} from '@/lib/perusahaan/pdf-worker';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    // CompanyDocument TIDAK punya relasi `uploadedBy` di tenant client —
    // nama pengunggah diambil terpisah dari mirror User.
    const rows = await prisma.companyDocument.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { uploadedAt: 'desc' },
    });
    const uploaderIds = [...new Set(rows.map((d) => d.uploadedById))];
    const uploaders = uploaderIds.length
      ? await prisma.user.findMany({
          where: { id: { in: uploaderIds } },
          select: { id: true, name: true },
        })
      : [];
    const uploaderById = new Map(uploaders.map((u) => [u.id, u]));
    const documents = rows.map((d) => ({
      ...d,
      uploadedBy: uploaderById.get(d.uploadedById) ?? null,
    }));
    return apiOk({
      documents: documents.map((d) => ({
        id: d.id,
        docType: d.docType,
        label: d.label,
        originalName: d.originalName,
        mimeType: d.mimeType,
        originalSize: d.originalSize,
        compressedSize: d.compressedSize,
        compressionStatus: d.compressionStatus ?? null,
        compressionMethod: d.compressionMethod ?? null,
        status: d.status,
        documentVersion: d.documentVersion,
        checksum: d.checksum,
        securityStatus: d.securityStatus,
        compressionSavingsPct: d.compressionSavingsPct,
        originalMimeType: d.originalMimeType,
        finalMimeType: d.finalMimeType,
        uploadedByName: d.uploadedBy?.name ?? 'Pengguna',
        uploadedAt: d.uploadedAt.toISOString(),
      })),
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat dokumen perusahaan.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_MANAGE', req);
    const form = await req.formData();
    const docType = String(form.get('docType') ?? '').trim();
    if (!docType) return apiErr('Jenis dokumen wajib dipilih.', 400);
    const label = String(form.get('label') ?? '').trim() || null;
    if (label && label.length > 100) return apiErr('Keterangan maksimal 100 karakter.', 400);
    const originalSizeRaw = Number(form.get('originalSize') ?? 0);
    const originalSize = Number.isFinite(originalSizeRaw) && originalSizeRaw > 0 ? Math.round(originalSizeRaw) : null;
    // Fase 5: metadata dari client (kompresi gambar Fase 3) — server tetap
    // menghitung ulang savings dari ukuran yang diterimanya; MIME asli
    // dipakai untuk originalMimeType (PNG->JPEG berubah saat kompresi).
    const originalMimeTypeRaw = String(form.get('originalMimeType') ?? '').trim() || null;
    const savingsPctRaw = Number(form.get('savingsPct') ?? NaN);
    const savingsPctClient = Number.isFinite(savingsPctRaw)
      ? Math.max(0, Math.min(100, Math.round(savingsPctRaw)))
      : null;

    const org = await prisma.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { id: true, businessType: true, entityForm: true, name: true, profileStatus: true, profileCompletedAt: true, verificationStatus: true },
    });
    if (!org) return apiErr('Perusahaan tidak ditemukan.', 404);
    // Fase 5: syarat dokumen dibaca dari registry DB (fallback konstanta).
    const def = await findDocumentRequirement(org.businessType, docType, org.entityForm);
    if (!def) {
      return apiErr(
        org.businessType
          ? `Dokumen ${docType} tidak berlaku untuk jenis usaha ${org.businessType === 'UMKM' ? 'Usaha Perorangan / UMKM' : 'Badan Usaha'}.`
          : 'Pilih Jenis Usaha di tab Informasi Perusahaan terlebih dahulu.',
        400
      );
    }
    if (def.labelOptions && label && !def.labelOptions.includes(label)) {
      return apiErr(`Keterangan harus salah satu dari: ${def.labelOptions.join(', ')}.`, 400);
    }

    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return apiErr('Tidak ada file yang diunggah.', 422);
    }
    // `Buffer` tanpa argumen tipe = Buffer<ArrayBufferLike> (TS 5.7+).
    const buffer: Buffer = Buffer.from(await file.arrayBuffer());

    // Fase 4: PDF di atas batas langsung ditolak (422) — TIDAK lagi
    // dicoba optimasi sinkron via pdf-lib. Kompresi PDF jalan async
    // setelah upload (job QUEUED -> worker Ghostscript/qpdf).
    const checked = validatePerusahaanFile(file, buffer, def);
    if (checked.error) return apiErr(checked.error, 422);

    // Fase 5 (Q11): tolak bila file baru melebihi kuota storage agregat
    // tenant (tier paket). Dicek SEBELUM file disimpan ke disk.
    // WebsiteMedia TIDAK ADA di skema legacy — cast diperlukan; runtime
    // proxy mendelegasikan ke tenant client yang memiliki model ini.
    if (ctx.tenantCode) {
      const quota = await checkStorageQuotaForUpload(
        prisma as unknown as StorageUsageClient,
        ctx.tenantCode,
        ctx.organizationId,
        buffer.length,
      );
      if (!quota.allowed) return apiErr(quota.message ?? 'Kuota penyimpanan penuh.', 422);
    }

    // Fase 5: checksum sha256 file AKHIR (yang tersimpan) + % hemat.
    // securityStatus selalu PENDING — belum ada scanner malware.
    const checksum = sha256Buffer(buffer);
    const finalSize = buffer.length;
    const origSize = originalSize ?? finalSize;
    const savingsPct =
      origSize > finalSize
        ? Math.round(((origSize - finalSize) / origSize) * 100)
        : (savingsPctClient ?? 0);

    // Simpan file baru dulu (nama dibuat server-side).
    const { storedName, filePath } = await savePerusahaanFile(
      ctx.organizationId,
      buffer,
      checked.ext!
    );

    const existing =
      def.multiple
        ? null
        : await prisma.companyDocument.findFirst({
            where: { organizationId: ctx.organizationId, docType },
            select: { id: true, filePath: true, storedName: true, documentVersion: true, checksum: true },
          });

    let saved;
    try {
      if (existing) {
        saved = await prisma.companyDocument.update({
          where: { id: existing.id },
          data: {
            label,
            originalName: file.name,
            storedName,
            filePath,
            mimeType: checked.mime!,
            originalSize: origSize,
            compressedSize: finalSize,
            status: 'DIAJUKAN',
            uploadedById: ctx.userId,
            uploadedAt: new Date(),
            verifiedById: null,
            verifiedAt: null,
            verifyNote: null,
            checksum,
            securityStatus: 'PENDING',
            documentVersion: (existing.documentVersion ?? 1) + 1,
            compressionSavingsPct: savingsPct,
            originalMimeType: originalMimeTypeRaw ?? checked.mime!,
            finalMimeType: checked.mime!,
          },
        });
      } else {
        saved = await prisma.companyDocument.create({
          data: {
            organizationId: ctx.organizationId,
            docType,
            label,
            originalName: file.name,
            storedName,
            filePath,
            mimeType: checked.mime!,
            originalSize: origSize,
            compressedSize: finalSize,
            status: 'DIAJUKAN',
            uploadedById: ctx.userId,
            checksum,
            securityStatus: 'PENDING',
            documentVersion: 1,
            compressionSavingsPct: savingsPct,
            originalMimeType: originalMimeTypeRaw ?? checked.mime!,
            finalMimeType: checked.mime!,
          },
        });
      }
    } catch (e) {
      // Baris DB gagal: bersihkan file baru yang sudah tersimpan.
      await deletePerusahaanFile(filePath);
      throw e;
    }

    // Berhasil: arsipkan file lama sebagai versi sebelumnya (Fase 5 —
    // BUKAN hapus diam-diam), lalu catat penggantian di riwayat review.
    // Bila pengarsipan gagal (file lama hilang), lanjut — upload baru
    // tetap sah; kegagalan dicatat di note riwayat.
    let archivedPath: string | null = null;
    if (existing) {
      archivedPath = await archivePerusahaanFile(
        existing.filePath,
        existing.id,
        existing.documentVersion ?? 1,
      );
      await prisma.companyDocumentReview
        .create({
          data: {
            organizationId: ctx.organizationId,
            documentId: existing.id,
            action: 'REPLACE',
            reviewerId: ctx.userId,
            note:
              `Versi ${existing.documentVersion ?? 1} diganti dengan versi ${(existing.documentVersion ?? 1) + 1}` +
              (archivedPath ? ` (file lama diarsipkan: ${archivedPath})` : ' (file lama tidak ditemukan di disk)'),
          },
        })
        .catch(() => {});
      // Dokumen terverifikasi yang diganti membatalkan status verifikasi
      // perusahaan — Master harus menilai ulang dokumen baru itu.
      if (org.verificationStatus === 'TERVERIFIKASI') {
        await prisma.organization
          .update({
            where: { id: ctx.organizationId },
            data: { verificationStatus: 'BELUM_DIAJUKAN' },
          })
          .catch(() => {});
      }
    }

    // Fase 4: PDF yang baru diunggah masuk antrean kompresi server-side
    // (async — respons upload tidak menunggu worker). Bila dokumen ini
    // menggantikan file lama, job aktif milik file lama dibatalkan dulu
    // supaya worker tidak memproses file yang sudah tidak ada.
    let compressionJobId: string | null = null;
    if (checked.mime === 'application/pdf' && ctx.tenantCode) {
      try {
        if (existing) {
          await cancelActiveJobsForDocument(ctx.tenantCode, saved.id);
        }
        const { job } = await enqueueDocumentCompressionJob(ctx.tenantCode, {
          organizationId: ctx.organizationId,
          documentId: saved.id,
          fileName: file.name,
          originalSize: buffer.length,
        });
        compressionJobId = job.id;
        // Fire-and-forget (pola retryProvisioning): kegagalan dicatat
        // worker di job itu sendiri; script process-document-jobs
        // mengambil alih retry (maks 3x).
        void processDocumentJob(job.id, ctx.tenantCode).catch(() => {});
      } catch {
        // Enqueue gagal (mis. DB sesaat tidak bisa dijangkau) — upload
        // tetap berhasil; kompresi bisa diulang lewat tombol di UI
        // (POST /api/perusahaan/dokumen/[id]/compress).
        compressionJobId = null;
      }
    }

    // Kelengkapan bisa berubah karena dokumen wajib terpenuhi.
    const orgFresh = await prisma.organization.findUnique({
      where: { id: ctx.organizationId },
      select: {
        name: true,
        phone: true,
        businessType: true,
        entityForm: true,
        industry: true,
        profileStatus: true,
        profileCompletedAt: true,
      },
    });
    const docs = await prisma.companyDocument.findMany({
      where: { organizationId: ctx.organizationId },
      select: { docType: true },
    });
    if (orgFresh) {
      const completeness = computeCompleteness(orgFresh, null, docs);
      const statusUpdate: { profileStatus: string; profileCompletedAt?: Date } = {
        profileStatus: completeness.status,
      };
      if (completeness.status === 'LENGKAP' && !orgFresh.profileCompletedAt) {
        statusUpdate.profileCompletedAt = new Date();
      }
      if (orgFresh.profileStatus !== completeness.status || statusUpdate.profileCompletedAt) {
        await prisma.organization.update({
          where: { id: ctx.organizationId },
          data: statusUpdate,
        });
      }
    }

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'PERUSAHAAN_UPLOAD_DOKUMEN',
      module: 'PERUSAHAAN',
      description: `${ctx.name} mengunggah dokumen ${def.label} (${file.name}, ${formatBytes(buffer.length)})${existing ? ' — menggantikan dokumen lama' : ''}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(
      {
        id: saved.id,
        docType: saved.docType,
        label: saved.label,
        originalName: saved.originalName,
        mimeType: saved.mimeType,
        originalSize: saved.originalSize,
        compressedSize: saved.compressedSize,
        status: saved.status,
        documentVersion: saved.documentVersion,
        checksum: saved.checksum,
        securityStatus: saved.securityStatus,
        compressionSavingsPct: saved.compressionSavingsPct,
        originalMimeType: saved.originalMimeType,
        finalMimeType: saved.finalMimeType,
        compressionJobId,
        uploadedAt: saved.uploadedAt.toISOString(),
      },
      201
    );
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengunggah dokumen perusahaan.', 500);
  }
}
