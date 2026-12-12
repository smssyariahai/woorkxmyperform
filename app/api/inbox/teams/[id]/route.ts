import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { removeInboxTeam, saveInboxTeam } from '@/lib/inbox/assignment';

export const dynamic = 'force-dynamic';

/** PATCH/DELETE tim inbox — SETTINGS_MANAGE + modul chat. DELETE hanya melepas tanda tim inbox. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Tim inbox hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => ({}));
    const memberUserIds = Array.isArray(body?.memberUserIds) ? body.memberUserIds.filter((v: any) => typeof v === 'string') : [];
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await saveInboxTeam(client, ctx.organizationId, {
      id: params.id,
      name: String(body?.name ?? ''),
      description: body?.description ?? null,
      memberUserIds,
    });
    if (!result.ok) return apiErr(result.error, result.error.includes('tidak ditemukan') ? 404 : 422);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'UPDATE_INBOX_TEAM', module: 'INBOX', description: `Mengubah tim inbox ${result.team.name}`, ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk(result.team);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah tim inbox.', 500);
  }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Tim inbox hanya untuk kantor tenant.', 400);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const ok = await removeInboxTeam(client, ctx.organizationId, params.id);
    if (!ok) return apiErr('Tim tidak ditemukan.', 404);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'DELETE_INBOX_TEAM', module: 'INBOX', description: 'Menghapus tim inbox (departemen tetap ada)', ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus tim inbox.', 500);
  }
}
