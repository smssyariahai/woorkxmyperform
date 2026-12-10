import { requirePermission, requireModule } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { delegateToSubordinate } from '@/lib/agents/scheduler';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent-tasks/:id/delegate — delegasi manual dari Command
 * Center (Fase 2): user meminta agent pelaksana tugas ini mendelegasikan
 * (bagian) tugasnya ke salah satu bawahan langsungnya.
 * Body: { agentId | agentName, title, description? }.
 * Aturan ditegakkan di delegateToSubordinate (scheduler.ts): target
 * HARUS bawahan langsung pelaksana tugas, kedalaman maks 3, tugas
 * final tidak bisa didelegasikan lagi.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    await requireModule(ctx, 'kantor');
    const body = await req.json().catch(() => ({}));
    const sub = await delegateToSubordinate(ctx.organizationId, params.id, {
      agentId: typeof body.agentId === 'string' ? body.agentId : undefined,
      agentName: typeof body.agentName === 'string' ? body.agentName : undefined,
      title: String(body.title || ''),
      description: typeof body.description === 'string' ? body.description : undefined,
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELEGATE_AGENT_TASK',
      module: 'KANTOR',
      description: `${ctx.name} mendelegasikan "${sub.title}" dari tugas ${params.id}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(
      {
        subtaskId: sub.id,
        title: sub.title,
        agentId: sub.agentId,
        parentTaskId: sub.parentTaskId,
        status: sub.status,
      },
      201,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message ?? 'Gagal mendelegasikan tugas.', 422);
  }
}
