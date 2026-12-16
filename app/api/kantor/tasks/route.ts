// GET /api/kantor/tasks — daftar AgentTask kantor terbaru + pemetaan status
// Kanban ala Ruang (yugienugraha/ruang v0.2.0, MIT © 2026 yugienugraha).
// Read-only. Guard: auth + modul 'kantor' (tidak ada permission KANTOR_* di v1).
//
// Fase 6 — tiap tugas juga membawa rantai + jejak pengantaran
// (lib/kantor/task-chain.ts): parentTaskId/parentTitle/parentAgentName,
// subtasks[] (rekursif, lengkap), assignedBy + deliveredAt/deliveredTo,
// acceptedAt (resultPayload), revisionNotes (inputPayload), events
// pengantaran, dan divisi pelaksana/pemberi (untuk filter divisi di
// TaskChainPanel). Divisi dibaca lewat SATU query agent (tenant client,
// pola yang sama dengan /api/kantor/agents) supaya route ini — yang
// memakai prisma legacy-typed — tidak perlu mengubah query tugasnya.
import { prisma } from '@/lib/db';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { KANTOR_KANBAN_MAP, type KantorTaskStatus } from '@/lib/kantor/types';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { TRACE_EVENT_TYPES, toChainTaskNode, type ChainAgentLookup } from '@/lib/kantor/task-chain';

export const dynamic = 'force-dynamic';

/** Client tenant (tipe dari skema tenant) — dipakai untuk divisi agent
 *  (Agent.departmentId hanya ada di skema tenant). */
const tprisma = prisma as unknown as TenantPrismaClient;

export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    // Wave 16 — riwayat chat per-user: `mine=1` hanya mengembalikan tugas
    // yang dibuat user yang sedang login (createdById dari sesi). Tanpa
    // `mine`, perilaku lama dipertahankan (daftar org, mis. kanban KantorClient).
    const { searchParams } = new URL(req.url);
    const where: any = { organizationId: ctx.organizationId };
    if (searchParams.get('mine') === '1') where.createdById = ctx.userId;
    const tasks = await prisma.agentTask.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        agent: { select: { id: true, name: true } },
        // Fase 2 — rantai parent→subtask untuk tampilan kanban/tree.
        // Fase 6 — subtask membawa field jejak pengantaran yang sama
        // dengan tugasnya (deliveredAt, acceptedAt, revisionNotes, events)
        // supaya tree bisa dirender dari satu respons.
        subtasks: {
          select: {
            id: true, title: true, status: true, description: true,
            agentId: true,
            agent: { select: { id: true, name: true } },
            createdById: true, priority: true, progress: true,
            createdAt: true, startedAt: true, completedAt: true,
            parentTaskId: true,
            assignedByAgentId: true,
            deliveredAt: true, deliveredToAgentId: true,
            inputPayload: true, resultPayload: true,
            events: {
              where: { eventType: { in: [...TRACE_EVENT_TYPES] } },
              select: { eventType: true, message: true, createdAt: true },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        parent: { select: { id: true, title: true, agent: { select: { id: true, name: true } } } },
        // Fase 6 — jejak pengantaran (TaskEvent delivered/accepted/
        // revision_requested/delivery_started/delivery_deferred).
        events: {
          where: { eventType: { in: [...TRACE_EVENT_TYPES] } },
          select: { eventType: true, message: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    // Divisi + nama semua agent yang terlibat (pelaksana, pemberi
    // subtask, penerima penyerahan) — satu query, dipakai mapper untuk
    // agentDepartmentId/Name dan assignedBy/deliveredTo.
    const involvedIds = new Set<string>();
    const collectIds = (t: {
      agentId?: string | null;
      assignedByAgentId?: string | null;
      deliveredToAgentId?: string | null;
      subtasks?: { agentId?: string | null; assignedByAgentId?: string | null; deliveredToAgentId?: string | null }[];
    }) => {
      if (t.agentId) involvedIds.add(t.agentId);
      if (t.assignedByAgentId) involvedIds.add(t.assignedByAgentId);
      if (t.deliveredToAgentId) involvedIds.add(t.deliveredToAgentId);
      for (const s of t.subtasks ?? []) {
        if (s.agentId) involvedIds.add(s.agentId);
        if (s.assignedByAgentId) involvedIds.add(s.assignedByAgentId);
        if (s.deliveredToAgentId) involvedIds.add(s.deliveredToAgentId);
      }
    };
    tasks.forEach(collectIds);
    const lookup: ChainAgentLookup = {
      deptByAgentId: new Map(),
      nameByAgentId: new Map(),
    };
    if (involvedIds.size > 0) {
      const agents = await tprisma.agent.findMany({
        where: { id: { in: [...involvedIds] } },
        select: {
          id: true,
          name: true,
          departmentId: true,
          department: { select: { id: true, name: true } },
        },
      });
      for (const a of agents) {
        lookup.nameByAgentId.set(a.id, a.name);
        lookup.deptByAgentId.set(a.id, {
          departmentId: a.departmentId ?? null,
          departmentName: a.department?.name ?? null,
        });
      }
    }
    return apiOk({
      tasks: tasks.map((t) =>
        toChainTaskNode(
          t as unknown as Parameters<typeof toChainTaskNode>[0],
          lookup,
          KANTOR_KANBAN_MAP[t.status as KantorTaskStatus] ?? 'todo',
        ),
      ),
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar tugas.', 500);
  }
}
