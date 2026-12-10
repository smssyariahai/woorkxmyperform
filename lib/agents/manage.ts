import { prisma } from '@/lib/db';
import type { AuthContext } from '@/lib/auth-helpers';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { AGENT_DEFINITIONS } from './registry';
import { TOOLS } from './tools';

/**
 * Manajemen Agent Kantor Virtual (Wave 13) — helper server untuk
 * API kelola agent. Aturan yang dijaga di sini (bukan hanya di UI):
 *
 * - Siapa boleh mengelola: OWNER / ADMIN kantor, atau Super Admin.
 *   Karyawan/Manager/Supervisor TIDAK boleh — konfigurasi agent
 *   menentukan cara semua perintah dijalankan.
 * - Nama agent bawaan (Aria, Bima, Citra, Dian, Eko) tidak bisa dipakai
 *   untuk agent baru dan tidak bisa diubah namanya: `ensureAgents`
 *   men-seed nama-nama itu, jadi ganti nama akan membuat duplikat.
 * - Agent bawaan tidak bisa dihapus (hanya dinonaktifkan); agent yang
 *   sudah punya riwayat tugas/persetujuan juga tidak bisa dihapus
 *   (nonaktifkan saja) karena relasi tugas tidak boleh putus.
 * - `ensureAgents` sengaja create-only (lihat scheduler.ts): perubahan
 *   lewat UI adalah sumber kebenaran dan TIDAK boleh ditimpa seed.
 */

export const BUILTIN_AGENT_NAMES: string[] = AGENT_DEFINITIONS.map((d) => d.name);

export function isBuiltinAgent(name: string): boolean {
  return BUILTIN_AGENT_NAMES.some((n) => n.toLowerCase() === name.trim().toLowerCase());
}

/** 7 tool nyata yang boleh dipilih untuk seorang agent. */
export const MANAGEABLE_TOOLS: Array<{ key: string; name: string; description: string }> =
  Object.values(TOOLS).map((t) => ({ key: t.key, name: t.name, description: t.description }));

export function canManageAgents(ctx: AuthContext): boolean {
  return ctx.isSuperAdmin || ctx.role === 'OWNER' || ctx.role === 'ADMIN';
}

export interface AgentInput {
  name: string;
  role: string;
  description: string;
  avatarColor: string;
  skills: string[];
  tools: string[];
  systemInstructions: string;
  isEnabled: boolean;
  /** Fase 1 hierarki: id atasan langsung, NULL = root (tanpa atasan). */
  reportsToId: string | null;
  /** Divisi agent, NULL = Tanpa divisi. */
  departmentId: string | null;
}

export interface AgentInputResult {
  ok: boolean;
  data?: AgentInput;
  /** Pesan error Bahasa Indonesia untuk ditampilkan ke pengguna. */
  message?: string;
}

function parseStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value.filter((v) => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter((v) => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
      }
    } catch {
      return null;
    }
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return null;
}

/**
 * Validasi + normalisasi input form agent. `existing` dipakai untuk
 * PATCH: field yang tidak dikirim dipertahankan dari data lama.
 * `allowNameChange` false untuk agent bawaan (namanya kunci seed).
 */
export function validateAgentInput(
  body: any,
  opts?: { existing?: AgentInput | null; allowNameChange?: boolean }
): AgentInputResult {
  const existing = opts?.existing ?? null;
  const allowNameChange = opts?.allowNameChange ?? true;

  const pick = (key: string): unknown =>
    body && typeof body === 'object' && key in body ? body[key] : undefined;

  const rawName = pick('name');
  const name = typeof rawName === 'string' ? rawName.trim() : existing?.name ?? '';
  if (!name) return { ok: false, message: 'Nama agent wajib diisi.' };
  if (name.length > 50) return { ok: false, message: 'Nama agent maksimal 50 karakter.' };
  if (existing && !allowNameChange && name.toLowerCase() !== existing.name.toLowerCase()) {
    return { ok: false, message: 'Nama agent bawaan tidak bisa diubah.' };
  }

  const rawRole = pick('role');
  const role = typeof rawRole === 'string' ? rawRole.trim() : existing?.role ?? '';
  if (!role) return { ok: false, message: 'Peran/tugas agent wajib diisi.' };
  if (role.length > 100) return { ok: false, message: 'Peran maksimal 100 karakter.' };

  const rawDesc = pick('description');
  const description =
    typeof rawDesc === 'string' ? rawDesc.trim() : existing?.description ?? '';
  if (description.length > 300) return { ok: false, message: 'Deskripsi maksimal 300 karakter.' };

  const rawColor = pick('avatarColor');
  const avatarColor =
    typeof rawColor === 'string' ? rawColor.trim() : existing?.avatarColor ?? '#007AFD';
  if (!/^#[0-9a-fA-F]{6}$/.test(avatarColor)) {
    return { ok: false, message: 'Warna avatar harus kode hex, mis. #007AFD.' };
  }

  const rawSkills = pick('skills');
  const skills = rawSkills === undefined ? existing?.skills ?? [] : parseStringArray(rawSkills);
  if (skills === null) return { ok: false, message: 'Skills tidak valid.' };
  if (skills.length > 20) return { ok: false, message: 'Maksimal 20 skill.' };
  if (skills.some((s) => s.length > 50)) {
    return { ok: false, message: 'Tiap skill maksimal 50 karakter.' };
  }

  const rawTools = pick('tools');
  const tools = rawTools === undefined ? existing?.tools ?? [] : parseStringArray(rawTools);
  if (tools === null) return { ok: false, message: 'Daftar tool tidak valid.' };
  const known = new Set(Object.keys(TOOLS));
  if (tools.some((t) => !known.has(t))) {
    return { ok: false, message: 'Ada tool yang tidak dikenal.' };
  }

  const rawInstr = pick('systemInstructions');
  const systemInstructions =
    typeof rawInstr === 'string' ? rawInstr.trim() : existing?.systemInstructions ?? '';
  // Batas 8000 hanya untuk instruksi BARU dari form manual. Agent hasil
  // install katalog menyimpan systemInstructions template APA ADANYA
  // (bisa >8000, mis. 11.044 karakter) — memvalidasi ulang instruksi lama
  // yang tidak diubah akan memblokir SEMUA edit agent itu (warna, tools,
  // nama). Ditemukan 2026-11-23 saat install 9 agent divisi: PATCH warna
  // gagal 422 "Instruksi sistem maksimal 8000 karakter."
  if (typeof rawInstr === 'string' && systemInstructions.length > 8000) {
    return { ok: false, message: 'Instruksi sistem maksimal 8000 karakter.' };
  }

  const rawEnabled = pick('isEnabled');
  const isEnabled =
    typeof rawEnabled === 'boolean' ? rawEnabled : existing?.isEnabled ?? true;

  // Fase 1 hierarki: reportsToId + departmentId. Tidak dikirim = pertahankan
  // nilai lama (PATCH) / NULL (create). null atau string kosong = lepas
  // (jadi root / Tanpa divisi). Tipe lain = error. Validasi keberadaan +
  // org + siklus dilakukan server di validateReportsToId /
  // validateDepartmentId (butuh akses DB) — di sini hanya bentuknya.
  const parseNullableId = (
    key: string,
    label: string
  ): { ok: true; value: string | null } | { ok: false; message: string } => {
    const raw = pick(key);
    if (raw === undefined) return { ok: true, value: existing?.[key as 'reportsToId' | 'departmentId'] ?? null };
    if (raw === null) return { ok: true, value: null };
    if (typeof raw === 'string') {
      const v = raw.trim();
      return { ok: true, value: v === '' ? null : v };
    }
    return { ok: false, message: `${label} tidak valid.` };
  };
  const parsedReportsTo = parseNullableId('reportsToId', 'Atasan');
  if (!parsedReportsTo.ok) return { ok: false, message: parsedReportsTo.message };
  const parsedDept = parseNullableId('departmentId', 'Divisi');
  if (!parsedDept.ok) return { ok: false, message: parsedDept.message };

  return {
    ok: true,
    data: {
      name,
      role,
      description,
      avatarColor,
      skills,
      tools,
      systemInstructions,
      isEnabled,
      reportsToId: parsedReportsTo.value,
      departmentId: parsedDept.value,
    },
  };
}

/**
 * Validasi server hierarki (Fase 1) — butuh DB, jadi terpisah dari
 * validateAgentInput. `client` harus client tenant (tipe TenantPrismaClient);
 * `selfId` null saat create, id agent saat PATCH.
 * - Atasan harus agent di organisasi yang sama.
 * - Tidak boleh diri sendiri.
 * - Tidak boleh keturunannya sendiri: rantai ke atas dari calon atasan
 *   ditelusuri sampai root; bila bertemu selfId berarti siklus.
 * - Atasan nonaktif BOLEH: relasi tidak berubah, chart nanti yang menandai
 *   subtree nonaktif (diputuskan Fase 1).
 */
export async function validateReportsToId(
  client: TenantPrismaClient,
  organizationId: string,
  selfId: string | null,
  reportsToId: string | null
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (reportsToId === null) return { ok: true };
  if (selfId !== null && reportsToId === selfId) {
    return { ok: false, message: 'Agent tidak bisa melapor ke dirinya sendiri.' };
  }
  const manager = await client.agent.findFirst({
    where: { id: reportsToId, organizationId },
    select: { id: true, reportsToId: true },
  });
  if (!manager) {
    return { ok: false, message: 'Atasan tidak ditemukan di kantor ini.' };
  }
  if (selfId === null) return { ok: true };
  // Telusuri rantai ke atas dari calon atasan: bila bertemu diri sendiri,
  // calon atasan adalah keturunan kita — menolak mencegah segala siklus.
  let current: string | null = manager.reportsToId;
  let depth = 0;
  while (current !== null) {
    if (current === selfId) {
      return {
        ok: false,
        message: 'Atasan tidak boleh bawahan agent ini (akan membentuk siklus).',
      };
    }
    depth += 1;
    if (depth > 500) {
      return { ok: false, message: 'Rantai atasan terlalu dalam / rusak.' };
    }
    const next = await client.agent.findFirst({
      where: { id: current, organizationId },
      select: { reportsToId: true },
    });
    if (!next) {
      return { ok: false, message: 'Rantai atasan terputus (atasan di atas tidak ditemukan).' };
    }
    current = next.reportsToId;
  }
  return { ok: true };
}

/** Validasi server divisi: harus department di organisasi yang sama (atau null). */
export async function validateDepartmentId(
  client: TenantPrismaClient,
  organizationId: string,
  departmentId: string | null
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (departmentId === null) return { ok: true };
  const dept = await client.department.findFirst({
    where: { id: departmentId, organizationId },
    select: { id: true },
  });
  if (!dept) {
    return { ok: false, message: 'Divisi tidak ditemukan di kantor ini.' };
  }
  return { ok: true };
}

/**
 * Fase 5 — validasi server kepala divisi (agent AI): harus agent di
 * organisasi yang sama (atau null = tidak ada kepala divisi).
 * - Agent yang sama BOLEH menjadi kepala beberapa divisi (tidak ada
 *   batasan unik di skema; tenant kecil sering satu agent memegang
 *   dua divisi). Keputusan Fase 5 — dicatat, bukan dibatasi kode.
 * - Agent nonaktif BOLEH ditunjuk: penunjukan tidak berubah, chart
 *   nanti yang menandai kepala nonaktif (konsisten dengan keputusan
 *   Fase 1 untuk atasan nonaktif).
 * - Agent TIDAK wajib menjadi anggota divisi itu (Agent.departmentId
 *   boleh berbeda/null): kepala divisi adalah jabatan, bukan
 *   keanggotaan — mis. Aria bisa mengepalai divisi tanpa duduk di sana.
 */
export async function validateHeadAgentId(
  client: TenantPrismaClient,
  organizationId: string,
  headAgentId: string | null
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (headAgentId === null) return { ok: true };
  const agent = await client.agent.findFirst({
    where: { id: headAgentId, organizationId },
    select: { id: true },
  });
  if (!agent) {
    return { ok: false, message: 'Kepala divisi (agent) tidak ditemukan di kantor ini.' };
  }
  return { ok: true };
}

/**
 * Fase 3 — sinkronisasi salinan denormalisasi `departmentId` di
 * `AgentWorkstationAssignment` dengan `Agent.departmentId`.
 *
 * Salinan itu hanya ditulis route workstations saat assign (PUT, dari
 * `agent.departmentId` saat itu) dan dibaca GET workstations — jadi
 * begitu divisi agent diubah dari tempat lain, salinan itu basi.
 * SEMUA penulis `Agent.departmentId` wajib memanggil helper ini setelah
 * update: PATCH agent, assign/lepas divisi, hapus divisi. `updateMany`
 * adalah no-op (tanpa error) bila agent belum punya assignment.
 */
export async function syncWorkstationAssignmentDepartment(
  client: TenantPrismaClient,
  agentId: string,
  departmentId: string | null
): Promise<void> {
  await client.agentWorkstationAssignment.updateMany({
    where: { agentId },
    data: { departmentId },
  });
}

/** Bentuk baris Agent DB menjadi input yang sudah dinormalisasi. */
export function agentRowToInput(row: {
  name: string;
  role: string;
  description: string | null;
  avatarColor: string | null;
  skills: string | null;
  tools: string | null;
  systemInstructions: string | null;
  isEnabled: boolean;
  reportsToId?: string | null;
  departmentId?: string | null;
}): AgentInput {
  let skills: string[] = [];
  let tools: string[] = [];
  try {
    skills = JSON.parse(row.skills || '[]');
  } catch {
    skills = [];
  }
  try {
    tools = JSON.parse(row.tools || '[]');
  } catch {
    tools = [];
  }
  return {
    name: row.name,
    role: row.role,
    description: row.description ?? '',
    avatarColor: row.avatarColor ?? '#007AFD',
    skills: Array.isArray(skills) ? skills : [],
    tools: Array.isArray(tools) ? tools : [],
    systemInstructions: row.systemInstructions ?? '',
    isEnabled: row.isEnabled,
    reportsToId: row.reportsToId ?? null,
    departmentId: row.departmentId ?? null,
  };
}

/** Apakah agent ini sudah punya riwayat (tugas / persetujuan)? */
export async function agentHasHistory(
  organizationId: string,
  agentId: string
): Promise<boolean> {
  const [tasks, approvals] = await Promise.all([
    prisma.agentTask.count({ where: { organizationId, agentId } }),
    prisma.approval.count({ where: { organizationId, requestedByAgentId: agentId } }),
  ]);
  return tasks > 0 || approvals > 0;
}
