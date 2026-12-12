import { hasPermission, requireAuth } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { deleteSavedView, getSavedView, updateSavedView } from '@/lib/inbox/saved-views';

export const dynamic = 'force-dynamic';

/**
 * PATCH/DELETE /api/saved-views/:id — ubah nama/definisi / hapus
 * tampilan tersimpan MILIK SENDIRI. View user/kantor lain = 404
 * (isolasi organizationId + ownerId di lib/inbox/saved-views).
 * Izin mengikuti module view-nya (INBOX_VIEW / CRM_VIEW, modul
 * paket "chat"): tanpa izin module itu view dianggap tidak ada.
 */
async function resolveOwnedView(id: string) {
  const ctx = await requireAuth();
  if (!ctx.tenantCode) return null;
  const client: any = await getTenantClientForCode(ctx.tenantCode);
  const view = await getSavedView(client, ctx.organizationId, ctx.userId, id);
  if (!view) return null;
  const permission = view.module === 'CRM' ? 'CRM_VIEW' : 'INBOX_VIEW';
  if (!(await hasPermission(ctx, permission))) return null;
  return { ctx, client, view };
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const resolved = await resolveOwnedView(params.id);
    if (!resolved) return apiErr('Tampilan tidak ditemukan.', 404);
    const { ctx, client } = resolved;
    const body = await req.json().catch(() => ({}));
    const result = await updateSavedView(client, {
      organizationId: ctx.organizationId,
      ownerId: ctx.userId,
      id: params.id,
      name: body.name,
      definition: body.definition,
    });
    if (!result.ok) {
      if (result.error === 'NOT_FOUND') return apiErr('Tampilan tidak ditemukan.', 404);
      if (result.error === 'DUPLICATE_NAME') {
        return apiErr('Nama tampilan sudah dipakai. Gunakan nama lain.', 409);
      }
      return apiErr('Nama atau definisi tampilan tidak valid.', 422);
    }
    return apiOk(result.view);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah tampilan.', 500);
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const resolved = await resolveOwnedView(params.id);
    if (!resolved) return apiErr('Tampilan tidak ditemukan.', 404);
    const { ctx, client } = resolved;
    const result = await deleteSavedView(client, {
      organizationId: ctx.organizationId,
      ownerId: ctx.userId,
      id: params.id,
    });
    if (!result.ok) return apiErr('Tampilan tidak ditemukan.', 404);
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus tampilan.', 500);
  }
}
