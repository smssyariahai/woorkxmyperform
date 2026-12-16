// Logika percakapan Fase 1 Inbox (milestone B, 2026-12-11): filter
// daftar (status/prioritas/label/snooze/pencarian isi pesan), label
// percakapan, dan assign ke agen tertentu. Dipakai route API dan skrip
// verifikasi headless — satu logika, bukan salinan.
//
// Kolom priority/snoozedUntil + tabel ConversationTag hanya ada di
// skema TENANT (pola Note.conversationId milestone A): route me-resolve
// client tenant dari ctx.tenantCode; sesi legacy tanpa tenantCode
// memakai proxy lama dengan nilai default (prioritas Normal, tanpa
// snooze/label percakapan) dan fitur tenant-only ditolak 400.
import { ensureTag, normalizeTagNames, type TagClient, type TagRow } from '../crm/tags';
import {
  isAssignableMember,
  pickUser,
  resolveUsers,
  type AssignmentClient,
} from '../crm/assignment';
import { isConversationPriority, isConversationStatus } from './conversation-meta';

export interface InboxClient extends AssignmentClient {
  tag: TagClient['tag'];
  conversation: {
    findFirst(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
  conversationTag: {
    deleteMany(args: {
      where: { conversationId: string; tagId?: { notIn: string[] } };
    }): Promise<{ count: number }>;
    createMany(args: {
      data: Array<{ conversationId: string; tagId: string }>;
      skipDuplicates: boolean;
    }): Promise<{ count: number }>;
    findMany(args: {
      where: { conversationId: string };
      include: { tag: true };
    }): Promise<Array<{ tag: TagRow }>>;
  };
}

export interface ConversationListOptions {
  organizationId: string;
  /** all|unread|new|in_progress|resolved|snoozed (pending = alias snoozed) */
  filter?: string;
  status?: string;
  channel?: string;
  q?: string;
  tagId?: string;
  priority?: string;
  /** Fase 2 Inbox: filter agen — userId | 'woo' | 'team'. */
  assignee?: string;
  now?: Date;
  /** false untuk sesi legacy: kolom priority/snoozedUntil/tag percakapan tidak ada. */
  tenantFields: boolean;
}

/**
 * Where daftar percakapan.
 * - Snooze: percakapan dengan snoozedUntil > now tersembunyi dari daftar
 *   aktif dan hanya tampil di filter "Ditunda" (snoozed/pending); lewat
 *   waktunya tampil lagi otomatis (query-based, tanpa cron). Pencarian
 *   eksplisit (q) tetap menemukan percakapan yang sedang ditunda.
 * - Pencarian q: nama/telepon pelanggan ATAU isi pesan
 *   (ConversationMessage.body, contains tidak peka huruf).
 */
export function buildConversationListWhere(opts: ConversationListOptions): Record<string, any> {
  const now = opts.now ?? new Date();
  const filter = opts.filter ?? 'all';
  const q = (opts.q ?? '').trim();
  const and: Record<string, any>[] = [];

  if (filter === 'unread') and.push({ customer: { unreadCount: { gt: 0 } } });
  if (filter === 'new') and.push({ status: 'NEW' });
  if (filter === 'in_progress') and.push({ status: 'IN_PROGRESS' });
  if (filter === 'resolved') and.push({ status: 'RESOLVED' });
  if (opts.status && isConversationStatus(opts.status)) and.push({ status: opts.status });
  if (opts.channel) and.push({ channelType: opts.channel });
  // Filter agen (Fase 2): 'woo' = ditangani Woo, 'team' = dipegang tim
  // (agen mana pun), selain itu userId agen tertentu.
  if (opts.assignee === 'woo') and.push({ assignedTo: 'WOO' });
  else if (opts.assignee === 'team') and.push({ assignedTo: 'TEAM' });
  else if (opts.assignee) and.push({ assigneeId: opts.assignee });

  if (opts.tenantFields) {
    if (filter === 'snoozed' || filter === 'pending') {
      and.push({ snoozedUntil: { gt: now } });
    } else if (!q) {
      and.push({ OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] });
    }
    if (opts.priority && isConversationPriority(opts.priority)) {
      and.push({ priority: opts.priority });
    }
    if (opts.tagId) and.push({ tags: { some: { tagId: opts.tagId } } });
  }

  if (q) {
    // B-13: pencarian isi pesan memakai index trigram pg_trgm
    // (migrasi 20261216110100) dan hanya untuk kata >=3 karakter —
    // 1-2 karakter tidak bisa memakai trigram dan memaksa full scan.
    and.push({
      OR: [
        { customer: { name: { contains: q, mode: 'insensitive' } } },
        { customer: { phone: { contains: q } } },
        ...(q.length >= 3
          ? [{ messages: { some: { body: { contains: q, mode: 'insensitive' } } } }]
          : []),
      ],
    });
  }

  return { organizationId: opts.organizationId, ...(and.length ? { AND: and } : {}) };
}

/** Label yang sedang terpasang pada percakapan, urut nama. */
export async function getConversationTags(
  client: InboxClient,
  conversationId: string,
): Promise<TagRow[]> {
  const rows = await client.conversationTag.findMany({
    where: { conversationId },
    include: { tag: true },
  });
  return rows
    .map((r) => ({ id: r.tag.id, name: r.tag.name, color: r.tag.color }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

/**
 * Terapkan SET label percakapan persis seperti `names` (pasang yang baru,
 * lepas yang tidak lagi ada; katalog Tag kantor tetap hidup). Null bila
 * percakapan bukan milik kantor ini (pemanggil -> 404).
 */
export async function syncConversationTags(
  client: InboxClient,
  organizationId: string,
  conversationId: string,
  names: readonly string[],
): Promise<TagRow[] | null> {
  const conv = await client.conversation.findFirst({
    where: { id: conversationId, organizationId },
    select: { id: true },
  });
  if (!conv) return null;
  const clean = normalizeTagNames(names);
  const tags: TagRow[] = [];
  for (const name of clean) {
    tags.push(await ensureTag(client as unknown as TagClient, organizationId, name));
  }
  const keepIds = tags.map((t) => t.id);
  await client.conversationTag.deleteMany({
    where: { conversationId, ...(keepIds.length ? { tagId: { notIn: keepIds } } : {}) },
  });
  if (keepIds.length) {
    await client.conversationTag.createMany({
      data: keepIds.map((tagId) => ({ conversationId, tagId })),
      skipDuplicates: true,
    });
  }
  return tags.sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

export type AssignTarget = { kind: 'woo' } | { kind: 'agent'; userId: string } | { kind: 'team'; teamId: string };

export type AssignResult =
  | {
      ok: true;
      conversation: any;
      assignee: { id: string; name: string } | null;
      systemBody: string;
    }
  | { ok: false; error: 'NOT_FOUND' | 'NOT_MEMBER' | 'NOT_TEAM' };

/**
 * Assign percakapan ke agen tertentu / ambil alih / kembalikan ke Woo.
 * Agen tujuan WAJIB anggota aktif kantor (isAssignableMember) — divalidasi
 * server, bukan hanya dropdown UI. Assign ke agen = sedang ditangani
 * (status IN_PROGRESS, termasuk membuka kembali yang RESOLVED); kembali
 * ke Woo melepas assignee tanpa mengubah status.
 */
export async function assignConversation(
  client: InboxClient,
  args: {
    organizationId: string;
    conversationId: string;
    target: AssignTarget;
    actorId: string;
    actorName: string;
    /** false = sesi legacy: kolom Fase 3 tidak ada, jangan ditulis. */
    tenantFields?: boolean;
  },
): Promise<AssignResult> {
  const conv = await client.conversation.findFirst({
    where: { id: args.conversationId, organizationId: args.organizationId },
    include: { customer: { select: { name: true } } },
  });
  if (!conv) return { ok: false, error: 'NOT_FOUND' };

  if (args.target.kind === 'agent') {
    const member = await isAssignableMember(client, args.organizationId, args.target.userId);
    if (!member) return { ok: false, error: 'NOT_MEMBER' };
  }

  // Fase 3: assign ke tim — round-robin anggota eligible; belum ada
  // agen tersedia = antrean tim (assigneeId kosong, tampil jujur).
  if (args.target.kind === 'team') {
    const team = await (client as any).department?.findFirst({
      where: { id: args.target.teamId, organizationId: args.organizationId, isInboxTeam: true },
      select: { id: true, name: true },
    });
    if (!team) return { ok: false, error: 'NOT_TEAM' };
    await client.conversation.update({
      where: { id: conv.id },
      data: { assignedTo: 'TEAM', assigneeId: null, assignedTeamId: team.id, assignmentSource: 'TEAM' },
    });
    const { roundRobinAssign } = await import('./assignment');
    const rr = await roundRobinAssign(client as any, {
      organizationId: args.organizationId,
      conversationId: conv.id,
      teamId: team.id,
      source: 'TEAM',
    });
    const updated = await client.conversation.findFirst({
      where: { id: conv.id, organizationId: args.organizationId },
    });
    const assignee = pickUser(await resolveUsers(client, [updated.assigneeId]), updated.assigneeId);
    return {
      ok: true,
      conversation: { ...updated, customer: conv.customer, assignedTeam: { id: team.id, name: team.name } },
      assignee,
      systemBody: rr.assigned
        ? `${args.actorName} menugaskan percakapan ke tim ${team.name} (${rr.name}).`
        : `${args.actorName} menugaskan percakapan ke tim ${team.name} — belum ada agen tersedia.`,
    };
  }

  const updated = await client.conversation.update({
    where: { id: conv.id },
    data:
      args.target.kind === 'agent'
        ? { assignedTo: 'TEAM', assigneeId: args.target.userId, status: 'IN_PROGRESS', ...(args.tenantFields === false ? {} : { assignmentSource: 'MANUAL' }) }
        : { assignedTo: 'WOO', assigneeId: null, ...(args.tenantFields === false ? {} : { assignedTeamId: null, assignmentSource: null }) },
  });
  const assignee = pickUser(
    await resolveUsers(client, [updated.assigneeId]),
    updated.assigneeId,
  );
  const systemBody =
    args.target.kind === 'woo'
      ? 'Woo kembali menangani percakapan.'
      : args.target.userId === args.actorId
        ? `${args.actorName} mengambil alih percakapan.`
        : `${args.actorName} menugaskan percakapan ke ${assignee?.name ?? 'agen lain'}.`;
  return { ok: true, conversation: { ...updated, customer: conv.customer }, assignee, systemBody };
}

/** Parse snoozedUntil dari body PATCH: null = bangunkan, string ISO valid = tunda. */
export function parseSnoozedUntil(
  value: unknown,
): { ok: true; value: Date | null } | { ok: false } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || !value.trim()) return { ok: false };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { ok: false };
  return { ok: true, value: d };
}
