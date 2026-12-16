// GET/PUT /api/kantor/workstations — assignment workstation agent (Fase 1
// rutinitas harian). TIDAK ada UI (panel admin = Fase 5).
//
// GET: daftar assignment org ini (agent + department + workstationId +
//   floor/room).
// PUT { agentId, workstationId }: pindahkan agent ke workstation lain.
//   400 bila workstationId tidak dikenal (bukan deskId layout org ini);
//   404 bila agent tidak ada; 409 bila workstation sudah ditempati agent lain.
// Guard: auth + modul 'kantor'.
import { prisma } from '@/lib/db';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { requireAuth, requireModularAccess, getFreshMemberRoleName } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { createLayout, type LayoutAgent } from '@/components/kantor/scene/office3d-layout';

export const dynamic = 'force-dynamic';

const tprisma = prisma as unknown as TenantPrismaClient;

/** Lantai + nama ruangan dari deskId layout. */
function deskLocation(deskId: string): { floor: number; room: string } {
  if (deskId.startsWith('tech:')) {
    const name = deskId.split(':')[1] ?? '';
    return { floor: 2, room: name || 'Tech Cluster' };
  }
  if (deskId.startsWith('exec:')) {
    const key = deskId.split(':')[1] ?? '';
    const room =
      key === 'ceo'
        ? 'CEO Office'
        : key === 'strategy'
          ? 'Strategy & PM'
          : key === 'legal'
            ? 'Legal'
            : 'AI Command Center';
    return { floor: 3, room };
  }
  return { floor: 1, room: 'Workspace' };
}

/** Semua deskId yang dikenal layout untuk org ini: semua meja L1 +
 *  semua meja klaster Tech + semua meja eksekutif (bukan hanya yang
 *  sedang ditempati — meja kosong tetap valid sebagai tujuan pindah). */
async function knownWorkstationIds(organizationId: string): Promise<Set<string>> {
  const agents = await tprisma.agent.findMany({
    where: { organizationId, isEnabled: true },
    orderBy: { name: 'asc' },
    include: { department: { select: { name: true, floor: true, zone: true } } },
  });
  const stations: LayoutAgent[] = agents.map((a, i) => ({
    seat: i + 1,
    department: a.department ? { name: a.department.name, floor: a.department.floor, zone: a.department.zone } : null,
  }));
  const layout = createLayout(stations);
  const ids = new Set<string>();
  for (let i = 0; i < layout.deskCount; i++) ids.add(`l1:${i}`);
  for (const cluster of layout.techClusters) {
    for (const d of cluster.desks) ids.add(d.id);
  }
  for (const d of layout.execDesks) ids.add(d.id);
  return ids;
}

export async function GET() {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    const assignments = await tprisma.agentWorkstationAssignment.findMany({
      where: { organizationId: ctx.organizationId },
      include: {
        agent: { select: { id: true, name: true, role: true } },
      },
      orderBy: { agent: { name: 'asc' } },
    });
    return apiOk({
      assignments: assignments.map((a) => ({
        id: a.id,
        agentId: a.agentId,
        agentName: a.agent.name,
        agentRole: a.agent.role,
        departmentId: a.departmentId,
        building: a.building,
        floor: a.floor,
        room: a.room,
        workstationId: a.workstationId,
        chairId: a.chairId,
        computerId: a.computerId,
        monitorId: a.monitorId,
        assignedAt: a.assignedAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat assignment workstation.', 500);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'WRITE'); // K-29 level per-pengguna
    // K-46: memindahkan workstation agent = tindakan pengelola.
    const freshRole = await getFreshMemberRoleName(ctx);
    if (!ctx.isSuperAdmin && freshRole !== 'OWNER' && freshRole !== 'ADMIN') {
      return apiErr('Hanya OWNER/ADMIN yang dapat mengubah assignment workstation.', 403);
    }
    const body = (await req.json().catch(() => null)) as { agentId?: unknown; workstationId?: unknown } | null;
    const agentId = typeof body?.agentId === 'string' ? body.agentId : '';
    const workstationId = typeof body?.workstationId === 'string' ? body.workstationId : '';
    if (!agentId || !workstationId) {
      return apiErr('agentId dan workstationId wajib diisi.', 400);
    }
    const agent = await tprisma.agent.findFirst({
      where: { id: agentId, organizationId: ctx.organizationId },
      select: { id: true, name: true, organizationId: true, departmentId: true },
    });
    if (!agent) {
      return apiErr('Agent tidak ditemukan.', 404);
    }
    const known = await knownWorkstationIds(ctx.organizationId);
    if (!known.has(workstationId)) {
      return apiErr(`workstationId '${workstationId}' tidak dikenal di layout kantor ini.`, 400);
    }
    const occupied = await tprisma.agentWorkstationAssignment.findFirst({
      where: { organizationId: ctx.organizationId, workstationId },
      select: { agentId: true, agent: { select: { name: true } } },
    });
    if (occupied && occupied.agentId !== agentId) {
      return apiErr(`Workstation '${workstationId}' sudah ditempati ${occupied.agent.name}.`, 409);
    }
    const { floor, room } = deskLocation(workstationId);
    const assignment = await tprisma.agentWorkstationAssignment.upsert({
      where: { agentId },
      update: { workstationId, floor, room, departmentId: agent.departmentId ?? null, building: 'office' },
      create: {
        organizationId: ctx.organizationId,
        agentId,
        departmentId: agent.departmentId ?? null,
        building: 'office',
        floor,
        room,
        workstationId,
      },
      include: { agent: { select: { id: true, name: true, role: true } } },
    });
    return apiOk({
      assignment: {
        id: assignment.id,
        agentId: assignment.agentId,
        agentName: assignment.agent.name,
        agentRole: assignment.agent.role,
        departmentId: assignment.departmentId,
        building: assignment.building,
        floor: assignment.floor,
        room: assignment.room,
        workstationId: assignment.workstationId,
        assignedAt: assignment.assignedAt.toISOString(),
        updatedAt: assignment.updatedAt.toISOString(),
      },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah assignment workstation.', 500);
  }
}
