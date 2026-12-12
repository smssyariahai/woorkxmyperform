import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { isAssignableMember, pickUser, resolveUsers } from '@/lib/crm/assignment';
import { updateDeal, type DealClient } from '@/lib/crm/deals';

export const dynamic = 'force-dynamic';

/** PUT /api/deals/:id — ubah deal (parsial sejati). */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    if (body.ownerId && !(await isAssignableMember(prisma, ctx.organizationId, body.ownerId))) {
      return apiErr('Pemilik deal harus anggota aktif kantor ini.', 422);
    }
    const before = await prisma.deal.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { stage: true },
    });
    let deal;
    try {
      deal = await updateDeal(prisma as unknown as DealClient, ctx.organizationId, params.id, body);
    } catch (e: any) {
      return apiErr(e.message || 'Data deal tidak valid.', 422);
    }
    if (!deal) return apiErr('Deal tidak ditemukan.', 404);
    const stage = await prisma.dealStage.findUnique({ where: { id: deal.stageId } });
    // Fase 4: riwayat stage/status deal untuk laporan konversi.
    if (ctx.tenantCode && before) {
      const { recordStageEvent } = await import('@/lib/crm/stage-events');
      if (stage && before.stage?.name !== stage.name) {
        await recordStageEvent(prisma as any, {
          organizationId: ctx.organizationId,
          customerId: deal.customerId,
          entityType: 'DEAL',
          entityId: deal.id,
          fromStage: before.stage?.name ?? null,
          toStage: stage.name,
          actorId: ctx.userId,
        });
      }
      if (before.status !== deal.status) {
        await recordStageEvent(prisma as any, {
          organizationId: ctx.organizationId,
          customerId: deal.customerId,
          entityType: 'DEAL',
          entityId: deal.id,
          fromStage: `status:${before.status}`,
          toStage: `status:${deal.status}`,
          actorId: ctx.userId,
        });
      }
    }
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_DEAL',
      module: 'CRM',
      description: `Mengubah deal ${deal.title} (${stage?.name ?? '-'}, ${deal.status})`,
      ipAddress: getClientIp(req),
    });
    const owner = pickUser(await resolveUsers(prisma, [deal.ownerId]), deal.ownerId);
    if (ctx.tenantCode) {
      const { emitCrmWebhookForTenant } = await import('@/lib/crm/webhooks');
      const { shapeDeal } = await import('@/lib/crm/public-crm');
      const stageOrStatusChanged =
        !!before && (before.stage?.name !== stage?.name || before.status !== deal.status);
      await emitCrmWebhookForTenant(
        ctx.tenantCode,
        ctx.organizationId,
        stageOrStatusChanged ? 'deal.stage_changed' : 'deal.updated',
        stageOrStatusChanged
          ? {
              deal: shapeDeal({ ...deal, stage }),
              fromStage: before?.stage?.name ?? null,
              toStage: stage?.name ?? null,
              fromStatus: before?.status ?? null,
              toStatus: deal.status,
            }
          : { deal: shapeDeal({ ...deal, stage }) },
      );
    }
    return apiOk({ ...deal, stage, owner });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah deal.', 500);
  }
}

/** DELETE /api/deals/:id */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const deal = await prisma.deal.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!deal) return apiErr('Deal tidak ditemukan.', 404);
    await prisma.deal.delete({ where: { id: deal.id } });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELETE_DEAL',
      module: 'CRM',
      description: `Menghapus deal ${deal.title}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus deal.', 500);
  }
}
