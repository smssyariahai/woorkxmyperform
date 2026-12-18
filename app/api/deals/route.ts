import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { isAssignableMember, pickUser, resolveUsers } from '@/lib/crm/assignment';
import { createDeal, type DealClient } from '@/lib/crm/deals';

export const dynamic = 'force-dynamic';

/**
 * GET /api/deals — stage deal + daftar deal kantor (untuk kanban &
 * pemilih stage di form deal). ?customerId= menyaring per pelanggan.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const customerId = new URL(req.url).searchParams.get('customerId') ?? '';
    const [stages, deals] = await Promise.all([
      prisma.dealStage.findMany({
        where: { organizationId: ctx.organizationId },
        orderBy: { order: 'asc' },
      }),
      prisma.deal.findMany({
        where: {
          organizationId: ctx.organizationId,
          ...(customerId ? { customerId } : {}),
        },
        include: {
          stage: true,
          customer: { select: { id: true, name: true, company: true, photoUrl: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      }),
    ]);
    const owners = await resolveUsers(prisma, deals.map((d) => d.ownerId));
    return apiOk({
      stages,
      deals: deals.map((d) => ({ ...d, owner: pickUser(owners, d.ownerId) })),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat deal.', 500);
  }
}

/** POST /api/deals — buat deal untuk pelanggan. */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    if (body.ownerId && !(await isAssignableMember(prisma, ctx.organizationId, body.ownerId))) {
      return apiErr('Pemilik deal harus anggota aktif kantor ini.', 422);
    }
    let created;
    try {
      created = await createDeal(prisma as unknown as DealClient, ctx.organizationId, body, ctx.userId);
    } catch (e: any) {
      return apiErr(e.message || 'Data deal tidak valid.', 422);
    }
    const { deal, customerName } = created;
    const stage = await prisma.dealStage.findUnique({ where: { id: deal.stageId } });
    await prisma.activity.create({
      data: {
        organizationId: ctx.organizationId,
        customerId: deal.customerId,
        actorId: ctx.userId,
        type: 'DEAL_CREATED',
        title: 'Deal dibuat',
        description: `${deal.title} — ${customerName} (${stage?.name ?? '-'})`,
      },
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_DEAL',
      module: 'CRM',
      description: `Membuat deal ${deal.title} untuk ${customerName}`,
      ipAddress: getClientIp(req),
    });
    const owner = pickUser(await resolveUsers(prisma, [deal.ownerId]), deal.ownerId);
    if (ctx.tenantCode) {
      const { emitCrmWebhookForTenant } = await import('@/lib/crm/webhooks');
      const { shapeDeal } = await import('@/lib/crm/public-crm');
      await emitCrmWebhookForTenant(ctx.tenantCode, ctx.organizationId, 'deal.created', {
        deal: shapeDeal({ ...deal, stage, customer: { name: customerName } }),
      });
    }
    return apiOk({ ...deal, stage, owner }, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat deal.', 500);
  }
}
