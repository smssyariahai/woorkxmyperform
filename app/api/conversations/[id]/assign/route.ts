import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { assignConversation, type AssignTarget } from '@/lib/inbox/conversations';

export const dynamic = 'force-dynamic';

/**
 * POST /api/conversations/:id/assign — assign percakapan.
 * Body (Fase 1 Inbox):
 * - { assigneeId: "<userId>" }  tugaskan ke agen tertentu (wajib anggota aktif)
 * - { assigneeId: null } / { to: "woo" }  lepas, kembali ke Woo
 * - { to: "team" }  ambil alih ke diri sendiri (perilaku lama)
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json().catch(() => ({}));

    let target: AssignTarget;
    if (typeof body?.teamId === 'string' && body.teamId) {
      target = { kind: 'team', teamId: body.teamId };
    } else if (body?.assigneeId !== undefined) {
      if (body.assigneeId === null || body.assigneeId === '') {
        target = { kind: 'woo' };
      } else if (typeof body.assigneeId === 'string') {
        target = { kind: 'agent', userId: body.assigneeId };
      } else {
        return apiErr('Data agen tidak valid.', 422);
      }
    } else if (body?.to === 'woo') {
      target = { kind: 'woo' };
    } else {
      target = { kind: 'agent', userId: ctx.userId };
    }

    const result = await assignConversation(prisma as any, {
      organizationId: ctx.organizationId,
      conversationId: params.id,
      target,
      actorId: ctx.userId,
      actorName: ctx.name,
      tenantFields: !!ctx.tenantCode,
    });
    if (!result.ok) {
      return result.error === 'NOT_FOUND'
        ? apiErr('Percakapan tidak ditemukan.', 404)
        : result.error === 'NOT_TEAM'
          ? apiErr('Tim tujuan tidak ditemukan.', 422)
          : apiErr('Agen tujuan bukan anggota aktif kantor ini.', 422);
    }
    const { conversation: updated, assignee, systemBody } = result;

    const sysMsg = await prisma.conversationMessage.create({
      data: {
        conversationId: params.id,
        senderType: 'SYSTEM',
        body: systemBody,
      },
    });

    // siarkan real-time
    try {
      const { publishMessage, publishConversation } = await import('@/lib/realtime');
      publishMessage(ctx.organizationId, {
        id: sysMsg.id,
        conversationId: params.id,
        senderType: 'SYSTEM',
        sender: null,
        body: sysMsg.body,
        createdAt: sysMsg.createdAt instanceof Date ? sysMsg.createdAt.toISOString() : String(sysMsg.createdAt),
      });
      publishConversation(ctx.organizationId, params.id);
    } catch {}

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'ASSIGN_CONVERSATION',
      module: 'INBOX',
      description:
        target.kind === 'woo'
          ? `Percakapan ${updated.customer.name} dikembalikan ke Woo`
          : target.kind === 'team'
            ? `${ctx.name} menugaskan percakapan ${updated.customer.name} ke tim`
            : target.userId === ctx.userId
            ? `${ctx.name} mengambil alih percakapan ${updated.customer.name}`
            : `${ctx.name} menugaskan percakapan ${updated.customer.name} ke ${assignee?.name ?? 'agen lain'}`,
      ipAddress: getClientIp(req),
    });

    const { customer: _customer, ...rest } = updated;
    return apiOk({ ...rest, assignee });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah assignment.', 500);
  }
}
