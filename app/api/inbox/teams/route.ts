import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { listInboxTeams, saveInboxTeam } from '@/lib/inbox/assignment';

export const dynamic = 'force-dynamic';

/** Tim inbox (Department.isInboxTeam). GET: INBOX_VIEW; POST: SETTINGS_MANAGE. */
export async function GET() {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    if (!ctx.tenantCode) return apiOk([]);
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    return apiOk(await listInboxTeams(client, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat tim inbox.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Tim inbox hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => ({}));
    const memberUserIds = Array.isArray(body?.memberUserIds) ? body.memberUserIds.filter((v: any) => typeof v === 'string') : [];
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const result = await saveInboxTeam(client, ctx.organizationId, {
      name: String(body?.name ?? ''),
      description: body?.description ?? null,
      memberUserIds,
    });
    if (!result.ok) return apiErr(result.error, 422);
    await audit({ organizationId: ctx.organizationId, userId: ctx.userId, action: 'CREATE_INBOX_TEAM', module: 'INBOX', description: `Membuat tim inbox ${result.team.name}`, ipAddress: getClientIp(req) }).catch(() => {});
    return apiOk(result.team);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat tim inbox.', 500);
  }
}
