import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  defaultAssignmentSettings,
  validateAssignmentSettings,
  validateAvailabilityList,
} from '@/lib/inbox/assignment-meta';
import { ensureInboxSettingsRow, listEligibleAgents, listInboxTeams } from '@/lib/inbox/assignment';
import { listAssignableMembers } from '@/lib/crm/assignment';

export const dynamic = 'force-dynamic';

/**
 * GET/PUT /api/inbox/assignment-settings — auto-assign round-robin,
 * ketersediaan agen, toggle AI Facebook/Instagram (Fase 3 Inbox).
 * Izin SETTINGS_MANAGE + gating modul chat. Tenant saja.
 */
export async function GET() {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) {
      return apiOk({ settings: defaultAssignmentSettings(), teams: [], agents: [] });
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const row = await client.inboxSettings.findUnique({ where: { organizationId: ctx.organizationId } });
    const { assignmentSettingsFromRow } = await import('@/lib/inbox/assignment-meta');
    const [teams, members, availability] = await Promise.all([
      listInboxTeams(client, ctx.organizationId),
      listAssignableMembers(client, ctx.organizationId),
      client.inboxAgentAvailability.findMany({ where: { organizationId: ctx.organizationId } }),
    ]);
    const availById = new Map<string, any>(availability.map((a: any) => [a.userId, a]));
    return apiOk({
      settings: assignmentSettingsFromRow(row),
      teams,
      agents: members.map((m) => ({
        ...m,
        accepting: availById.get(m.id)?.accepting ?? true,
        maxActive: availById.get(m.id)?.maxActive ?? null,
      })),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengaturan assignment.', 500);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiErr('Assignment otomatis hanya untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const settings = validateAssignmentSettings(body?.settings ?? body);
    if (!settings) return apiErr('Pengaturan assignment tidak valid.', 422);
    const availability = body?.availability === undefined ? null : validateAvailabilityList(body.availability);
    if (body?.availability !== undefined && !availability) {
      return apiErr('Ketersediaan agen tidak valid (kapasitas 1-500 atau kosong).', 422);
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    if (settings.autoAssignTeamId) {
      const team = await client.department.findFirst({
        where: { id: settings.autoAssignTeamId, organizationId: ctx.organizationId, isInboxTeam: true },
        select: { id: true },
      });
      if (!team) return apiErr('Tim pool tidak ditemukan.', 422);
    }
    if (settings.autoAssignPoolUserIds.length) {
      const members = await client.membership.findMany({
        where: { organizationId: ctx.organizationId, status: 'ACTIVE', userId: { in: settings.autoAssignPoolUserIds } },
        select: { userId: true },
      });
      if (members.length !== settings.autoAssignPoolUserIds.length) {
        return apiErr('Ada agen pool yang bukan anggota aktif kantor ini.', 422);
      }
    }
    await ensureInboxSettingsRow(client, ctx.organizationId);
    await client.inboxSettings.update({
      where: { organizationId: ctx.organizationId },
      data: {
        autoAssignEnabled: settings.autoAssignEnabled,
        autoAssignTeamId: settings.autoAssignTeamId,
        autoAssignPoolUserIds: settings.autoAssignPoolUserIds as any,
        autoAssignFallback: settings.autoAssignFallback,
        aiFacebookEnabled: settings.aiFacebookEnabled,
        aiInstagramEnabled: settings.aiInstagramEnabled,
      },
    });
    if (availability) {
      for (const a of availability) {
        await client.inboxAgentAvailability.upsert({
          where: { organizationId_userId: { organizationId: ctx.organizationId, userId: a.userId } },
          update: { accepting: a.accepting, maxActive: a.maxActive },
          create: { organizationId: ctx.organizationId, ...a },
        });
      }
    }
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_ASSIGNMENT_SETTINGS',
      module: 'INBOX',
      description: `Assignment otomatis ${settings.autoAssignEnabled ? 'aktif' : 'nonaktif'}; AI FB ${settings.aiFacebookEnabled ? 'ON' : 'OFF'}, AI IG ${settings.aiInstagramEnabled ? 'ON' : 'OFF'}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    return apiOk({ settings, eligibleCount: (await listEligibleAgents(client, ctx.organizationId, { teamId: settings.autoAssignTeamId, poolUserIds: settings.autoAssignPoolUserIds })).length });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan pengaturan assignment.', 500);
  }
}
