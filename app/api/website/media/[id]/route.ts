// Website Builder 2.0 (Fase 1, Langkah 6) — hapus media tenant.
//
// DELETE /api/website/media/[id] — hapus baris WebsiteMedia + file
// fisik (best effort). Hanya milik tenant sendiri.
import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient } from '@/lib/website/server';
import { deleteWebsiteMediaFile } from '@/lib/website/media';

export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('WEBSITE_MANAGE', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const client = await resolveWebsiteClient(ctx);
    const row = await client.websiteMedia.findUnique({ where: { id: params.id } });
    if (!row || row.organizationId !== ctx.organizationId) {
      return apiErr('Media tidak ditemukan.', 404);
    }
    await client.websiteMedia.delete({ where: { id: params.id } });
    await deleteWebsiteMediaFile(row.filePath as string);
    return apiOk({ id: params.id });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus media.', 500);
  }
}
