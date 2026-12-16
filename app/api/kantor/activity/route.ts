// GET /api/kantor/activity — aktivitas kantor.
// (1) Feed aktivitas terbaru: gabungan AgentActivity + TaskEvent, terurut
//     waktu desc (maks 50) — BENTUK LAMA, dipertahankan apa adanya.
// (2) Fase 2: state aktivitas BERJALAN per agent (`states`) — state
//     persisten dari AgentActivityState (ditulis routine scheduler tiap
//     menit) bila ada; bila belum ada barisnya, diturunkan langsung dari
//     jadwal + sesi (routine-engine, murni) supaya endpoint ini berguna
//     sebelum tick scheduler pertama. `expectedActivity` = aktivitas yang
//     diharapkan jadwal pada saat ini (untuk monitoring: bandingkan
//     dengan `activity` — selisih berarti agent sedang dalam sesi/tugas
//     yang meng-override rutinitas).
// Read-only. Guard: auth + modul 'kantor' (tidak ada permission KANTOR_* di v1).
import { prisma } from '@/lib/db';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getRestingAgents } from '@/lib/kantor/rest';
import { getPrayerState } from '@/lib/kantor/prayer-session';
import { getBriefingState } from '@/lib/kantor/briefing-session';
import { getRoutineSettings, resolveRoutineActivity } from '@/lib/kantor/routine-engine';
import { getCurrentActivityStates } from '@/lib/kantor/activity-state';

export const dynamic = 'force-dynamic';

const tprisma = prisma as unknown as TenantPrismaClient;

interface KantorActivityItem {
  id: string;
  kind: 'activity' | 'event';
  agentId: string | null;
  agentName: string | null;
  taskId: string | null;
  type: string;
  message: string;
  at: string;
}

export async function GET() {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    const now = new Date();
    const [activities, events, agents, activeTasks, prayerState, briefingState, resting, routineSettings, persisted] = await Promise.all([
      prisma.agentActivity.findMany({
        where: { organizationId: ctx.organizationId },
        orderBy: { startedAt: 'desc' },
        take: 30,
        include: { agent: { select: { id: true, name: true } } },
      }),
      prisma.taskEvent.findMany({
        where: { organizationId: ctx.organizationId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          task: { select: { id: true, agentId: true, agent: { select: { name: true } } } },
        },
      }),
      tprisma.agent.findMany({
        where: { organizationId: ctx.organizationId, isEnabled: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, currentStatus: true },
      }),
      prisma.agentTask.findMany({
        where: { organizationId: ctx.organizationId, status: { in: ['QUEUED', 'RUNNING', 'WAITING_APPROVAL'] } },
        select: { agentId: true, status: true },
      }),
      getPrayerState(ctx.organizationId),
      getBriefingState(ctx.organizationId),
      getRestingAgents(tprisma),
      getRoutineSettings(tprisma, ctx.organizationId),
      getCurrentActivityStates(tprisma, ctx.organizationId),
    ]);

    const items: KantorActivityItem[] = [
      ...activities.map((a) => ({
        id: a.id,
        kind: 'activity' as const,
        agentId: a.agentId,
        agentName: a.agent?.name ?? null,
        taskId: null,
        type: a.activityType,
        message: a.description,
        at: a.startedAt.toISOString(),
      })),
      ...events.map((e) => ({
        id: e.id,
        kind: 'event' as const,
        agentId: e.task.agentId,
        agentName: e.task.agent?.name ?? null,
        taskId: e.taskId,
        type: e.eventType,
        message: e.message,
        at: e.createdAt.toISOString(),
      })),
    ];
    items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    // -- Fase 2: state aktivitas berjalan per agent. --
    const taskByAgent = new Map<string, string>();
    for (const t of activeTasks) {
      if (t.agentId && !taskByAgent.has(t.agentId)) taskByAgent.set(t.agentId, t.status);
    }
    const [prayerParts, briefingParts] = await Promise.all([
      prayerState.active && prayerState.sessionId
        ? prisma.prayerSessionParticipant.findMany({
            where: { sessionId: prayerState.sessionId, status: { not: 'SKIPPED' } },
            select: { agentId: true },
          })
        : Promise.resolve([] as { agentId: string }[]),
      briefingState.active && briefingState.sessionId && ['PREPARING', 'AGENTS_MOVING', 'GATHERING', 'IN_PROGRESS', 'CLOSING'].includes(briefingState.phase ?? '')
        ? prisma.briefingParticipant.findMany({
            where: { sessionId: briefingState.sessionId, status: { not: 'SKIPPED' } },
            select: { agentId: true },
          })
        : Promise.resolve([] as { agentId: string }[]),
    ]);
    const prayerIds = new Set(prayerParts.map((p) => p.agentId));
    const briefingIds = new Set(briefingParts.map((p) => p.agentId));

    const states = agents.map((agent) => {
      const inPrayer = prayerIds.has(agent.id);
      const inBriefing = briefingIds.has(agent.id);
      const taskStatus = taskByAgent.get(agent.id) ?? null;
      const resolved = resolveRoutineActivity({
        now,
        agentId: agent.id,
        schedule: routineSettings,
        hasActiveTask: taskStatus !== null,
        inPrayerSession: inPrayer,
        inBriefingSession: inBriefing,
        hasRestSession: resting.has(agent.id),
      });
      const saved = persisted.get(agent.id);

      let activity = saved?.activity ?? null;
      let room = saved?.room ?? null;
      let roomPosition = saved?.roomPosition ?? null;
      let source = saved?.source ?? 'derived';
      let startedAt = saved?.startedAt.toISOString() ?? null;
      let endsAt = saved?.endsAt?.toISOString() ?? null;
      if (!activity) {
        if (inPrayer) {
          activity = 'Praying';
          room = 'Musala';
          roomPosition = 'musala-saf';
        } else if (inBriefing) {
          activity = 'Briefing';
          room = 'Meeting Room';
          roomPosition = 'meeting-area';
        } else if (resolved) {
          activity = resolved.state;
          room = resolved.room;
          roomPosition = resolved.roomPosition;
          endsAt = resolved.endsAt?.toISOString() ?? null;
        } else if (taskStatus) {
          activity = taskStatus === 'WAITING_APPROVAL' ? 'Reviewing' : 'Working';
        } else {
          activity = 'Idle';
        }
      }

      return {
        agentId: agent.id,
        name: agent.name,
        activity,
        room,
        roomPosition,
        startedAt,
        endsAt,
        source,
        expectedActivity: resolved?.state ?? null,
        expectedRoom: resolved?.room ?? null,
        expectedRoomPosition: resolved?.roomPosition ?? null,
        reason: resolved?.reason ?? null,
        inPrayerSession: inPrayer,
        inBriefingSession: inBriefing,
        hasActiveTask: taskStatus !== null,
        taskStatus,
      };
    });

    return apiOk({ activity: items.slice(0, 50), states, fetchedAt: now.toISOString() });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat aktivitas kantor.', 500);
  }
}
