// GET /api/kantor/agents — daftar Agent kantor (read-only).
// POST /api/kantor/agents — tambah agent baru (Wave 13).
// Guard GET: auth + modul 'kantor' (tidak ada permission KANTOR_* di v1).
// Guard POST: + hanya OWNER / ADMIN kantor atau Super Admin.
import { prisma } from '@/lib/db';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import {
  canManageAgents,
  isBuiltinAgent,
  validateAgentInput,
  validateDepartmentId,
  validateReportsToId,
} from '@/lib/agents/manage';
import { publishAgentEvent } from '@/lib/agents/events';

export const dynamic = 'force-dynamic';

/** Client tenant (tipe dari skema tenant) — dipakai untuk field Fase 1
 *  (Agent.reportsToId + departmentId) yang tidak ada di skema legacy.
 *  Pola yang sama dengan /api/kantor/office (Fase 3). */
const tprisma = prisma as unknown as TenantPrismaClient;

/** Bentuk baris agent API: tambah reportsToId/departmentId + nama divisi. */
function toListItem(a: {
  id: string;
  name: string;
  role: string;
  avatarColor: string | null;
  currentStatus: string;
  isEnabled: boolean;
  description: string | null;
  reportsToId: string | null;
  departmentId: string | null;
  department: { id: string; name: string } | null;
}) {
  return {
    id: a.id,
    name: a.name,
    role: a.role,
    avatarColor: a.avatarColor,
    currentStatus: a.currentStatus,
    isEnabled: a.isEnabled,
    description: a.description,
    reportsToId: a.reportsToId,
    departmentId: a.departmentId,
    departmentName: a.department?.name ?? null,
    isBuiltin: isBuiltinAgent(a.name),
  };
}

export async function GET() {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    const agents = await tprisma.agent.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { name: 'asc' },
      take: 100,
      select: {
        id: true,
        name: true,
        role: true,
        avatarColor: true,
        currentStatus: true,
        isEnabled: true,
        description: true,
        reportsToId: true,
        departmentId: true,
        department: { select: { id: true, name: true } },
      },
    });
    return apiOk({ agents: agents.map(toListItem) });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar agent.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'WRITE'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh mengelola agent.', 403);
    }
    const body = await req.json().catch(() => null);
    const checked = validateAgentInput(body);
    if (!checked.ok || !checked.data) return apiErr(checked.message ?? 'Input tidak valid.', 422);
    const data = checked.data;

    if (isBuiltinAgent(data.name)) {
      return apiErr(
        `Nama "${data.name}" sudah dipakai agent bawaan — pilih nama lain.`,
        422
      );
    }
    const clash = await prisma.agent.findFirst({
      where: {
        organizationId: ctx.organizationId,
        name: { equals: data.name, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (clash) {
      return apiErr(`Agent bernama "${data.name}" sudah ada di kantor ini.`, 422);
    }

    // Fase 1 hierarki: atasan + divisi harus milik kantor ini.
    const reportsCheck = await validateReportsToId(
      tprisma,
      ctx.organizationId,
      null,
      data.reportsToId
    );
    if (!reportsCheck.ok) return apiErr(reportsCheck.message, 422);
    const deptCheck = await validateDepartmentId(tprisma, ctx.organizationId, data.departmentId);
    if (!deptCheck.ok) return apiErr(deptCheck.message, 422);

    const created = await tprisma.agent.create({
      data: {
        organizationId: ctx.organizationId,
        name: data.name,
        role: data.role,
        description: data.description,
        avatarColor: data.avatarColor,
        skills: JSON.stringify(data.skills),
        systemInstructions: data.systemInstructions,
        tools: JSON.stringify(data.tools),
        isEnabled: data.isEnabled,
        reportsToId: data.reportsToId,
        departmentId: data.departmentId,
      },
      select: {
        id: true,
        name: true,
        role: true,
        avatarColor: true,
        currentStatus: true,
        isEnabled: true,
        description: true,
        reportsToId: true,
        departmentId: true,
        department: { select: { id: true, name: true } },
      },
    });
    await publishAgentEvent(ctx.organizationId, 'agent.connected', {
      agentId: created.id,
      name: created.name,
    });
    return apiOk({ agent: toListItem(created) }, 201);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menambah agent.', 500);
  }
}
