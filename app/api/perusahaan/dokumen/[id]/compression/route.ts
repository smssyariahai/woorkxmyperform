// GET /api/perusahaan/dokumen/[id]/compression — status kompresi PDF
// terbaru untuk satu dokumen (Fase 4, Company Management 2.1).
// Hanya PERUSAHAAN_VIEW. Dipoll UI (DocumentUploadCard) selama job
// masih aktif; job null = dokumen belum pernah masuk antrean kompresi.
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { prisma } from '@/lib/db';
import { getLatestCompressionJob, serializeJob } from '@/lib/perusahaan/pdf-worker';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Status kompresi hanya tersedia dalam konteks tenant.', 409);
    const doc = await prisma.companyDocument.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true, compressionStatus: true, compressionMethod: true },
    });
    if (!doc) return apiErr('Dokumen tidak ditemukan.', 404);
    const job = await getLatestCompressionJob(ctx.tenantCode, doc.id);
    return apiOk({
      documentId: doc.id,
      compressionStatus: doc.compressionStatus ?? null,
      compressionMethod: doc.compressionMethod ?? null,
      job: job ? serializeJob(job) : null,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat status kompresi.', 500);
  }
}
