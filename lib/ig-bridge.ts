import { timingSafeEqual } from 'crypto';
import { prisma } from './db';
import { masterPrisma } from './tenant/master';
import { getTenantClientForCode, runWithTenant } from './tenant/resolver';
import { publishMessage, publishConversation } from './realtime';

/**
 * Jembatan Instagram via skrip InPY (instagrapi, private API — TIDAK resmi).
 * Bridge Python (services/ig-bridge) berjalan di PC user, satu proses per
 * akun IG, dan berbicara ke rute /api/channels/instagram-bridge/* dengan
 * token rahasia bersama (IG_BRIDGE_TOKEN). Jalur Meta (lib/meta.ts,
 * lib/meta-instagram.ts) TIDAK disentuh.
 *
 * TEMUAN saat membangun ini: webhook Meta (app/api/webhooks/meta/route.ts)
 * memakai proxy `prisma` TANPA konteks tenant, sehingga tulisannya jatuh
 * ke database legacy (woork_saas), bukan ke DB tenant — pesan Meta yang
 * masuk kemungkinan tidak tampil di Inbox tenant. Rute bridge di sini
 * TIDAK meniru pola itu: tenant di-resolve eksplisit dari master
 * (organizationId = master Tenant id = Organization id tenant) lalu
 * semua tulis memakai runWithTenant, jadi DM bridge PASTI masuk DB
 * tenant dan tampil di Inbox. Perbaikan webhook Meta dicatat sebagai
 * pekerjaan terpisah, bukan bagian dari bridge ini.
 */

export function bridgeTokenConfigured(): boolean {
  return !!process.env.IG_BRIDGE_TOKEN;
}

/** Cek header `Authorization: Bearer <IG_BRIDGE_TOKEN>` (timing-safe). */
export function verifyBridgeToken(req: Request): boolean {
  const expected = process.env.IG_BRIDGE_TOKEN || '';
  if (!expected) return false;
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!got || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export interface BridgeTenant {
  tenantId: string;
  tenantCode: string;
}

/** Resolve organizationId (master Tenant id) -> kode tenant + cache client. */
export async function resolveBridgeTenant(organizationId: string): Promise<BridgeTenant> {
  const tenant = await masterPrisma.tenant.findUnique({
    where: { id: organizationId },
    select: { id: true, tenantCode: true, tenantStatus: true },
  });
  if (!tenant || tenant.tenantStatus !== 'ACTIVE') {
    throw new Error('Tenant tidak ditemukan atau tidak aktif.');
  }
  // Wajib dipanggil dulu supaya proxy `prisma` punya client tenant di cache
  // saat runWithTenant aktif (kalau tidak, proxy throw fail-closed).
  await getTenantClientForCode(tenant.tenantCode);
  return { tenantId: tenant.id, tenantCode: tenant.tenantCode };
}

export interface BridgeIncoming {
  organizationId: string;
  accountExternalId: string;
  threadId: string;
  messageId: string;
  senderIgId: string;
  senderUsername: string;
  text: string;
}

/**
 * Terima satu DM dari bridge — struktur SAMA dengan ingest webhook Meta
 * (Customer phone `meta:<id IG>` + Conversation channel INSTAGRAM + pesan
 * CUSTOMER + publish real-time) supaya tampil di Inbox yang sama.
 * Dedup lapis server via metadata igMessageId (bridge juga mendedup di
 * state.json). Kembalikan duplicate=true bila pesan sudah ada.
 */
export async function ingestBridgeMessage(
  m: BridgeIncoming
): Promise<{ conversationId: string; messageId: string; duplicate: boolean }> {
  const { tenantCode } = await resolveBridgeTenant(m.organizationId);
  return runWithTenant(tenantCode, async () => {
    const account = await prisma.channelAccount.findFirst({
      where: {
        organizationId: m.organizationId,
        externalId: m.accountExternalId,
        status: 'CONNECTED',
        credentials: { contains: '"source":"ig-bridge"' },
      },
      select: { id: true },
    });
    if (!account) throw new Error('Akun bridge Instagram tidak ditemukan / tidak terhubung.');

    let customer = await prisma.customer.findFirst({
      where: { organizationId: m.organizationId, phone: `meta:${m.senderIgId}` },
      select: { id: true },
    });
    if (!customer) {
      customer = await prisma.customer.create({
        data: {
          organizationId: m.organizationId,
          name: m.senderUsername || 'Pengguna IG',
          phone: `meta:${m.senderIgId}`,
          source: 'INSTAGRAM',
          stage: 'Baru',
        },
        select: { id: true },
      });
    }

    const channel = await prisma.channel.findFirst({
      where: { organizationId: m.organizationId, type: 'INSTAGRAM' },
      select: { id: true },
    });
    if (!channel) throw new Error('Channel Instagram tidak ditemukan.');

    let conv = await prisma.conversation.findFirst({
      where: {
        organizationId: m.organizationId,
        customerId: customer.id,
        channelId: channel.id,
        status: { not: 'CLOSED' },
      },
      select: { id: true },
    });
    if (!conv) {
      conv = await prisma.conversation.create({
        data: {
          organizationId: m.organizationId,
          customerId: customer.id,
          channelId: channel.id,
          channelType: 'INSTAGRAM',
          status: 'OPEN',
          assignedTo: 'WOO',
          lastMessageAt: new Date(),
        },
        select: { id: true },
      });
      publishConversation(m.organizationId, conv.id);
    }

    // Dedup: pesan IG yang sama (id) tidak ditulis dua kali.
    const existing = await prisma.conversationMessage.findFirst({
      where: {
        conversationId: conv.id,
        metadata: { contains: `"igMessageId":"${m.messageId}"` },
      },
      select: { id: true },
    });
    if (existing) {
      return { conversationId: conv.id, messageId: existing.id, duplicate: true };
    }

    const created = await prisma.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: 'CUSTOMER',
        body: m.text.trim().slice(0, 4000),
        metadata: JSON.stringify({
          igMessageId: m.messageId,
          igThreadId: m.threadId,
          source: 'ig-bridge',
        }),
      },
    });
    const now = new Date();
    await prisma.conversation.update({
      where: { id: conv.id },
      data: { lastMessageAt: now, status: 'OPEN' },
    });
    await prisma.customer.update({
      where: { id: customer.id },
      data: { lastMessageAt: now, unreadCount: { increment: 1 } },
    });
    publishMessage(m.organizationId, {
      id: created.id,
      conversationId: conv.id,
      senderType: 'CUSTOMER',
      sender: m.senderUsername ? { name: m.senderUsername } : null,
      body: created.body,
      createdAt: now.toISOString(),
    });
    return { conversationId: conv.id, messageId: created.id, duplicate: false };
  });
}

export interface QueuedReply {
  id: string;
  conversationId: string;
  igThreadId: string;
  igRecipientId: string;
  text: string;
  createdAt: string;
}

/** Tandai bridge masih hidup (dipanggil tiap polling outbox). */
export async function touchBridgeAccount(organizationId: string, accountExternalId: string) {
  const { tenantCode } = await resolveBridgeTenant(organizationId);
  await runWithTenant(tenantCode, () =>
    prisma.channelAccount
      .updateMany({
        where: {
          organizationId,
          externalId: accountExternalId,
          credentials: { contains: '"source":"ig-bridge"' },
        },
        data: { lastTestAt: new Date(), lastTestOk: true },
      })
      .catch(() => null)
  );
}

/**
 * Antrean balasan dari Inbox untuk satu akun bridge. Balasan masuk antrean
 * saat agen mengirim dari Inbox (metadata sentVia=instagram_bridge_queued,
 * ditulis rute /api/conversations/[id]/messages) — TANPA tabel baru.
 */
export async function listQueuedReplies(
  organizationId: string,
  accountExternalId: string
): Promise<QueuedReply[]> {
  const { tenantCode } = await resolveBridgeTenant(organizationId);
  return runWithTenant(tenantCode, async () => {
    const convs = await prisma.conversation.findMany({
      where: { organizationId, channelType: 'INSTAGRAM' },
      select: { id: true },
    });
    const convIds = convs.map((c) => c.id);
    if (!convIds.length) return [];
    const msgs = await prisma.conversationMessage.findMany({
      where: {
        conversationId: { in: convIds },
        AND: [
          { metadata: { contains: '"sentVia":"instagram_bridge_queued"' } },
          { metadata: { contains: `"igAccountExternalId":"${accountExternalId}"` } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    const out: QueuedReply[] = [];
    for (const msg of msgs) {
      try {
        const md = JSON.parse(msg.metadata || '{}');
        if (!md.igThreadId || !md.igRecipientId) continue;
        out.push({
          id: msg.id,
          conversationId: msg.conversationId,
          igThreadId: String(md.igThreadId),
          igRecipientId: String(md.igRecipientId),
          text: msg.body,
          createdAt: msg.createdAt instanceof Date ? msg.createdAt.toISOString() : String(msg.createdAt),
        });
      } catch {
        continue;
      }
    }
    return out;
  });
}

/** Ack dari bridge: tandai balasan terkirim / gagal (jujur, beserta error). */
export async function ackQueuedReply(
  organizationId: string,
  messageId: string,
  ok: boolean,
  error?: string | null
): Promise<boolean> {
  const { tenantCode } = await resolveBridgeTenant(organizationId);
  return runWithTenant(tenantCode, async () => {
    const msg = await prisma.conversationMessage.findUnique({
      where: { id: messageId },
      select: { id: true, metadata: true, conversation: { select: { organizationId: true } } },
    });
    if (!msg || msg.conversation.organizationId !== organizationId) return false;
    let md: Record<string, unknown> = {};
    try {
      md = JSON.parse(msg.metadata || '{}');
    } catch {
      md = {};
    }
    md.sentVia = ok ? 'instagram' : 'instagram_failed';
    if (!ok && error) md.error = String(error).slice(0, 500);
    if (ok) delete md.error;
    await prisma.conversationMessage.update({
      where: { id: messageId },
      data: { metadata: JSON.stringify(md) },
    });
    return true;
  });
}
