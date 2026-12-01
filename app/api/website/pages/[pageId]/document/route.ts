// Website Builder 2.0 (Fase 1) — dokumen draft halaman.
//
// GET  /api/website/pages/[pageId]/document — baca dokumen draft.
// PUT  /api/website/pages/[pageId]/document — simpan dokumen draft
//        (autosave editor, debounce 1,5 dtk). Validasi bentuk Puck,
//        bump revision, simpan snapshot ke WebsiteRevision.
// Draft TIDAK mengubah situs live — live hanya berubah lewat publish.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient, validatePuckData } from '@/lib/website/server';

export const dynamic = 'force-dynamic';

async function loadPage(ctx: { tenantCode?: string; organizationId: string }, pageId: string) {
  const client = await resolveWebsiteClient(ctx);
  const page = await client.websitePage.findUnique({ where: { id: pageId } });
  if (!page || page.organizationId !== ctx.organizationId) return null;
  return { client, page };
}

export async function GET(req: NextRequest, { params }: { params: { pageId: string } }) {
  try {
    const ctx = await requirePermission('WEBSITE_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const found = await loadPage(ctx, params.pageId);
    if (!found) return apiErr('Halaman tidak ditemukan.', 404);
    const doc = await found.client.websiteDocument.findUnique({ where: { pageId: params.pageId } });
    if (!doc) return apiErr('Dokumen tidak ditemukan.', 404);
    return apiOk({
      id: doc.id,
      pageId: doc.pageId,
      content: doc.content,
      revision: doc.revision,
      schemaVersion: doc.schemaVersion,
      updatedAt: doc.updatedAt,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat dokumen.', 500);
  }
}

export async function PUT(req: NextRequest, { params }: { params: { pageId: string } }) {
  try {
    const ctx = await requirePermission('WEBSITE_MANAGE', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const found = await loadPage(ctx, params.pageId);
    if (!found) return apiErr('Halaman tidak ditemukan.', 404);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiErr('Body JSON tidak valid.', 400);
    }
    const content = (body as { content?: unknown })?.content;
    const err = validatePuckData(content);
    if (err) return apiErr(err, 400);

    const { client } = found;
    const existing = await client.websiteDocument.findUnique({ where: { pageId: params.pageId } });
    if (!existing) return apiErr('Dokumen tidak ditemukan.', 404);

    const nextRevision = existing.revision + 1;
    const updated = await client.websiteDocument.update({
      where: { pageId: params.pageId },
      data: { content: content as Record<string, unknown>, revision: nextRevision },
    });
    // Snapshot riwayat (immutable per revisi).
    await client.websiteRevision.create({
      data: {
        organizationId: ctx.organizationId,
        pageId: params.pageId,
        revisionNumber: nextRevision,
        snapshot: content as Record<string, unknown>,
        createdBy: ctx.userId,
        note: 'Autosave editor',
      },
    });
    return apiOk({
      id: updated.id,
      pageId: updated.pageId,
      revision: updated.revision,
      updatedAt: updated.updatedAt,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan dokumen.', 500);
  }
}
