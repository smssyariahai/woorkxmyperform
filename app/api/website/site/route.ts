// Website Builder 2.0 (Fase 1) — situs website tenant.
//
// GET /api/website/site — kembalikan situs + halaman beranda + dokumen
// draft tenant ini. Bila belum ada, buat otomatis dari konten /o/ lama
// (dokumen default) — idempotent.
//
// CATATAN: Website Builder adalah fitur tenant — model Website hanya
// ada di skema tenant, bukan legacy. Bila sesi tidak membawa tenantCode
// (mis. admin pusat tanpa kantor), kembalikan 403 yang jelas, bukan
// crash legacy. Sesi pintu admin yang MEMBAWA tenantCode (super admin
// dengan kantor) tetap bisa memakai API ini — mereka bypass cek
// permission seperti biasa.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  resolveWebsiteClient,
  getOfficeForWebsite,
  getActivePublicationDocument,
} from '@/lib/website/server';
import { ensureDefaultWebsiteSite } from '@/lib/website/default-site';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('WEBSITE_VIEW', req);
    if (!ctx.tenantCode) {
      return apiErr(
        'Website Builder hanya tersedia untuk pengguna kantor. Silakan masuk lewat pintu kantor (/login).',
        403,
      );
    }
    const client = await resolveWebsiteClient(ctx);
    const office = await getOfficeForWebsite(client, ctx.organizationId);
    if (!office) return apiErr('Kantor tidak ditemukan.', 404);

    const ensured = await ensureDefaultWebsiteSite(client, office.org, office.stats);
    const site = await client.websiteSite.findUnique({ where: { id: ensured.siteId } });
    const doc = await client.websiteDocument.findUnique({ where: { pageId: ensured.pageId } });
    const page = await client.websitePage.findUnique({ where: { id: ensured.pageId } });
    const activePub = await getActivePublicationDocument(client, ensured.siteId);

    return apiOk({
      site: {
        id: site!.id,
        name: site!.name,
        websiteTitle: site!.websiteTitle,
        customDomain: site!.customDomain,
        isPublished: site!.isPublished,
        activePublicationId: site!.activePublicationId,
        createdAt: site!.createdAt,
        updatedAt: site!.updatedAt,
      },
      homePage: page
        ? { id: page.id, slug: page.slug, title: page.title, status: page.status }
        : null,
      document: doc
        ? { id: doc.id, pageId: doc.pageId, content: doc.content, revision: doc.revision, schemaVersion: doc.schemaVersion }
        : null,
      activePublication: activePub
        ? { id: activePub.publicationId, versionNumber: activePub.versionNumber }
        : null,
      created: ensured.created,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat situs website.', 500);
  }
}
