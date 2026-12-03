// Worker kompresi PDF async (Fase 4, Company Management 2.1).
//
// Alur: upload PDF -> job QUEUED -> worker proses async (fire-and-forget
// dari route, atau via script `scripts/process-document-jobs.ts` untuk
// cron/manual) -> status bisa dipoll lewat
// GET /api/perusahaan/dokumen/[id]/compression.
//
// Tanpa queue infra baru (tanpa BullMQ/Redis): job dicatat di
// DocumentProcessingJob (tenant DB) dan diproses fire-and-forget di
// proses server yang sama — pola yang sama dengan `retryProvisioning`
// (POST /api/super/tenants/[id]/retry). Worker me-resolve client tenant
// sendiri via `getTenantClientForCode` (master + secret registry), jadi
// TIDAK bergantung pada konteks request/ALS pemanggil — aman dipanggil
// setelah respons dikirim maupun dari script cron.
//
// Staging privat: file kerja (salinan asli + kandidat hasil kompresi)
// tinggal di `uploads/staging/<organizationId>/<jobId>/` — BUKAN
// direktori publik (tidak ada route yang menyajikan uploads/staging).
// File final di `uploads/perusahaan/...` baru diganti (rename) setelah
// hasil kompresi TERVERIFIKASI; bila job FAILED/SKIPPED, file asli tetap
// dipakai dan staging dibersihkan. Dokumen TIDAK PERNAH dikirim ke
// kompresor pihak ketiga.
//
// Idempotency: satu job aktif per dokumen (cek aplikasi + partial unique
// index di migrasi 20261202130000_document_processing_jobs). Retry:
// maksimal 3 upaya (attempts), backoff 60 dtk x attempts, dijalankan
// oleh script process-document-jobs / POST compress ulang.

import { copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DocumentProcessingJob, PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { findDocType, formatBytes } from './constants';
import { compressPdf, engineVersions, sha256File } from './pdf-engine';
import { PERUSAHAAN_UPLOAD_DIR, perusahaanFilePath } from './server';

export const PDF_JOB_ACTIVE_STATUSES = ['QUEUED', 'VALIDATING', 'SCANNING', 'COMPRESSING', 'VERIFYING'] as const;
export const PDF_JOB_TERMINAL_STATUSES = ['COMPLETED', 'FAILED', 'CANCELLED'] as const;

/** Maksimal upaya pemrosesan per job (termasuk upaya pertama). */
export const PDF_JOB_MAX_ATTEMPTS = 3;
/** Backoff antar upaya: 60 dtk x attempts (60 dtk, lalu 120 dtk). */
export const PDF_JOB_RETRY_BACKOFF_BASE_MS = 60_000;
/** Job aktif yang tidak bergerak lebih lama dari ini dianggap mati (server restart/crash). */
export const PDF_JOB_STALE_MS = 10 * 60_000;

/** Direktori staging privat (di bawah uploads/, ikut .gitignore). */
export const PERUSAHAAN_STAGING_DIR = join(process.cwd(), 'uploads', 'staging');

type TenantClient = TenantPrismaClient;

export interface EnqueueResult {
  job: DocumentProcessingJob;
  /** false bila job aktif sudah ada (idempotency — tidak dibuat baru). */
  created: boolean;
}

export interface JobSummary {
  id: string;
  documentId: string | null;
  fileName: string;
  status: string;
  engine: string | null;
  profile: string | null;
  originalSize: number;
  finalSize: number | null;
  savingsPct: number | null;
  method: string | null;
  engineVersion: string | null;
  durationMs: number | null;
  checksum: string | null;
  errorMessage: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export function serializeJob(job: DocumentProcessingJob): JobSummary {
  return {
    id: job.id,
    documentId: job.documentId,
    fileName: job.fileName,
    status: job.status,
    engine: job.engine,
    profile: job.profile,
    originalSize: job.originalSize,
    finalSize: job.finalSize,
    savingsPct: job.savingsPct,
    method: job.method,
    engineVersion: job.engineVersion,
    durationMs: job.durationMs,
    checksum: job.checksum,
    errorMessage: job.errorMessage,
    attempts: job.attempts,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

function stagingDirForJob(organizationId: string, jobId: string): string {
  return join(PERUSAHAAN_STAGING_DIR, organizationId, jobId);
}

async function cleanupStaging(organizationId: string, jobId: string): Promise<void> {
  await rm(stagingDirForJob(organizationId, jobId), { recursive: true, force: true }).catch(() => {});
}

/** Status kompresi di CompanyDocument mengikuti status job. */
function docStatusForJobStatus(jobStatus: string): string | null {
  switch (jobStatus) {
    case 'QUEUED':
      return 'QUEUED';
    case 'VALIDATING':
    case 'SCANNING':
    case 'COMPRESSING':
    case 'VERIFYING':
      return 'COMPRESSING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'FAILED':
      return 'FAILED';
    default:
      return null;
  }
}

async function setDocCompression(
  client: TenantClient,
  documentId: string,
  status: string,
  method?: string | null,
  // Fase 5: bila file akhir diketahui (checksum hasil job), tulis juga
  // metadata lengkap dokumen (file tidak berubah pada jalur ini, jadi
  // checksum = checksum file yang dipakai).
  meta?: { checksum?: string | null; savingsPct?: number | null },
): Promise<void> {
  const data: {
    compressionStatus: string;
    compressionMethod?: string | null;
    checksum?: string | null;
    compressionSavingsPct?: number | null;
    finalMimeType?: string;
  } = {
    compressionStatus: status,
  };
  if (method !== undefined) data.compressionMethod = method;
  if (meta?.checksum !== undefined) data.checksum = meta.checksum;
  if (meta?.savingsPct !== undefined) data.compressionSavingsPct = meta.savingsPct;
  if (meta?.checksum !== undefined) data.finalMimeType = 'application/pdf';
  await client.companyDocument.update({ where: { id: documentId }, data }).catch(() => {});
}

/**
 * Ambil job aktif (bila ada) untuk satu dokumen. Dipakai idempotency
 * enqueue + guard POST compress ulang.
 */
export async function findActiveJobForDocument(
  client: TenantClient,
  documentId: string,
): Promise<DocumentProcessingJob | null> {
  return client.documentProcessingJob.findFirst({
    where: { documentId, status: { in: [...PDF_JOB_ACTIVE_STATUSES] } },
    orderBy: { createdAt: 'desc' },
  });
}

export async function findLatestJobForDocument(
  client: TenantClient,
  documentId: string,
): Promise<DocumentProcessingJob | null> {
  return client.documentProcessingJob.findFirst({
    where: { documentId },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Enqueue kompresi untuk satu dokumen PDF. Idempotent: bila sudah ada job
 * aktif untuk dokumen itu, kembalikan job tersebut (created: false).
 * Juga menandai CompanyDocument.compressionStatus = 'QUEUED'.
 */
export async function enqueueDocumentCompressionJob(
  tenantCode: string,
  args: { organizationId: string; documentId: string; fileName: string; originalSize: number },
): Promise<EnqueueResult> {
  const client = await getTenantClientForCode(tenantCode);
  const existing = await findActiveJobForDocument(client, args.documentId);
  if (existing) return { job: existing, created: false };
  try {
    const job = await client.documentProcessingJob.create({
      data: {
        organizationId: args.organizationId,
        documentId: args.documentId,
        fileName: args.fileName,
        status: 'QUEUED',
        originalSize: args.originalSize,
      },
    });
    await setDocCompression(client, args.documentId, 'QUEUED');
    return { job, created: true };
  } catch (e: unknown) {
    // Balap dengan enqueue lain: partial unique index menolak job aktif
    // kedua (P2002) — kembalikan job aktif yang sudah ada.
    const code = (e as { code?: string })?.code;
    if (code === 'P2002') {
      const raced = await findActiveJobForDocument(client, args.documentId);
      if (raced) return { job: raced, created: false };
    }
    throw e;
  }
}

/** Batalkan semua job aktif untuk satu dokumen (mis. dokumen diganti/dihapus). */
export async function cancelActiveJobsForDocument(tenantCode: string, documentId: string): Promise<number> {
  const client = await getTenantClientForCode(tenantCode);
  const res = await client.documentProcessingJob.updateMany({
    where: { documentId, status: { in: [...PDF_JOB_ACTIVE_STATUSES] } },
    data: { status: 'CANCELLED' },
  });
  return res.count;
}

export async function getLatestCompressionJob(
  tenantCode: string,
  documentId: string,
): Promise<DocumentProcessingJob | null> {
  const client = await getTenantClientForCode(tenantCode);
  return findLatestJobForDocument(client, documentId);
}

class JobCancelledError extends Error {
  constructor() {
    super('Job dibatalkan.');
    this.name = 'JobCancelledError';
  }
}

/**
 * Pindah status job; throw JobCancelledError bila job sudah CANCELLED
 * (mis. dokumen diganti/dihapus saat worker berjalan). Status dokumen
 * ikut diperbarui (kecuali bila method SKIPPED_SIGNED — ditangani
 * pemanggil secara eksplisit).
 */
async function setJobStatus(
  client: TenantClient,
  job: DocumentProcessingJob,
  status: string,
): Promise<DocumentProcessingJob> {
  const fresh = await client.documentProcessingJob.findUnique({ where: { id: job.id } });
  if (!fresh) throw new Error(`Job ${job.id} tidak ditemukan.`);
  if (fresh.status === 'CANCELLED') throw new JobCancelledError();
  const updated = await client.documentProcessingJob.update({
    where: { id: job.id },
    data: { status },
  });
  const docStatus = docStatusForJobStatus(status);
  if (docStatus && job.documentId) {
    await setDocCompression(client, job.documentId, docStatus);
  }
  return updated;
}

async function failJob(
  client: TenantClient,
  job: DocumentProcessingJob,
  startedAt: number,
  errorMessage: string,
  extra: Partial<Pick<DocumentProcessingJob, 'finalSize' | 'savingsPct' | 'method' | 'engine' | 'profile' | 'engineVersion' | 'checksum'>> = {},
): Promise<DocumentProcessingJob> {
  const updated = await client.documentProcessingJob.update({
    where: { id: job.id },
    data: {
      status: 'FAILED',
      errorMessage: errorMessage.slice(0, 500),
      durationMs: Date.now() - startedAt,
      ...extra,
    },
  });
  if (job.documentId) await setDocCompression(client, job.documentId, 'FAILED');
  return updated;
}

/**
 * Proses satu job sampai selesai. Klaim atomik: hanya job QUEUED yang
 * diambil (updateMany bersyarat — bila 0 baris terpengaruh, job sudah
 * diklaim worker lain / sudah terminal). Mengembalikan job akhir.
 * TIDAK throw untuk kegagalan bisnis (FAILED tercatat di job); throw
 * hanya bila job tidak ditemukan / client tidak bisa di-resolve.
 */
export async function processDocumentJob(jobId: string, tenantCode: string): Promise<DocumentProcessingJob> {
  const client = await getTenantClientForCode(tenantCode);
  const startedAt = Date.now();
  // Klaim atomik + hitung upaya.
  const claimed = await client.documentProcessingJob.updateMany({
    where: { id: jobId, status: 'QUEUED' },
    data: { status: 'VALIDATING', attempts: { increment: 1 } },
  });
  if (claimed.count === 0) {
    const current = await client.documentProcessingJob.findUnique({ where: { id: jobId } });
    if (!current) throw new Error(`Job kompresi ${jobId} tidak ditemukan.`);
    return current;
  }
  let job = (await client.documentProcessingJob.findUnique({ where: { id: jobId } }))!;
  const stagingDir = stagingDirForJob(job.organizationId, job.id);
  const originalChecksum = { value: null as string | null };
  // Jalur gagal apa pun setelah staging dibuat HARUS membersihkan staging
  // (bug awal: job FAILED karena PDF terenkripsi meninggalkan direktori
  // staging). Helper ini dipakai semua `return failJob` di bawah —
  // cleanup adalah no-op bila staging belum dibuat.
  const failAndCleanup = async (
    errorMessage: string,
    extra: Partial<
      Pick<
        DocumentProcessingJob,
        'finalSize' | 'savingsPct' | 'method' | 'engine' | 'profile' | 'engineVersion' | 'checksum'
      >
    > = {},
  ): Promise<DocumentProcessingJob> => {
    const failed = await failJob(client, job, startedAt, errorMessage, extra);
    await cleanupStaging(job.organizationId, job.id);
    return failed;
  };
  try {
    // --- Dokumen + target ukuran ---
    if (!job.documentId) {
      return failAndCleanup('Job tidak terikat dokumen (documentId kosong).');
    }
    const doc = await client.companyDocument.findUnique({ where: { id: job.documentId } });
    if (!doc) {
      // Dokumen sudah dihapus — job tidak punya file untuk diproses.
      await client.documentProcessingJob.update({
        where: { id: job.id },
        data: { status: 'CANCELLED', errorMessage: 'Dokumen sudah dihapus.', durationMs: Date.now() - startedAt },
      });
      return (await client.documentProcessingJob.findUnique({ where: { id: job.id } }))!;
    }
    if (doc.mimeType !== 'application/pdf') {
      return failAndCleanup(`Dokumen bukan PDF (${doc.mimeType}) — tidak bisa dikompresi sebagai PDF.`);
    }
    const org = await client.organization.findUnique({
      where: { id: job.organizationId },
      select: { businessType: true },
    });
    const def = findDocType(org?.businessType ?? null, doc.docType);
    if (!def) {
      return failAndCleanup(`Jenis dokumen ${doc.docType} tidak dikenal untuk jenis usaha ini.`);
    }
    const targetBytes = def.maxBytes;
    const sourcePath = perusahaanFilePath(doc.filePath);
    if (!sourcePath) {
      return failAndCleanup('Path file dokumen tidak valid.');
    }

    // --- Staging privat: salin file asli ke staging, semua kerja di sana ---
    await mkdir(stagingDir, { recursive: true });
    const stagedOriginal = join(stagingDir, 'original.pdf');
    try {
      await copyFile(sourcePath, stagedOriginal);
    } catch {
      return failAndCleanup('File asli dokumen tidak ditemukan di penyimpanan.');
    }
    originalChecksum.value = await sha256File(stagedOriginal).catch(() => null);

    // --- VALIDATING: engine tersedia? ---
    const versions = await engineVersions();
    if (!versions.qpdf) {
      return failAndCleanup('qpdf tidak tersedia di server — kompresi PDF tidak bisa jalan.', {
        checksum: originalChecksum.value,
      });
    }

    // --- SCANNING + COMPRESSING + VERIFYING (di dalam compressPdf) ---
    job = await setJobStatus(client, job, 'SCANNING');
    job = await setJobStatus(client, job, 'COMPRESSING');
    let result;
    try {
      result = await compressPdf(stagedOriginal, stagingDir, targetBytes);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Gagal mengompres PDF.';
      return failAndCleanup(msg, { checksum: originalChecksum.value });
    }
    job = await setJobStatus(client, job, 'VERIFYING');

    // --- Hasil: dilewati (bertanda tangan) ---
    if (result.method === 'skipped-signed') {
      const updated = await client.documentProcessingJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          method: 'skipped-signed',
          finalSize: result.outputBytes,
          savingsPct: 0,
          checksum: result.checksum,
          durationMs: Date.now() - startedAt,
          // Fase 9 (F2 kosmetik): bersihkan pesan gagal dari upaya
          // sebelumnya — job yang COMPLETED tidak boleh menyimpan
          // errorMessage usang.
          errorMessage: null,
        },
      });
      await setDocCompression(client, job.documentId!, 'SKIPPED_SIGNED', 'skipped-signed', {
        checksum: result.checksum,
        savingsPct: 0,
      });
      await cleanupStaging(job.organizationId, job.id);
      return updated;
    }

    // --- Hasil: tidak ada kandidat lebih kecil -> file asli dipertahankan ---
    if (result.method === 'kept-original') {
      const updated = await client.documentProcessingJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          method: 'kept-original',
          engine: null,
          profile: null,
          finalSize: result.outputBytes,
          savingsPct: 0,
          checksum: result.checksum,
          engineVersion: null,
          durationMs: Date.now() - startedAt,
          // Fase 9 (F2 kosmetik): bersihkan pesan gagal upaya sebelumnya.
          errorMessage: null,
        },
      });
      await setDocCompression(client, job.documentId!, 'COMPLETED', 'kept-original', {
        checksum: result.checksum,
        savingsPct: 0,
      });
      await cleanupStaging(job.organizationId, job.id);
      return updated;
    }

    // --- Hasil: kandidat lebih kecil ada; promosikan HANYA bila <= target ---
    if (result.outputBytes > targetBytes) {
      const updated = await failJob(
        client,
        job,
        startedAt,
        `Hasil kompresi (${formatBytes(result.outputBytes)}) masih di atas batas ${formatBytes(targetBytes)} untuk ${def.label} — file asli tetap dipakai.`,
        {
          finalSize: result.outputBytes,
          savingsPct: result.savingsPct,
          method: result.method,
          engine: result.engine,
          profile: result.profile,
          engineVersion: result.engineVersion,
          checksum: result.checksum,
        },
      );
      await cleanupStaging(job.organizationId, job.id);
      return updated;
    }
    // Promosi atomik: rename hasil terverifikasi menimpa file final.
    const finalPath = join(PERUSAHAAN_UPLOAD_DIR, job.organizationId, doc.storedName);
    await rename(result.outputPath, finalPath);
    const updated = await client.documentProcessingJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        method: result.method,
        engine: result.engine,
        profile: result.profile,
        finalSize: result.outputBytes,
        savingsPct: result.savingsPct,
        checksum: result.checksum,
        engineVersion: result.engineVersion,
        durationMs: Date.now() - startedAt,
        // Fase 9 (F2 kosmetik): bersihkan pesan gagal upaya sebelumnya.
        errorMessage: null,
      },
    });
    await client.companyDocument.update({
      where: { id: doc.id },
      data: {
        compressedSize: result.outputBytes,
        compressionMethod: result.method,
        compressionStatus: 'COMPLETED',
        // Fase 5: metadata lengkap ikut diperbarui saat file akhir berubah.
        checksum: result.checksum,
        compressionSavingsPct: result.savingsPct,
        finalMimeType: 'application/pdf',
      },
    });
    await cleanupStaging(job.organizationId, job.id);
    return updated;
  } catch (e: unknown) {
    if (e instanceof JobCancelledError) {
      const current = await client.documentProcessingJob.findUnique({ where: { id: job.id } });
      await cleanupStaging(job.organizationId, job.id);
      return current!;
    }
    const msg = e instanceof Error ? e.message : 'Gagal memproses job kompresi.';
    try {
      const failed = await failJob(client, job, startedAt, msg, { checksum: originalChecksum.value });
      await cleanupStaging(job.organizationId, job.id);
      return failed;
    } catch {
      await cleanupStaging(job.organizationId, job.id);
      throw e;
    }
  }
}

/**
 * Proses antrean satu tenant: semua QUEUED + FAILED yang masih boleh
 * retry (attempts < maks) dan sudah lewat backoff-nya, plus reset job
 * aktif yang sudah basi (>10 menit tanpa perubahan — sisa crash/restart).
 * Dipakai script `scripts/process-document-jobs.ts` (cron/manual).
 * Berjalan sekuensial (Ghostscript ~30 MB/proses — jangan paralel
 * tanpa batas).
 */
export async function processPendingDocumentJobs(
  tenantCode: string,
): Promise<{ processed: number; completed: number; failed: number; skipped: number }> {
  const client = await getTenantClientForCode(tenantCode);
  const now = Date.now();
  const summary = { processed: 0, completed: 0, failed: 0, skipped: 0 };

  // Reset job aktif yang basi -> QUEUED (akan diproses di bawah).
  const stale = await client.documentProcessingJob.findMany({
    where: {
      status: { in: [...PDF_JOB_ACTIVE_STATUSES] },
      updatedAt: { lt: new Date(now - PDF_JOB_STALE_MS) },
    },
    select: { id: true },
  });
  for (const s of stale) {
    await client.documentProcessingJob.update({ where: { id: s.id }, data: { status: 'QUEUED' } }).catch(() => {});
  }

  const queued = await client.documentProcessingJob.findMany({
    where: { status: 'QUEUED' },
    orderBy: { createdAt: 'asc' },
  });
  const failedRetryable = (
    await client.documentProcessingJob.findMany({
      where: { status: 'FAILED', attempts: { lt: PDF_JOB_MAX_ATTEMPTS } },
      orderBy: { updatedAt: 'asc' },
    })
  ).filter((j) => now - j.updatedAt.getTime() >= j.attempts * PDF_JOB_RETRY_BACKOFF_BASE_MS);

  // FAILED yang di-retry: kembalikan ke QUEUED dulu (klaim atomik di
  // processDocumentJob hanya menerima QUEUED).
  for (const j of failedRetryable) {
    await client.documentProcessingJob
      .update({ where: { id: j.id }, data: { status: 'QUEUED' } })
      .catch(() => {});
  }

  const todo = [...queued, ...failedRetryable];
  for (const j of todo) {
    summary.processed++;
    try {
      const done = await processDocumentJob(j.id, tenantCode);
      if (done.status === 'COMPLETED') summary.completed++;
      else if (done.status === 'FAILED') summary.failed++;
      else summary.skipped++;
    } catch (e: unknown) {
      summary.failed++;
      console.error(`[pdf-worker] ${tenantCode} job ${j.id} gagal diproses:`, e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
