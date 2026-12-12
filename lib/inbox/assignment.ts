// Auto-assignment round-robin + tim inbox (Fase 3 Inbox, 2026-12-11).
//
// URUTAN KEPUTUSAN pesan masuk (lib/inbox/incoming.ts):
//   automation (aturan) -> BotFlow (WA) -> AI (Woo) -> auto-responder
//   jam kerja -> auto-assign round-robin (terakhir, hanya bila masih
//   belum beragen). Assignment AUTO tidak memblokir bot/AI/auto-
//   responder pada pesan berikutnya; assignment MANUAL/AUTOMATION =
//   handover manusia dan tidak pernah ditimpa round-robin.
//
// Eligible: Membership ACTIVE + mirror User ACTIVE + izin INBOX_REPLY
// (RolePermission) + akses modul chat/inbox tidak NONE/READ
// (UserModuleAccess) + toggle menerima (InboxAgentAvailability,
// tanpa baris = menerima) + di bawah kapasitas maksimum bila diatur
// (percakapan aktif = assigneeId=user, status != RESOLVED).
// Tidak ada presence online andal di WOORK — tidak dikarang.
//
// Kursor persisten di InboxSettings.autoAssignCursor, increment
// atomik (update increment) sehingga konkurensi mendapat indeks
// berbeda; daftar eligible diurut stabil (nama, lalu userId) agar
// distribusi adil selama pool tidak berubah.
import {
  assignmentSettingsFromRow,
  type AssignmentSettingsValue,
} from './assignment-meta';
import { defaultSchedule } from './business-hours-meta';

export interface EligibleAgent {
  userId: string;
  name: string;
  activeCount: number;
  maxActive: number | null;
}

/** Baris InboxSettings ada (dibuat default mati bila belum) — kursor butuh baris. */
export async function ensureInboxSettingsRow(client: any, organizationId: string): Promise<any> {
  const existing = await client.inboxSettings.findUnique({ where: { organizationId } });
  if (existing) return existing;
  return client.inboxSettings.create({
    data: { organizationId, schedule: defaultSchedule() as any },
  });
}

export async function getAssignmentSettings(
  client: any,
  organizationId: string,
): Promise<AssignmentSettingsValue> {
  const row = await client.inboxSettings.findUnique({ where: { organizationId } });
  return assignmentSettingsFromRow(row);
}

/**
 * Agen eligible untuk pool tertentu. poolUserIds kosong + teamId
 * terisi = anggota tim (Membership.departmentId); keduanya kosong =
 * semua agen eligible kantor. Bila keduanya terisi, pool eksplisit
 * menang (pilihan admin paling spesifik).
 */
export async function listEligibleAgents(
  client: any,
  organizationId: string,
  opts: { teamId?: string | null; poolUserIds?: string[] } = {},
): Promise<EligibleAgent[]> {
  const memberships = await client.membership.findMany({
    where: {
      organizationId,
      status: 'ACTIVE',
      ...(opts.poolUserIds?.length
        ? { userId: { in: opts.poolUserIds } }
        : opts.teamId
          ? { departmentId: opts.teamId }
          : {}),
    },
    include: {
      role: { include: { permissions: { include: { permission: { select: { key: true } } } } } },
      moduleAccess: true,
    },
  });
  const candidates = memberships.filter((m: any) => {
    const keys = new Set((m.role?.permissions ?? []).map((rp: any) => rp.permission.key));
    if (!keys.has('INBOX_REPLY')) return false;
    // Akses modul chat dicabut/diturunkan per user (pola assertPermission):
    // baris 'chat' berlaku se-modul; tanpa itu baris lama 'inbox' dihormati.
    const access: any[] = m.moduleAccess ?? [];
    const chat = access.find((a) => a.moduleKey === 'chat');
    const legacy = access.find((a) => a.moduleKey === 'inbox');
    const row = chat ?? legacy;
    if (row) {
      const level = row.allowed === false ? 'NONE' : (row.access ?? 'WRITE');
      if (level !== 'WRITE') return false;
    }
    return true;
  });
  if (candidates.length === 0) return [];
  const userIds = candidates.map((m: any) => m.userId);
  const [users, availability, activeCounts] = await Promise.all([
    client.user.findMany({
      where: { id: { in: userIds }, status: 'ACTIVE' },
      select: { id: true, name: true },
    }),
    client.inboxAgentAvailability.findMany({ where: { organizationId, userId: { in: userIds } } }),
    client.conversation.groupBy({
      by: ['assigneeId'],
      where: { organizationId, assigneeId: { in: userIds }, status: { not: 'RESOLVED' } },
      _count: { _all: true },
    }),
  ]);
  const userById = new Map<string, any>(users.map((u: any) => [u.id, u]));
  const availById = new Map<string, any>(availability.map((a: any) => [a.userId, a]));
  const countById = new Map(activeCounts.map((c: any) => [c.assigneeId, c._count._all]));
  return candidates
    .flatMap((m: any) => {
      const user = userById.get(m.userId);
      if (!user) return [];
      const avail = availById.get(m.userId);
      if (avail && !avail.accepting) return [];
      const maxActive = avail?.maxActive ?? null;
      const activeCount = countById.get(m.userId) ?? 0;
      if (maxActive !== null && activeCount >= maxActive) return [];
      return [{ userId: m.userId, name: user.name, activeCount, maxActive }];
    })
    .sort((a: EligibleAgent, b: EligibleAgent) =>
      a.name.localeCompare(b.name, 'id') || a.userId.localeCompare(b.userId),
    );
}

export type AutoAssignResult =
  | { assigned: true; userId: string; name: string; teamId: string | null }
  | { assigned: false; reason: string; teamId?: string | null };

/**
 * Tugaskan satu percakapan secara round-robin. Tidak pernah menimpa
 * assignee yang sudah ada (manual/handover/automation/auto).
 * teamId eksplisit (assign ke tim / antrean tim) membatasi pool ke
 * anggota tim itu; tanpa agen tersedia percakapan jadi antrean tim
 * (assignedTo TEAM, assigneeId kosong) — tampil jujur di UI.
 */
export async function roundRobinAssign(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    teamId?: string | null;
    poolUserIds?: string[];
    source?: 'AUTO' | 'TEAM' | 'AUTOMATION';
  },
): Promise<AutoAssignResult> {
  const conv = await client.conversation.findFirst({
    where: { id: args.conversationId, organizationId: args.organizationId },
    select: { id: true, assigneeId: true, assignedTo: true, assignedTeamId: true, status: true },
  });
  if (!conv) return { assigned: false, reason: 'not-found' };
  if (conv.assigneeId) return { assigned: false, reason: 'already-assigned' };

  const teamId = args.teamId ?? conv.assignedTeamId ?? null;
  const eligible = await listEligibleAgents(client, args.organizationId, {
    teamId,
    poolUserIds: args.poolUserIds,
  });
  if (eligible.length === 0) {
    if (teamId) {
      await client.conversation.update({
        where: { id: conv.id },
        data: { assignedTo: 'TEAM', assigneeId: null, assignedTeamId: teamId, assignmentSource: 'TEAM' },
      });
      return { assigned: false, reason: 'no-agent-available', teamId };
    }
    return { assigned: false, reason: 'no-agent-available' };
  }

  await ensureInboxSettingsRow(client, args.organizationId);
  const bumped = await client.inboxSettings.update({
    where: { organizationId: args.organizationId },
    data: { autoAssignCursor: { increment: 1 } },
    select: { autoAssignCursor: true },
  });
  const pick = eligible[(bumped.autoAssignCursor - 1) % eligible.length];

  // Klaim atomik: hanya bila masih belum beragen (anti timpa manual
  // yang masuk bersamaan).
  const claimed = await client.conversation.updateMany({
    where: { id: conv.id, organizationId: args.organizationId, assigneeId: null },
    data: {
      assignedTo: 'TEAM',
      assigneeId: pick.userId,
      assignedTeamId: teamId,
      assignmentSource: args.source ?? 'AUTO',
      status: conv.status === 'RESOLVED' ? 'NEW' : conv.status,
    },
  });
  if (claimed.count === 0) return { assigned: false, reason: 'already-assigned' };
  await client.conversationMessage.create({
    data: {
      conversationId: conv.id,
      senderType: 'SYSTEM',
      body: `Percakapan ditugaskan otomatis ke ${pick.name}.`,
    },
  }).catch(() => {});
  return { assigned: true, userId: pick.userId, name: pick.name, teamId };
}

/**
 * Auto-assign pesan masuk: hanya bila setting aktif dan percakapan
 * belum beragen. Bila tidak ada agen: fallback WOO = tetap Woo;
 * TEAM = antrean tim setting (atau tim percakapan) / tim umum.
 */
export async function maybeAutoAssign(
  client: any,
  organizationId: string,
  conversationId: string,
): Promise<AutoAssignResult> {
  try {
    const settings = await getAssignmentSettings(client, organizationId);
    if (!settings.autoAssignEnabled) return { assigned: false, reason: 'disabled' };
    const conv = await client.conversation.findFirst({
      where: { id: conversationId, organizationId },
      select: { assigneeId: true, assignedTeamId: true },
    });
    if (!conv) return { assigned: false, reason: 'not-found' };
    if (conv.assigneeId) return { assigned: false, reason: 'already-assigned' };
    const teamId = conv.assignedTeamId ?? settings.autoAssignTeamId;
    const result = await roundRobinAssign(client, {
      organizationId,
      conversationId,
      teamId,
      poolUserIds: conv.assignedTeamId ? [] : settings.autoAssignPoolUserIds,
      source: 'AUTO',
    });
    if (!result.assigned && result.reason === 'no-agent-available' && !teamId) {
      if (settings.autoAssignFallback === 'TEAM') {
        await client.conversation.update({
          where: { id: conversationId },
          data: { assignedTo: 'TEAM', assigneeId: null, assignmentSource: 'TEAM' },
        });
        return { assigned: false, reason: 'no-agent-available', teamId: null };
      }
      // Fallback WOO: pastikan tetap Woo (jangan tinggalkan antrean lama).
      await client.conversation.updateMany({
        where: { id: conversationId, organizationId, assigneeId: null, assignedTeamId: null },
        data: { assignedTo: 'WOO', assignmentSource: null },
      });
    }
    return result;
  } catch (e) {
    console.error('[inbox] auto-assign gagal:', (e as Error).message);
    return { assigned: false, reason: 'error' };
  }
}

// ---------- Tim inbox (Department.isInboxTeam + Membership) ----------

export interface InboxTeam {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  members: Array<{ userId: string; name: string; accepting: boolean; maxActive: number | null }>;
}

export async function listInboxTeams(client: any, organizationId: string): Promise<InboxTeam[]> {
  const teams = await client.department.findMany({
    where: { organizationId, isInboxTeam: true },
    orderBy: { name: 'asc' },
  });
  if (teams.length === 0) return [];
  const memberships = await client.membership.findMany({
    where: { organizationId, status: 'ACTIVE', departmentId: { in: teams.map((t: any) => t.id) } },
    select: { userId: true, departmentId: true },
  });
  const userIds = [...new Set(memberships.map((m: any) => m.userId))];
  const [users, availability] = await Promise.all([
    userIds.length
      ? client.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
    userIds.length
      ? client.inboxAgentAvailability.findMany({ where: { organizationId, userId: { in: userIds } } })
      : [],
  ]);
  const nameById = new Map<string, any>(users.map((u: any) => [u.id, u.name]));
  const availById = new Map<string, any>(availability.map((a: any) => [a.userId, a]));
  return teams.map((t: any) => ({
    id: t.id,
    name: t.name,
    description: t.description ?? null,
    isActive: t.isActive,
    members: memberships
      .filter((m: any) => m.departmentId === t.id)
      .map((m: any) => ({
        userId: m.userId,
        name: nameById.get(m.userId) ?? m.userId,
        accepting: availById.get(m.userId)?.accepting ?? true,
        maxActive: availById.get(m.userId)?.maxActive ?? null,
      }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name, 'id')),
  }));
}

/**
 * Buat/ubah tim inbox. Anggota = Membership.departmentId (satu
 * departemen per anggota — model yang ada; memasukkan anggota
 * memindahkannya dari departemen sebelumnya). Anggota yang dilepas
 * departmentId-nya dikosongkan hanya bila masih menunjuk tim ini.
 * Menghapus tim inbox hanya melepas tanda isInboxTeam (Department
 * untuk modul lain tidak dihapus) + melepas antrean percakapan.
 */
export async function saveInboxTeam(
  client: any,
  organizationId: string,
  input: { id?: string; name: string; description?: string | null; memberUserIds: string[] },
): Promise<{ ok: true; team: InboxTeam } | { ok: false; error: string }> {
  const name = input.name.trim();
  if (!name || name.length > 100) return { ok: false, error: 'Nama tim tidak valid.' };
  // Semua anggota wajib anggota aktif kantor ini.
  if (input.memberUserIds.length) {
    const members = await client.membership.findMany({
      where: { organizationId, status: 'ACTIVE', userId: { in: input.memberUserIds } },
      select: { userId: true },
    });
    if (members.length !== new Set(input.memberUserIds).size) {
      return { ok: false, error: 'Ada anggota yang bukan anggota aktif kantor ini.' };
    }
  }
  let team: any;
  if (input.id) {
    team = await client.department.findFirst({
      where: { id: input.id, organizationId, isInboxTeam: true },
    });
    if (!team) return { ok: false, error: 'Tim tidak ditemukan.' };
    team = await client.department.update({
      where: { id: team.id },
      data: { name, description: input.description?.trim() || null },
    });
  } else {
    const clash = await client.department.findFirst({ where: { organizationId, name } });
    if (clash && !clash.isInboxTeam) {
      // Departemen modul lain bernama sama: tandai sebagai tim inbox
      // juga (bukan duplikat) — anggota yang ada ikut jadi pool.
      team = await client.department.update({
        where: { id: clash.id },
        data: { isInboxTeam: true, description: input.description?.trim() || clash.description },
      });
    } else if (clash) {
      return { ok: false, error: 'Tim dengan nama itu sudah ada.' };
    } else {
      team = await client.department.create({
        data: { organizationId, name, description: input.description?.trim() || null, isInboxTeam: true },
      });
    }
  }
  const current = await client.membership.findMany({
    where: { organizationId, departmentId: team.id },
    select: { userId: true },
  });
  const wanted = new Set(input.memberUserIds);
  for (const m of current) {
    if (!wanted.has(m.userId)) {
      await client.membership.updateMany({
        where: { organizationId, userId: m.userId, departmentId: team.id },
        data: { departmentId: null },
      });
    }
  }
  for (const userId of wanted) {
    await client.membership.updateMany({
      where: { organizationId, userId, status: 'ACTIVE' },
      data: { departmentId: team.id },
    });
  }
  const teams = await listInboxTeams(client, organizationId);
  return { ok: true, team: teams.find((t) => t.id === team.id)! };
}

export async function removeInboxTeam(
  client: any,
  organizationId: string,
  teamId: string,
): Promise<boolean> {
  const team = await client.department.findFirst({
    where: { id: teamId, organizationId, isInboxTeam: true },
    select: { id: true },
  });
  if (!team) return false;
  await client.department.update({ where: { id: team.id }, data: { isInboxTeam: false } });
  // Antrean tim yang belum beragen kembali ke Woo; yang sudah beragen
  // tetap pada agennya, hanya konteks tim dilepas.
  await client.conversation.updateMany({
    where: { organizationId, assignedTeamId: team.id, assigneeId: null },
    data: { assignedTo: 'WOO', assignedTeamId: null, assignmentSource: null },
  });
  await client.conversation.updateMany({
    where: { organizationId, assignedTeamId: team.id },
    data: { assignedTeamId: null },
  });
  return true;
}
