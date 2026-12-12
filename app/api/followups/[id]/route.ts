import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { pickUser, resolveUsers } from '@/lib/crm/assignment';
import {
  applyFollowUpAction,
  type FollowUpAction,
  type FollowUpClient,
} from '@/lib/crm/followups';
import { syncSourceEvent } from '@/lib/calendar/sync';

export const dynamic = 'force-dynamic';

const ACTIONS: FollowUpAction[] = ['complete', 'cancel', 'reschedule'];

/**
 * PUT /api/followups/:id — selesai / batal / jadwal-ulang.
 * Body: { action: 'complete'|'cancel'|'reschedule', scheduledAt?, notes? }
 * Customer.nextFollowUp diperbarui/dibersihkan oleh service.
 */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    const action = body.action as FollowUpAction;
    if (!ACTIONS.includes(action)) {
      return apiErr('Aksi harus complete, cancel, atau reschedule.', 422);
    }
    let result;
    try {
      result = await applyFollowUpAction(prisma as unknown as FollowUpClient, {
        organizationId: ctx.organizationId,
        followUpId: params.id,
        action,
        scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
        notes: body.notes !== undefined ? body.notes || null : undefined,
      });
    } catch (e: any) {
      return apiErr(e.message || 'Transisi follow up tidak sah.', 422);
    }
    if (!result) return apiErr('Follow up tidak ditemukan.', 404);
    const { followUp, nextFollowUp } = result;
    const customer = await prisma.customer.findUnique({
      where: { id: followUp.customerId },
      select: { name: true },
    });
    const label =
      action === 'complete' ? 'selesai' : action === 'cancel' ? 'dibatalkan' : 'dijadwal ulang';
    await prisma.activity.create({
      data: {
        organizationId: ctx.organizationId,
        customerId: followUp.customerId,
        actorId: ctx.userId,
        type: 'FOLLOWUP_UPDATED',
        title: `Follow up ${label}`,
        description: `${customer?.name ?? 'Pelanggan'} — ${followUp.scheduledAt.toLocaleString('id-ID')}`,
      },
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_FOLLOWUP',
      module: 'CRM',
      description: `Follow up ${customer?.name ?? followUp.customerId} ${label}`,
      ipAddress: getClientIp(req),
    });
    // Fase 2 CRM: status/jadwal baru tersinkron ke Work Calendar.
    await syncSourceEvent(ctx.organizationId, 'crm_followup', followUp.id).catch(() => {});
    const assignedTo = pickUser(
      await resolveUsers(prisma, [followUp.assignedToId]),
      followUp.assignedToId,
    );
    return apiOk({ ...followUp, assignedTo, nextFollowUp });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah follow up.', 500);
  }
}
