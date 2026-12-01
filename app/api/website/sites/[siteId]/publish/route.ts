// Website Builder 2.0 (Fase 1, Langkah 5) — publish.
//
// POST /api/website/sites/[siteId]/publish — buat snapshot immutable
// dari seluruh situs (semua halaman + dokumen draft) menjadi
// WebsitePublication baru, tandai publikasi lama sebagai superseded,
// dan jadikan yang baru sebagai versi live (activePublicationId).
// Bila publish gagal di tengah jalan, transaksi dibatalkan sehingga
// versi live sebelumnya TETAP berjalan.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient } from '@/lib/website/server';
import { buildPublicationSnapshot } from '@/lib/website/default-site';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { siteId: string } }) {
  try {
    const ctx = await requirePermission('WEBSITE_PUBLISH', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const client = await resolveWebsiteClient(ctx);
    const site = await client.websiteSite.findUnique({ where: { id: params.siteId } });
    if (!site || site.organizationId !== ctx.organizationId) {
      return apiErr('Situs tidak ditemukan.', 404);
    }

    const snapshot = await buildPublicationSnapshot(client, params.siteId);
    if (snapshot.pages.length === 0) return apiErr('Situs belum punya halaman.', 400);
    if (snapshot.pages.every((p) => p.document == null)) {
      return apiErr('Belum ada dokumen untuk diterbitkan.', 400);
    }

    const result = await client.$transaction(async (tx: typeof client) => {
      const last = await tx.websitePublication.findFirst({
        where: { siteId: params.siteId },
        orderBy: { versionNumber: 'desc' },
      });
      const versionNumber = (last?.versionNumber ?? 0) + 1;
      const publication = await tx.websitePublication.create({
        data: {
          organizationId: ctx.organizationId,
          siteId: params.siteId,
          versionNumber,
          snapshot: snapshot as unknown as Record<string, unknown>,
          status: 'active',
          publishedBy: ctx.userId,
        },
      });
      await tx.websitePublication.updateMany({
        where: { siteId: params.siteId, id: { not: publication.id }, status: 'active' },
        data: { status: 'superseded' },
      });
      await tx.websiteSite.update({
        where: { id: params.siteId },
        data: { isPublished: true, activePublicationId: publication.id },
      });
      return publication;
    });

    return apiOk({
      id: result.id,
      versionNumber: result.versionNumber,
      publishedAt: result.publishedAt,
      publishedBy: result.publishedBy,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menerbitkan situs.', 500);
  }
}
