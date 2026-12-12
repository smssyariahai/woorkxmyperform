import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { ensureTag, listTags, normalizeTagNames } from '@/lib/crm/tags';
import { requireSharedEdit, requireSharedView } from '@/lib/crm/permissions';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tags?for=crm|inbox — katalog label kantor + jumlah pelanggan.
 * Izin mengikuti permukaan: CRM_VIEW / INBOX_VIEW (modul chat).
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSharedView(req);
    return apiOk(await listTags(prisma, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat label.', 500);
  }
}

/**
 * POST /api/tags?for=crm|inbox — buat label baru (idempotent per nama).
 * Izin mengikuti permukaan: CRM_EDIT / INBOX_REPLY (modul chat).
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireSharedEdit(req);
    const body = await req.json().catch(() => ({}));
    const name = normalizeTagNames([typeof body?.name === 'string' ? body.name : ''])[0];
    if (!name) return apiErr('Nama label tidak boleh kosong.', 422);
    const color =
      typeof body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color)
        ? body.color
        : undefined;
    const tag = await ensureTag(prisma, ctx.organizationId, name, color);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_TAG',
      module: 'CRM',
      description: `Membuat label ${tag.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(tag, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat label.', 500);
  }
}
