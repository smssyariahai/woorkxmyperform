// GET /api/kantor/agents/[id] — detail satu agent (termasuk konfigurasi).
// PATCH — ubah agent. DELETE — hapus agent (Wave 13).
// Fase 1 hierarki (2026-12-10): PATCH terima reportsToId/departmentId
// (validasi server: atasan + divisi milik kantor ini, bukan diri sendiri,
// bukan keturunan — cegah siklus); hapus atasan => anak jadi root via
// FK ON DELETE SET NULL. Guard: auth + modul 'kantor' + hanya OWNER /
// ADMIN kantor atau Super Admin.
// Fase 3: PATCH yang mengubah departmentId ikut menyinkronkan salinan
// departmentId di AgentWorkstationAssignment (temuan Fase 1).
// Batasan hapus: agent bawaan tidak bisa dihapus; agent yang sudah punya
// riwayat tugas/persetujuan tidak bisa dihapus — nonaktifkan saja.
import { prisma } from '@/lib/db';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import {
  agentHasHistory,
  agentRowToInput,
  canManageAgents,
  isBuiltinAgent,
  syncWorkstationAssignmentDepartment,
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

type Params = { params: { id: string } };

async function loadAgent(organizationId: string, id: string) {
  return tprisma.agent.findFirst({
    where: { id, organizationId },
    include: { department: { select: { id: true, name: true } } },
  });
}

export async function GET(_req: Request, { params }: Params) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh mengelola agent.', 403);
    }
    const agent = await loadAgent(ctx.organizationId, params.id);
    if (!agent) return apiErr('Agent tidak ditemukan.', 404);
    const input = agentRowToInput(agent);
    return apiOk({
      agent: {
        id: agent.id,
        ...input,
        currentStatus: agent.currentStatus,
        departmentName: agent.department?.name ?? null,
        isBuiltin: isBuiltinAgent(agent.name),
      },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat agent.', 500);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'WRITE'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh mengelola agent.', 403);
    }
    const agent = await loadAgent(ctx.organizationId, params.id);
    if (!agent) return apiErr('Agent tidak ditemukan.', 404);
    const builtin = isBuiltinAgent(agent.name);
    const existing = agentRowToInput(agent);

    const body = await req.json().catch(() => null);
    const checked = validateAgentInput(body, {
      existing,
      allowNameChange: !builtin,
    });
    if (!checked.ok || !checked.data) return apiErr(checked.message ?? 'Input tidak valid.', 422);
    const data = checked.data;

    if (data.name.toLowerCase() !== agent.name.toLowerCase()) {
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
          NOT: { id: agent.id },
        },
        select: { id: true },
      });
      if (clash) {
        return apiErr(`Agent bernama "${data.name}" sudah ada di kantor ini.`, 422);
      }
    }

    // Fase 1 hierarki: atasan (bukan diri sendiri / bukan keturunan — cegah
    // siklus) + divisi harus milik kantor ini.
    const reportsCheck = await validateReportsToId(
      tprisma,
      ctx.organizationId,
      agent.id,
      data.reportsToId
    );
    if (!reportsCheck.ok) return apiErr(reportsCheck.message, 422);
    const deptCheck = await validateDepartmentId(tprisma, ctx.organizationId, data.departmentId);
    if (!deptCheck.ok) return apiErr(deptCheck.message, 422);

    const wasEnabled = agent.isEnabled;
    const deptChanged = data.departmentId !== (agent.departmentId ?? null);
    const updated = await tprisma.agent.update({
      where: { id: agent.id },
      data: {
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
    if (wasEnabled !== data.isEnabled) {
      await publishAgentEvent(
        ctx.organizationId,
        data.isEnabled ? 'agent.connected' : 'agent.disconnected',
        { agentId: updated.id, name: updated.name }
      );
    }
    // Fase 3: divisi berubah → sinkronkan salinan departmentId di
    // AgentWorkstationAssignment (temuan Fase 1: salinan itu basi bila
    // hanya Agent.departmentId yang diubah).
    if (deptChanged) {
      await syncWorkstationAssignmentDepartment(tprisma, agent.id, data.departmentId);
    }
    return apiOk({
      agent: {
        id: updated.id,
        name: updated.name,
        role: updated.role,
        avatarColor: updated.avatarColor,
        currentStatus: updated.currentStatus,
        isEnabled: updated.isEnabled,
        description: updated.description,
        reportsToId: updated.reportsToId,
        departmentId: updated.departmentId,
        departmentName: updated.department?.name ?? null,
        isBuiltin: builtin,
      },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah agent.', 500);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'WRITE'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh mengelola agent.', 403);
    }
    const agent = await loadAgent(ctx.organizationId, params.id);
    if (!agent) return apiErr('Agent tidak ditemukan.', 404);
    if (isBuiltinAgent(agent.name)) {
      return apiErr(
        'Agent bawaan tidak bisa dihapus — nonaktifkan saja bila tidak dipakai.',
        409
      );
    }
    if (await agentHasHistory(ctx.organizationId, agent.id)) {
      return apiErr(
        'Agent ini sudah punya riwayat tugas — hapus tidak bisa, nonaktifkan saja.',
        409
      );
    }
    // Fase 1 hierarki: hapus atasan => anak-anak naik jadi root — dijamin
    // FK Agent.reportsToId ON DELETE SET NULL di DB (migrasi
    // 20261210103000_agent_reports_to); tidak ada update manual di sini.
    await tprisma.agent.delete({ where: { id: agent.id } });
    await publishAgentEvent(ctx.organizationId, 'agent.disconnected', {
      agentId: agent.id,
      name: agent.name,
    });
    return apiOk({ deleted: true });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus agent.', 500);
  }
}
