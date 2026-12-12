import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { buildConversationListWhere } from '@/lib/inbox/conversations';
import { isConversationPriority, isConversationStatus } from '@/lib/inbox/conversation-meta';
import { INBOX_CHANNELS, INBOX_LIST_FILTERS } from '@/lib/inbox/saved-views';

export const dynamic = 'force-dynamic';

/**
 * GET /api/conversations — daftar percakapan + filter.
 * Fase 1 Inbox: filter status (termasuk Ditunda/snooze), prioritas,
 * label percakapan, dan pencarian nama/telepon/ISI PESAN. Percakapan
 * yang sedang ditunda tersembunyi dari daftar aktif sampai waktunya
 * (query-based).
 * Fase 2 Inbox: filter kanal + agen (userId|'woo'|'team') tervalidasi,
 * dan pagination cursor (utang take:100 Fase 1): ?take=1..100
 * (default 100, perilaku lama) + ?cursor=<ISO lastMessageAt>|<id>
 * untuk halaman berikutnya; header X-Next-Cursor kosong bila habis.
 * Bentuk data array tidak berubah.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const filter = searchParams.get('filter') ?? 'all';
    const status = searchParams.get('status') ?? '';
    const channel = searchParams.get('channel') ?? '';
    const tagId = searchParams.get('tag') ?? '';
    const priority = searchParams.get('priority') ?? '';
    const assignee = searchParams.get('assignee') ?? '';
    if (!(INBOX_LIST_FILTERS as readonly string[]).includes(filter)) {
      return apiErr('Filter tidak valid.', 422);
    }
    if (status && !isConversationStatus(status)) {
      return apiErr('Status tidak valid. Gunakan NEW, IN_PROGRESS, atau RESOLVED.', 422);
    }
    if (priority && !isConversationPriority(priority)) {
      return apiErr('Prioritas tidak valid. Gunakan LOW, NORMAL, HIGH, atau URGENT.', 422);
    }
    if (channel && !(INBOX_CHANNELS as readonly string[]).includes(channel)) {
      return apiErr('Kanal tidak valid. Gunakan WHATSAPP, FACEBOOK, INSTAGRAM, atau WEBSITE.', 422);
    }
    if (assignee && assignee !== 'woo' && assignee !== 'team' && !/^[A-Za-z0-9_-]{1,64}$/.test(assignee)) {
      return apiErr('Agen tidak valid.', 422);
    }
    const takeRaw = Number(searchParams.get('take') ?? '100');
    const take = Number.isFinite(takeRaw) ? Math.min(100, Math.max(1, Math.floor(takeRaw))) : 100;
    const cursorRaw = searchParams.get('cursor') ?? '';
    let cursorWhere: Record<string, any> | null = null;
    if (cursorRaw) {
      const sep = cursorRaw.lastIndexOf('|');
      const atRaw = sep > 0 ? cursorRaw.slice(0, sep) : '';
      const cursorId = sep > 0 ? cursorRaw.slice(sep + 1) : '';
      if (!cursorId || (atRaw !== 'null' && Number.isNaN(new Date(atRaw).getTime()))) {
        return apiErr('Cursor pagination tidak valid.', 422);
      }
      // Urutan lastMessageAt desc nulls-last, id desc sebagai penentu seri.
      cursorWhere =
        atRaw === 'null'
          ? { lastMessageAt: null, id: { lt: cursorId } }
          : {
              OR: [
                { lastMessageAt: { lt: new Date(atRaw) } },
                { lastMessageAt: new Date(atRaw), id: { lt: cursorId } },
                { lastMessageAt: null },
              ],
            };
    }

    // Kolom priority/snoozedUntil + label percakapan hanya ada di skema
    // tenant; sesi legacy memakai proxy lama + nilai default.
    const tenant = ctx.tenantCode ? await getTenantClientForCode(ctx.tenantCode) : null;
    const client: any = tenant ?? prisma;
    const baseWhere = buildConversationListWhere({
      organizationId: ctx.organizationId,
      filter,
      status,
      channel,
      q,
      tagId,
      priority,
      assignee,
      tenantFields: !!tenant,
    });
    const where = cursorWhere
      ? { ...baseWhere, AND: [...(baseWhere.AND ?? []), cursorWhere] }
      : baseWhere;

    // Ambil take+1 untuk tahu masih ada halaman berikutnya.
    const rows = await client.conversation.findMany({
      where,
      include: {
        customer: {
          select: {
            id: true, name: true, phone: true, photoUrl: true, stage: true, unreadCount: true,
            business: true, interest: true, budget: true, score: true, nextFollowUp: true,
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        ...(tenant ? { tags: { include: { tag: true } } } : {}),
      },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: take + 1,
    });
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    const last = items[items.length - 1];
    const nextCursor = hasMore && last
      ? `${last.lastMessageAt ? new Date(last.lastMessageAt).toISOString() : 'null'}|${last.id}`
      : '';

    // Conversation TIDAK punya relasi `assignee` di tenant client
    // (Lapisan F: relasi ke User dihapus, userId hanya String) — ambil
    // nama assignee dari mirror User, seperti di [id]/route.ts.
    const assigneeIds = [...new Set(items.map((c: any) => c.assigneeId).filter((id: any): id is string => !!id))];
    const assignees = assigneeIds.length
      ? await client.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } })
      : [];
    const byId = new Map(assignees.map((u: any) => [u.id, u]));
    // Fase 3: nama tim antrean/assignment (Department.isInboxTeam).
    const teamIds = [...new Set(items.map((c: any) => c.assignedTeamId).filter((id: any): id is string => !!id))];
    const teams = tenant && teamIds.length
      ? await client.department.findMany({ where: { id: { in: teamIds }, organizationId: ctx.organizationId }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const teamById = new Map(teams.map((t: any) => [t.id, t]));

    // Total unread kantor (badge daftar) dihitung dari agregat pelanggan,
    // bukan dari halaman / hasil filter — dikirim via header agar bentuk
    // data array lama tidak berubah.
    const unreadAgg = await client.customer.aggregate({
      where: { organizationId: ctx.organizationId },
      _sum: { unreadCount: true },
    });
    const res = apiOk(
      items.map((c: any) => ({
        id: c.id,
        channelType: c.channelType,
        status: c.status,
        priority: c.priority ?? 'NORMAL',
        snoozedUntil: c.snoozedUntil ?? null,
        assignedTo: c.assignedTo,
        assignee: c.assigneeId ? (byId.get(c.assigneeId) ?? null) : null,
        assignedTeam: c.assignedTeamId ? (teamById.get(c.assignedTeamId) ?? null) : null,
        assignmentSource: c.assignmentSource ?? null,
        tags: (c.tags ?? []).map((t: any) => t.tag),
        lastMessageAt: c.lastMessageAt,
        customer: c.customer,
        lastMessage: c.messages[0] ?? null,
      }))
    );
    res.headers.set('X-Total-Unread', String(unreadAgg._sum.unreadCount ?? 0));
    res.headers.set('X-Next-Cursor', nextCursor);
    return res;
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat percakapan.', 500);
  }
}
