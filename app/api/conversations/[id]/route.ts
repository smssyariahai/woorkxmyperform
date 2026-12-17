import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { parseSnoozedUntil } from '@/lib/inbox/conversations';
import { attachmentUrl } from '@/lib/inbox/attachment';
import {
  isConversationPriority,
  isConversationStatus,
  PRIORITY_LABEL,
  STATUS_LABEL,
} from '@/lib/inbox/conversation-meta';

export const dynamic = 'force-dynamic';

/**
 * GET /api/conversations/:id — detail + pesan.
 * Fase 1 Inbox: ikut membawa priority, snoozedUntil, dan label
 * percakapan (kolom/tabel hanya ada di skema tenant; sesi legacy
 * menerima nilai default Normal/tanpa snooze/tanpa label).
 */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    const tenant = ctx.tenantCode ? await getTenantClientForCode(ctx.tenantCode) : null;
    const client: any = tenant ?? prisma;
    // Fase 0 native: paginasi cursor pesan. Tanpa parameter limit/cursor
    // perilaku web lama dipertahankan (500 pesan pertama urut naik).
    // Dengan ?limit=50[&cursor=...] diambil halaman TERBARU sebelum
    // cursor, dikembalikan urut naik + nextCursor untuk halaman lebih
    // lama (null bila habis). Cursor = base64url JSON {createdAt,id}.
    const url = new URL(req.url);
    const paginated = url.searchParams.has('limit') || url.searchParams.has('cursor');
    const limitRaw = Number(url.searchParams.get('limit') || 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
    let cursor: { createdAt: Date; id: string } | null = null;
    const cursorRaw = url.searchParams.get('cursor');
    if (cursorRaw) {
      try {
        const parsed = JSON.parse(Buffer.from(cursorRaw, 'base64url').toString('utf8'));
        const createdAt = new Date(parsed.createdAt);
        if (!parsed.id || Number.isNaN(createdAt.getTime())) throw new Error('cursor');
        cursor = { createdAt, id: String(parsed.id) };
      } catch {
        return apiErr('Cursor pesan tidak sah.', 400);
      }
    }
    const row = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: {
        customer: { include: { tags: { include: { tag: true } } } },
        channel: true,
        ...(paginated
          ? {}
          : {
              messages: {
                orderBy: { createdAt: 'asc' },
                take: 500,
              },
            }),
        ...(tenant ? { tags: { include: { tag: true } } } : {}),
      },
    });
    if (!row) return apiErr('Percakapan tidak ditemukan.', 404);
    let nextCursor: string | null = null;
    if (paginated) {
      const page = await client.conversationMessage.findMany({
        where: {
          conversationId: row.id,
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const hasMore = page.length > limit;
      const items = page.slice(0, limit).reverse();
      row.messages = items;
      if (hasMore && items.length > 0) {
        nextCursor = Buffer.from(
          JSON.stringify({ createdAt: items[0].createdAt, id: items[0].id }),
        ).toString('base64url');
      }
    }
    // Conversation TIDAK punya relasi `assignee` dan ConversationMessage
    // TIDAK punya relasi `sender` di tenant client — ambil dari mirror User
    // (Lapisan F).
    const userIds = [...new Set([row.assigneeId, ...row.messages.map((m: any) => m.senderId)].filter((id: any): id is string => !!id))];
    const users = userIds.length
      ? await client.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const byId = new Map(users.map((u: any) => [u.id, u]));
    const conv = {
      ...row,
      priority: row.priority ?? 'NORMAL',
      snoozedUntil: row.snoozedUntil ?? null,
      tags: (row.tags ?? []).map((t: any) => t.tag),
      assignee: row.assigneeId ? byId.get(row.assigneeId) ?? null : null,
      assignedTeamId: row.assignedTeamId ?? null,
      assignmentSource: row.assignmentSource ?? null,
      assignedTeam: null as { id: string; name: string } | null,
      // Fase 2 Inbox: URL lampiran terotorisasi dihitung server;
      // attachmentPath mentah tidak perlu ke klien.
      messages: row.messages.map((m: any) => {
        const { attachmentPath, ...rest } = m;
        return {
          ...rest,
          attachmentUrl: attachmentPath ? attachmentUrl(row.id, m.id) : null,
          sender: m.senderId ? byId.get(m.senderId) ?? null : null,
        };
      }),
    };

    if (tenant && row.assignedTeamId) {
      conv.assignedTeam = await client.department
        .findFirst({ where: { id: row.assignedTeamId, organizationId: ctx.organizationId }, select: { id: true, name: true } })
        .catch(() => null);
    }
    // tandai dibaca
    if (conv.customer.unreadCount > 0) {
      await client.customer.update({
        where: { id: conv.customerId },
        data: { unreadCount: 0 },
      });
    }

    // ratakan tags pelanggan: [{tag}] -> [{id,name,color}]
    const { tags, ...customerRest } = conv.customer as any;
    return apiOk({
      ...conv,
      nextCursor,
      customer: { ...customerRest, tags: (tags ?? []).map((t: any) => t.tag) },
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat percakapan.', 500);
  }
}

/**
 * PATCH /api/conversations/:id — ubah status / prioritas / snooze /
 * botEnabled. Prioritas + snooze hanya untuk kantor tenant (kolomnya
 * hanya ada di skema tenant).
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json().catch(() => ({}));
    const data: {
      status?: string;
      botEnabled?: boolean;
      priority?: string;
      snoozedUntil?: Date | null;
    } = {};

    if (body?.status !== undefined) {
      const status = String(body.status).toUpperCase();
      if (!isConversationStatus(status)) {
        return apiErr('Status tidak valid. Gunakan NEW, IN_PROGRESS, atau RESOLVED.', 422);
      }
      data.status = status;
    }
    if (body?.botEnabled !== undefined) {
      data.botEnabled = !!body.botEnabled;
    }
    if (body?.priority !== undefined) {
      const priority = String(body.priority).toUpperCase();
      if (!isConversationPriority(priority)) {
        return apiErr('Prioritas tidak valid. Gunakan LOW, NORMAL, HIGH, atau URGENT.', 422);
      }
      data.priority = priority;
    }
    if (body?.snoozedUntil !== undefined) {
      const parsed = parseSnoozedUntil(body.snoozedUntil);
      if (!parsed.ok) return apiErr('Waktu tunda tidak valid.', 422);
      data.snoozedUntil = parsed.value;
    }
    if (Object.keys(data).length === 0) return apiErr('Tidak ada perubahan.', 422);

    const needsTenant = data.priority !== undefined || data.snoozedUntil !== undefined;
    if (needsTenant && !ctx.tenantCode) {
      return apiErr('Prioritas dan tunda hanya tersedia untuk kantor tenant.', 400);
    }
    const client: any = ctx.tenantCode
      ? await getTenantClientForCode(ctx.tenantCode)
      : prisma;

    const conv = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true, status: true, botEnabled: true },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);

    // Fase 4: transisi status dicatat (event + resolvedAt) dan
    // transisi ke RESOLVED memicu CSAT WA bila kantor opt-in.
    let csat: { sent: boolean; reason?: string } | null = null;
    let updated: any;
    if (ctx.tenantCode && data.status) {
      const { status: _s, ...rest } = data as any;
      const { recordConversationStatus } = await import('@/lib/inbox/status');
      const transition = await recordConversationStatus(client, {
        organizationId: ctx.organizationId,
        conversationId: conv.id,
        toStatus: data.status,
        actorId: ctx.userId,
        source: 'MANUAL',
        extraData: rest,
      });
      updated = await client.conversation.findFirst({
        where: { id: conv.id, organizationId: ctx.organizationId },
      });
      if (transition?.changed && data.status === 'RESOLVED') {
        const { maybeSendCsat } = await import('@/lib/inbox/csat');
        csat = await maybeSendCsat(client, {
          organizationId: ctx.organizationId,
          conversationId: conv.id,
        }).catch(() => ({ sent: false, reason: 'error' }));
      }
    } else {
      updated = await client.conversation.update({ where: { id: conv.id }, data });
    }
    // Fase 3: perubahan status MANUAL memicu aturan STATUS_CHANGED
    // (aksi aturan sendiri tidak memicu — anti-loop). Tenant saja.
    if (ctx.tenantCode && data.status && data.status !== conv.status) {
      try {
        const { runAutomationRules } = await import('@/lib/inbox/automation');
        await runAutomationRules(client, {
          organizationId: ctx.organizationId,
          conversationId: conv.id,
          triggerType: 'STATUS_CHANGED',
          value: data.status,
          eventKey: `status:${conv.id}:${data.status}:${Date.now()}`,
        });
      } catch {}
    }

    const desc: string[] = [];
    if (data.status) desc.push(`status → ${STATUS_LABEL[data.status] ?? data.status}`);
    if (data.priority) desc.push(`prioritas → ${PRIORITY_LABEL[data.priority] ?? data.priority}`);
    if (data.snoozedUntil !== undefined) {
      desc.push(
        data.snoozedUntil
          ? `ditunda sampai ${data.snoozedUntil.toLocaleString('id-ID')}`
          : 'tunda dibatalkan',
      );
    }
    if (data.botEnabled !== undefined) desc.push(`bot ${data.botEnabled ? 'ON' : 'OFF'}`);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_CONVERSATION',
      module: 'INBOX',
      description: `Mengubah percakapan: ${desc.join(', ')}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    try {
      const { publishConversation } = await import('@/lib/realtime');
      publishConversation(ctx.organizationId, conv.id);
    } catch {}

    return apiOk({
      id: updated.id,
      status: updated.status,
      botEnabled: updated.botEnabled,
      priority: updated.priority ?? 'NORMAL',
      snoozedUntil: updated.snoozedUntil ?? null,
      ...(csat ? { csat } : {}),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e?.message === 'UNAUTHORIZED') return apiErr('Tidak diizinkan.', 403);
    return apiErr(e?.message || 'Gagal mengubah status.', 500);
  }
}

/** DELETE /api/conversations/:id — hapus 1 percakapan beserta pesannya */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const conv = await prisma.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { customer: { select: { name: true } } },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);

    await prisma.conversation.delete({ where: { id: conv.id } });

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELETE_CONVERSATION',
      module: 'INBOX',
      description: `Menghapus percakapan dengan ${conv.customer.name}`,
      ipAddress: getClientIp(req),
    }).catch(() => {});

    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e?.message === 'UNAUTHORIZED') return apiErr('Tidak diizinkan.', 403);
    return apiErr(e?.message || 'Gagal menghapus percakapan.', 500);
  }
}
