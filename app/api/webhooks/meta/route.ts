import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyWebhook, verifyMetaWebhookSignature } from '@/lib/meta';
import { publishMessage, publishConversation } from '@/lib/realtime';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode, runWithTenant } from '@/lib/tenant/resolver';
import { findCustomerByChannelIdentity } from '@/lib/crm/identity';
import { getClientIpFromRequest } from '@/lib/client-ip';
import { hitRateLimit } from '@/lib/auth-rate-limit';

export const dynamic = 'force-dynamic';

/** GET /api/webhooks/meta — verifikasi webhook oleh Meta. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const challenge = verifyWebhook(
    q.get('hub.mode'),
    q.get('hub.verify_token'),
    q.get('hub.challenge')
  );
  if (challenge) return new NextResponse(challenge, { status: 200 });
  return new NextResponse('Forbidden', { status: 403 });
}

interface IncomingMsg {
  orgId: string;
  channelType: 'FACEBOOK' | 'INSTAGRAM';
  senderId: string;
  senderName: string | null;
  text: string;
  accountId: string;
  /** B-7: message.mid dari Meta — kunci dedupe retry webhook. */
  externalMessageId: string | null;
}

async function ingest(m: IncomingMsg) {
  const { orgId, channelType, senderId, senderName, text, accountId, externalMessageId } = m;
  if (!text.trim()) return;

  // B-7: retry webhook Meta mengirim event yang sama — pesan dengan
  // mid yang sudah tercatat dibuang SEBELUM efek samping apa pun
  // (unread, automation, AI, kredit).
  if (externalMessageId) {
    const dup = await (prisma as any).conversationMessage.findFirst({
      where: {
        externalMessageId,
        conversation: { organizationId: orgId },
      },
      select: { id: true },
    });
    if (dup) return;
  }

  // cocokkan akun channel (berdasarkan externalId Halaman/IG).
  // BERJALAN DALAM KONTEKS TENANT pemilik Page (lihat POST) — proxy
  // `prisma` di sini merute ke DB tenant itu, bukan legacy.
  const account = await prisma.channelAccount.findFirst({
    where: { organizationId: orgId, externalId: accountId, status: 'CONNECTED' },
  });
  if (!account) {
    console.warn(`[meta] ingest dibuang: akun ${channelType} ${accountId} tidak terhubung di org ${orgId}`);
    return;
  }

  // Cari / buat pelanggan: identitas Meta di channelIdentity
  // (Fase 3 CRM), BUKAN di phone. phone tetap NULL (jujur).
  // Fallback baris lama phone='meta:<id>' di helper.
  let customer = await findCustomerByChannelIdentity(
    prisma as any, orgId, channelType, senderId,
  );
  if (!customer) {
    customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        name: senderName || `Pengguna ${channelType === 'INSTAGRAM' ? 'IG' : 'FB'}`,
        phone: null,
        channelIdentity: senderId,
        channelIdentityType: channelType,
        source: channelType,
        stage: 'Baru',
      } as any,
      select: { id: true },
    });
  }

  const channel = await prisma.channel.findFirst({
    where: { organizationId: orgId, type: channelType },
    select: { id: true },
  });
  if (!channel) {
    console.warn(`[meta] ingest dibuang: channel ${channelType} tidak ada di org ${orgId}`);
    return;
  }

  // Status kanonis Fase 1 Inbox (NEW/IN_PROGRESS/RESOLVED): percakapan
  // baru masuk = NEW; pesan baru membuka kembali yang RESOLVED menjadi
  // NEW (pola WA di lib/wa/manager.ts); yang sedang Proses tetap Proses.
  let conv = await prisma.conversation.findFirst({
    where: { organizationId: orgId, customerId: customer.id, channelId: channel.id },
    orderBy: { lastMessageAt: 'desc' },
    select: { id: true, status: true, channelAccountId: true } as any,
  }) as { id: string; status: string; channelAccountId?: string | null } | null;
  if (!conv) {
    conv = await prisma.conversation.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        channelId: channel.id,
        channelType,
        // Fase 2 Inbox: akun asal (Halaman/IG ini) — balasan keluar
        // memakai token Page yang sama (PSID terikat per Halaman).
        channelAccountId: account.id,
        status: 'NEW',
        assignedTo: 'WOO',
        lastMessageAt: new Date(),
      } as any,
      select: { id: true, status: true },
    });
    publishConversation(orgId, conv.id);
  }

  let created;
  try {
    created = await prisma.conversationMessage.create({
      data: {
        conversationId: conv.id,
        senderType: 'CUSTOMER',
        body: text.trim().slice(0, 4000),
        ...(externalMessageId ? { externalMessageId } : {}),
      } as any,
    });
  } catch (e) {
    // B-7: balapan retry bersamaan — unique (conversationId,
    // externalMessageId) yang menang; yang kalah berhenti diam.
    if ((e as { code?: string })?.code === 'P2002') return;
    throw e;
  }
  const now = new Date();
  await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      lastMessageAt: now,
      ...(conv.status === 'RESOLVED' ? { status: 'NEW' } : {}),
      // Lengkapi akun asal percakapan lama (sebelum Fase 2).
      ...(!conv.channelAccountId ? { channelAccountId: account.id } : {}),
    } as any,
  });
  await prisma.customer.update({
    where: { id: customer.id },
    data: { lastMessageAt: now, unreadCount: { increment: 1 } },
  });
  publishMessage(orgId, {
    id: created.id,
    conversationId: conv.id,
    senderType: 'CUSTOMER',
    sender: senderName ? { name: senderName } : null,
    body: created.body,
    createdAt: now.toISOString(),
  });

  // Orkestrasi Fase 3 Inbox: automation -> AI Woo FB/IG (opt-in per
  // kanal) -> auto-responder jam kerja -> auto-assign round-robin.
  // Gagal tidak menggagalkan webhook.
  try {
    const { processIncomingMessage } = await import('@/lib/inbox/incoming');
    const customerMessageCount = await prisma.conversationMessage.count({
      where: { conversationId: conv.id, senderType: 'CUSTOMER' },
    });
    await processIncomingMessage(prisma as any, {
      organizationId: orgId,
      conversationId: conv.id,
      channelType,
      text,
      messageId: created.id,
      customerMessageCount,
    });
  } catch (e) {
    console.error('[meta] orkestrasi inbox gagal:', (e as Error).message);
  }
  // Fase 0 native: Notification + push pesan masuk (fire-and-forget).
  void import('@/lib/inbox/notify-incoming')
    .then(({ notifyIncomingInboxMessage }) =>
      notifyIncomingInboxMessage({
        organizationId: orgId,
        conversationId: conv.id,
        customerName: senderName,
        body: created.body,
      }),
    )
    .catch(() => {});
}

interface PageOwner {
  tenantCode: string;
  organizationId: string;
  channelType: 'FACEBOOK' | 'INSTAGRAM';
}

/**
 * Cari pemilik Page/IG berdasarkan externalId ChannelAccount.
 *
 * AKAR MASALAH (2026-12-08): handler lama mencari akun lewat proxy
 * `prisma` tanpa konteks tenant — proxy jatuh ke DB legacy (woork_saas),
 * sedangkan ChannelAccount tersimpan di DB TENANT → lookup selalu null
 * → pesan dibuang diam-diam. Perbaikan ini memakai pola yang sama
 * dengan `withOrgDb` di lib/wa/manager.ts (P1-5): resolve client tenant
 * dulu, baru jalankan query dalam konteks tenant itu.
 *
 * Pendekatan: daftar tenant ACTIVE dari master, resolve client tiap
 * tenant, cari ChannelAccount CONNECTED dengan externalId ini. Tanpa
 * migrasi — master tidak punya mirror ChannelAccount dan menambahkannya
 * butuh sinkronisasi di setiap connect/disconnect. Volume webhook Meta
 * rendah dan jumlah tenant kecil, jadi satu lookup kecil per tenant per
 * event masih murah; kegagalan resolve satu tenant tidak menggagalkan
 * tenant lain (pola yang sama dengan orphan sweep di
 * lib/agents/scheduler.ts).
 */
async function resolvePageOwner(pageId: string): Promise<PageOwner | null> {
  let tenants: Array<{ id: string; tenantCode: string }> = [];
  try {
    tenants = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      select: { id: true, tenantCode: true },
    });
  } catch (e) {
    console.error('[meta] webhook: daftar tenant tidak bisa dibaca —', (e as Error).message);
    return null;
  }
  for (const t of tenants) {
    try {
      const client = await getTenantClientForCode(t.tenantCode);
      const account = await client.channelAccount.findFirst({
        where: {
          externalId: pageId,
          status: 'CONNECTED',
          channel: { type: { in: ['FACEBOOK', 'INSTAGRAM'] } },
        },
        select: {
          organizationId: true,
          channel: { select: { type: true } },
        },
      });
      if (!account) continue;
      return {
        tenantCode: t.tenantCode,
        organizationId: account.organizationId,
        channelType: account.channel.type === 'INSTAGRAM' ? 'INSTAGRAM' : 'FACEBOOK',
      };
    } catch (e) {
      // Satu tenant rusak tidak boleh menggagalkan webhook tenant lain.
      console.warn(`[meta] webhook: resolve tenant ${t.tenantCode} gagal — ${String((e as Error)?.message ?? e).slice(0, 120)}`);
      continue;
    }
  }
  return null;
}

/**
 * POST /api/webhooks/meta — pesan masuk dari Facebook Page & Instagram.
 * Perlu didaftarkan di dashboard Meta App (produk Webhooks).
 */
export async function POST(req: Request) {
  // K-1: verifikasi X-Hub-Signature-256 atas RAW body sebelum parse —
  // tanpa ini siapa pun yang tahu Page ID (publik) bisa memalsukan
  // pesan pelanggan. Fail-closed: secret kosong pun ditolak (log
  // keras), bukan diterima diam-diam. Pastikan META_APP_SECRET terisi
  // di .env server sebelum deploy.
  const rawBody = await req.text();
  // Rem banjir per IP (signature di bawah tetap gerbang utama).
  const rl = await hitRateLimit('webhook-meta-ip', getClientIpFromRequest(req));
  if (!rl.allowed) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const sig = verifyMetaWebhookSignature(
    rawBody,
    req.headers.get('x-hub-signature-256'),
  );
  if (sig === 'unconfigured') {
    console.error(
      '[meta] webhook DITOLAK: META_APP_SECRET kosong — signature tidak bisa diverifikasi. Isi META_APP_SECRET di .env server lalu restart.',
    );
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (sig !== 'ok') {
    console.warn('[meta] webhook DITOLAK: signature X-Hub-Signature-256 tidak valid/hilang.');
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const body = JSON.parse(rawBody);
    if (body.object !== 'page' && body.object !== 'instagram') {
      return NextResponse.json({ ok: true });
    }
    for (const entry of body.entry || []) {
      const pageId = String(entry.id || '');
      if (!pageId) {
        console.warn('[meta] webhook: entry tanpa id dibuang');
        continue;
      }
      // Cari pemilik Halaman ini — di DB TENANT, bukan legacy.
      const owner = await resolvePageOwner(pageId);
      if (!owner) {
        console.warn(`[meta] webhook: Page/IG ${pageId} tidak terhubung ke tenant mana pun — event dibuang`);
        continue;
      }
      const isIg = body.object === 'instagram' || owner.channelType === 'INSTAGRAM';

      for (const messaging of entry.messaging || []) {
        // abaikan echo (pesan yang dikirim oleh Halaman sendiri)
        if (messaging.message?.is_echo) continue;
        const text: string =
          messaging.message?.text ||
          messaging.message?.attachments?.[0]?.payload?.text ||
          '';
        const senderId = String(messaging.sender?.id || '');
        if (!text.trim()) {
          console.warn(`[meta] webhook: pesan tanpa teks dari ${senderId || '?'} di Page ${pageId} dibuang`);
          continue;
        }
        if (!senderId) {
          console.warn(`[meta] webhook: pesan tanpa sender di Page ${pageId} dibuang`);
          continue;
        }
        // SELURUH ingest (Customer, Conversation, Message) jalan dalam
        // konteks tenant pemilik Page — bukan legacy.
        await runWithTenant(owner.tenantCode, () =>
          ingest({
            orgId: owner.organizationId,
            channelType: isIg ? 'INSTAGRAM' : 'FACEBOOK',
            senderId,
            senderName: null,
            text,
            accountId: pageId,
            externalMessageId:
              typeof messaging.message?.mid === 'string' && messaging.message.mid
                ? messaging.message.mid
                : null,
          })
        );
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    // B-7: JANGAN telan error sebagai {ok:true} — Meta harus retry.
    // Retry aman karena dedupe mid di ingest.
    console.error('[meta] webhook gagal:', (e as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
