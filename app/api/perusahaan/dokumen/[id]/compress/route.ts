// POST /api/perusahaan/dokumen/[id]/compress — enqueue (atau ulangi)
// kompresi PDF dokumen perusahaan (Fase 4, Company Management 2.1).
// Hanya PERUSAHAAN_MANAGE. Idempotent: bila sudah ada job aktif untuk
// dokumen ini, kembalikan job itu (tidak dibuat baru). Job FAILED yang
// masih di bawah batas retry (3x) diulang dari job yang sama; job yang
// sudah COMPLETED / FAILED habis / CANCELLED dibuatkan job baru.
// Worker jalan fire-and-forget (pola retryProvisioning); status dipoll
// lewat GET /api/perusahaan/dokumen/[id]/compression.
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { prisma } from '@/lib/db';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  PDF_JOB_MAX_ATTEMPTS,
  enqueueDocumentCompressionJob,
  findActiveJobForDocument,
  findLatestJobForDocument,
  processDocumentJob,
  serializeJob,
} from '@/lib/perusahaan/pdf-worker';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_MANAGE', req);
    if (!ctx.tenantCode) return apiErr('Kompresi hanya tersedia dalam konteks tenant.', 409);
    const doc = await prisma.companyDocument.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!doc) return apiErr('Dokumen tidak ditemukan.', 404);
    if (doc.mimeType !== 'application/pdf') {
      return apiErr('Hanya dokumen PDF yang bisa dikompresi.', 422);
    }
    const client = await getTenantClientForCode(ctx.tenantCode);

    const active = await findActiveJobForDocument(client, doc.id);
    if (active) {
      return apiOk({ job: serializeJob(active), created: false, message: 'Kompresi masih berjalan.' });
    }
    const latest = await findLatestJobForDocument(client, doc.id);
    if (latest && latest.status === 'FAILED' && latest.attempts < PDF_JOB_MAX_ATTEMPTS) {
      // Retry dari job yang sama (attempts dipertahankan — batas 3x).
      const retried = await client.documentProcessingJob.update({
        where: { id: latest.id },
        data: { status: 'QUEUED', errorMessage: null },
      });
      await client.companyDocument.update({
        where: { id: doc.id },
        data: { compressionStatus: 'QUEUED' },
      });
      void processDocumentJob(retried.id, ctx.tenantCode).catch(() => {});
      return apiOk({ job: serializeJob(retried), created: false, message: 'Kompresi diulang.' }, 202);
    }
    const { job, created } = await enqueueDocumentCompressionJob(ctx.tenantCode, {
      organizationId: ctx.organizationId,
      documentId: doc.id,
      fileName: doc.originalName,
      originalSize: doc.compressedSize,
    });
    void processDocumentJob(job.id, ctx.tenantCode).catch(() => {});
    return apiOk(
      { job: serializeJob(job), created, message: created ? 'Kompresi dimasukkan ke antrean.' : 'Kompresi masih berjalan.' },
      created ? 202 : 200,
    );
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memulai kompresi dokumen.', 500);
  }
}
