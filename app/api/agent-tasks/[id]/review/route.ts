import { requirePermission, requireModule } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { reviewTaskResult } from '@/lib/agents/scheduler';

export const dynamic = 'force-dynamic';

/**
 * POST /api/agent-tasks/:id/review — Terima / Minta revisi hasil subtask
 * yang sudah DELIVERED (Fase 3).
 * Body: { action: 'accept' | 'request_revision', note?: string }.
 * - accept: subtask kembali COMPLETED (acceptedAt di resultPayload) +
 *   induk boleh lanjut (maybeCompleteParent).
 * - request_revision: subtask kembali QUEUED dengan catatan revisi
 *   (note wajib) + di-enqueue supaya scheduler mengerjakannya ulang.
 * Yang menekan: user manusia di Command Center, atas nama atasan
 * (pemberi subtask). Aturan ditegakkan di reviewTaskResult (scheduler.ts):
 * hanya status DELIVERED yang bisa dikonfirmasi.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    await requireModule(ctx, 'kantor');
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');
    if (action !== 'accept' && action !== 'request_revision') {
      return apiErr('action harus "accept" atau "request_revision".', 422);
    }
    const task = await reviewTaskResult(ctx.organizationId, params.id, ctx.userId, {
      accept: action === 'accept',
      note: typeof body.note === 'string' ? body.note : undefined,
      reviewerName: ctx.name,
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'REVIEW_AGENT_TASK',
      module: 'KANTOR',
      description: `${ctx.name} ${action === 'accept' ? 'menerima' : 'meminta revisi'} hasil "${task.title}"`,
      ipAddress: getClientIp(req),
    });
    return apiOk({
      id: task.id,
      title: task.title,
      status: task.status,
      parentTaskId: task.parentTaskId ?? null,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message ?? 'Gagal mengonfirmasi hasil.', 422);
  }
}
