// Website Builder 2.0 (Fase 1, Langkah 5) — daftar publikasi situs.
//
// GET /api/website/sites/[siteId]/publications — riwayat versi yang
// pernah diterbitkan (terbaru dulu), untuk rollback.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient } from '@/lib/website/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { siteId: string } }) {
  try {
    const ctx = await requirePermission('WEBSITE_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const client = await resolveWebsiteClient(ctx);
    const site = await client.websiteSite.findUnique({ where: { id: params.siteId } });
    if (!site || site.organizationId !== ctx.organizationId) {
      return apiErr('Situs tidak ditemukan.', 404);
    }
    const rows = await client.websitePublication.findMany({
      where: { siteId: params.siteId },
      orderBy: { versionNumber: 'desc' },
      take: 50,
    });
    return apiOk({
      items: rows.map((p: { id: string; versionNumber: number; status: string; publishedBy: string | null; publishedAt: Date }) => ({
        id: p.id,
        versionNumber: p.versionNumber,
        status: p.status,
        publishedBy: p.publishedBy,
        publishedAt: p.publishedAt,
        isActive: site.activePublicationId === p.id,
      })),
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat riwayat publikasi.', 500);
  }
}
