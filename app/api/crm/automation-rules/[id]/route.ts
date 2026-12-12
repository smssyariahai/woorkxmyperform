import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { deleteCrmAutomationRule, updateCrmAutomationRule } from '@/lib/crm/automation';

export const dynamic = 'force-dynamic';

/** PUT/DELETE /api/crm/automation-rules/:id — SETTINGS_MANAGE + modul chat. */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Otomasi CRM hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await updateCrmAutomationRule(client, {
      organizationId: ctx.organizationId,
      id: params.id,
      input: body,
    });
    if (!result.ok) {
      return result.error === 'NOT_FOUND'
        ? apiErr('Aturan tidak ditemukan.', 404)
        : apiErr('Aturan otomasi CRM tidak valid.', 422);
    }
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_CRM_AUTOMATION_RULE',
      module: 'CRM',
      description: `Mengubah aturan otomasi CRM ${result.rule.name}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    return apiOk(result.rule);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah aturan otomasi CRM.', 500);
  }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Otomasi CRM hanya untuk kantor tenant.', 400);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await deleteCrmAutomationRule(client, {
      organizationId: ctx.organizationId,
      id: params.id,
    });
    if (!result.ok) return apiErr('Aturan tidak ditemukan.', 404);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELETE_CRM_AUTOMATION_RULE',
      module: 'CRM',
      description: 'Menghapus aturan otomasi CRM',
      ipAddress: getClientIp(req),
    }).catch(() => {});
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus aturan otomasi CRM.', 500);
  }
}
