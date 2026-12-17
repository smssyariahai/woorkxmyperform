import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { followUpSchema } from '@/lib/validation';
import { isAssignableMember } from '@/lib/crm/assignment';
import { refreshCustomerNextFollowUp, type FollowUpClient } from '@/lib/crm/followups';
import { syncSourceEvent } from '@/lib/calendar/sync';
import { notify } from '@/lib/notify';

export const dynamic = 'force-dynamic';

/** GET /api/followups — daftar follow up */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status') ?? '';
    const mine = searchParams.get('mine') === '1';

    const where: any = { organizationId: ctx.organizationId };
    if (status) where.status = status;
    if (mine) where.assignedToId = ctx.userId;

    // FollowUp TIDAK punya relasi `assignedTo` di tenant client — ambil
    // dari mirror User lalu gabung (pola baku Lapisan F).
    const rows = await prisma.followUp.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 100,
    });
    const assigneeIds = [...new Set(rows.map((f) => f.assignedToId).filter((id): id is string => !!id))];
    const assignees = assigneeIds.length
      ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } })
      : [];
    const byId = new Map(assignees.map((u) => [u.id, u]));
    const items = rows.map((f) => ({
      ...f,
      assignedTo: f.assignedToId ? byId.get(f.assignedToId) ?? null : null,
    }));
    return apiOk(items);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat follow up.', 500);
  }
}

/** POST /api/followups — jadwalkan follow up */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    const parsed = followUpSchema.safeParse(body);
    if (!parsed.success) return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);

    const customer = await prisma.customer.findFirst({
      where: { id: parsed.data.customerId, organizationId: ctx.organizationId },
    });
    if (!customer) return apiErr('Pelanggan tidak ditemukan.', 404);
    if (
      parsed.data.assignedToId &&
      !(await isAssignableMember(prisma, ctx.organizationId, parsed.data.assignedToId))
    ) {
      return apiErr('Penanggung jawab follow up harus anggota aktif kantor ini.', 422);
    }

    const fu = await prisma.followUp.create({
      data: {
        organizationId: ctx.organizationId,
        customerId: customer.id,
        assignedToId: parsed.data.assignedToId || ctx.userId,
        scheduledAt: new Date(parsed.data.scheduledAt),
        notes: parsed.data.notes || null,
      },
      include: {
        customer: { select: { id: true, name: true } },
      },
    });
    // FollowUp TIDAK punya relasi `assignedTo` di tenant client — ambil
    // dari mirror User (pola baku Lapisan F).
    const assignee = fu.assignedToId
      ? await prisma.user.findUnique({ where: { id: fu.assignedToId }, select: { id: true, name: true } })
      : null;

    // nextFollowUp = PENDING terdekat (bukan sekadar yang baru dibuat).
    await refreshCustomerNextFollowUp(prisma as unknown as FollowUpClient, customer.id);
    // Fase 2 CRM: follow-up tampil di Work Calendar (sync sumber
    // crm_followup; kegagalan sync tidak menggagalkan follow-up —
    // cron calendar-sync menyusul).
    await syncSourceEvent(ctx.organizationId, 'crm_followup', fu.id).catch(() => {});
    await notify({
      organizationId: ctx.organizationId,
      userIds: [fu.assignedToId!],
      type: 'FOLLOWUP',
      title: 'Follow up dijadwalkan',
      body: `${customer.name} — ${fu.scheduledAt.toLocaleString('id-ID')}`,
      data: { type: 'followup', followUpId: fu.id, customerId: customer.id },
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_FOLLOWUP',
      module: 'CRM',
      description: `Menjadwalkan follow up ${customer.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ ...fu, assignedTo: assignee ?? null }, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat follow up.', 500);
  }
}
