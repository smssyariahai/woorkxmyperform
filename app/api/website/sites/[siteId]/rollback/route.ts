// Website Builder 2.0 (Fase 1, Langkah 5) — rollback.
//
// POST /api/website/sites/[siteId]/rollback — kembalikan situs live ke
// publikasi lama (body: { publicationId }). Publikasi lama TIDAK
// dihapus; yang aktif saat ini menjadi superseded. Rollback TIDAK
// mengubah draft.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient } from '@/lib/website/server';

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
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiErr('Body JSON tidak valid.', 400);
    }
    const publicationId = (body as { publicationId?: unknown })?.publicationId;
    if (typeof publicationId !== 'string' || !publicationId) {
      return apiErr('publicationId wajib diisi.', 400);
    }
    const pub = await client.websitePublication.findUnique({ where: { id: publicationId } });
    if (!pub || pub.siteId !== params.siteId || pub.organizationId !== ctx.organizationId) {
      return apiErr('Publikasi tidak ditemukan.', 404);
    }
    if (site.activePublicationId === publicationId && pub.status === 'active') {
      return apiErr('Publikasi ini sudah menjadi versi live.', 400);
    }

    await client.$transaction(async (tx: typeof client) => {
      await tx.websitePublication.updateMany({
        where: { siteId: params.siteId, status: 'active' },
        data: { status: 'superseded' },
      });
      await tx.websitePublication.update({
        where: { id: publicationId },
        data: { status: 'active' },
      });
      await tx.websiteSite.update({
        where: { id: params.siteId },
        data: { isPublished: true, activePublicationId: publicationId },
      });
    });
    return apiOk({ id: pub.id, versionNumber: pub.versionNumber, publishedAt: pub.publishedAt });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal rollback.', 500);
  }
}
