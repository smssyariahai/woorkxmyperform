import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { deleteAutomationRule, updateAutomationRule } from '@/lib/inbox/automation';

export const dynamic = 'force-dynamic';

/** PATCH (edit/toggle) + DELETE aturan otomasi — SETTINGS_MANAGE. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Aturan otomasi hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await updateAutomationRule(client, ctx.organizationId, params.id, body);
    if (!result.ok) return apiErr(result.error, result.notFound ? 404 : 422);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'UPDATE_AUTOMATION_RULE', module: 'INBOX', description: `Mengubah aturan otomasi ${result.rule.name}`, ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk(result.rule);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah aturan otomasi.', 500);
  }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Aturan otomasi hanya untuk kantor tenant.', 400);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const ok = await deleteAutomationRule(client, ctx.organizationId, params.id);
    if (!ok) return apiErr('Aturan tidak ditemukan.', 404);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'DELETE_AUTOMATION_RULE', module: 'INBOX', description: 'Menghapus aturan otomasi', ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus aturan otomasi.', 500);
  }
}
