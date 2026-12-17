// Live chat widget website (Inbox Fase 5, 2026-12-11) — inti server:
// resolusi tenant dari slug publik, sesi pengunjung bertoken hash,
// kirim/ambil pesan, anti-abuse. Aturan murni di website-widget-meta.ts;
// route publik tipis di app/api/public/widget/*.
//
// Urutan orkestrasi pesan pengunjung = processIncomingMessage yang
// sama dengan WA/FB/IG: automation keyword -> AI Woo (opt-in widget)
// -> auto-responder jam kerja -> auto-assign round-robin. Balasan
// automation/AI/auto-responder tersimpan sebagai pesan WOO dan
// diambil pengunjung lewat polling (outbound WEBSITE memang tanpa
// pengiriman eksternal). Catatan internal (Note) dan pesan SYSTEM
// tidak pernah masuk daftar pesan pengunjung.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { masterPrisma } from '../tenant/master';
import { getTenantClientForCode } from '../tenant/resolver';
import { publishConversation, publishMessage } from '../realtime';
import { isWithinBusinessHours, settingsFromRow } from './business-hours-meta';
import { processIncomingMessage, type IncomingResult } from './incoming';
import {
  validatePrechat,
  widgetAllowedOrigins,
  widgetSettingsFromRow,
  WIDGET_SESSION_TTL_DAYS,
  type PrechatInput,
  type WebsiteWidgetSettingsValue,
} from './website-widget-meta';

export const WIDGET_CHANNEL_TYPE = 'WEBSITE';
/** Batas total pesan pengunjung per sesi (anti-spam jangka panjang). */
export const WIDGET_MAX_MESSAGES_PER_SESSION = 500;

export function hashWidgetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateWidgetToken(): string {
  return `ww_${randomBytes(32).toString('base64url')}`;
}

export function generateVisitorId(): string {
  return `web_${randomBytes(16).toString('base64url')}`;
}

/** Hash IP untuk rate-limit/log tanpa menyimpan IP mentah. */
export function hashIp(ip: string): string {
  return createHash('sha256').update(`woork-widget:${ip}`).digest('hex').slice(0, 32);
}

// ---------------------------------------------------------------------------
// Rate limiter jendela tetap in-memory (server tunggal staging/PC).
// Kunci selalu memuat tenant+IP/sesi. Batas buat-sesi juga ditegakkan
// dari DB (hitung sesi per ipHash) agar tahan restart.
// ---------------------------------------------------------------------------
export class FixedWindowRateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();

  check(key: string, limit: number, windowMs: number, nowMs: number = Date.now()): { ok: boolean; retryAfterSec: number } {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      this.buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      if (this.buckets.size > 10000) this.prune(nowMs);
      return { ok: true, retryAfterSec: 0 };
    }
    if (bucket.count >= limit) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000)) };
    }
    bucket.count += 1;
    return { ok: true, retryAfterSec: 0 };
  }

  private prune(nowMs: number) {
    for (const [k, v] of this.buckets) if (v.resetAt <= nowMs) this.buckets.delete(k);
  }

  reset() {
    this.buckets.clear();
  }
}

export const widgetRateLimiter = new FixedWindowRateLimiter();

export const WIDGET_RATE_LIMITS = {
  configPerMinute: 60,
  sessionPerHour: 5,
  sendPerMinutePerSession: 20,
  sendPerMinutePerIp: 60,
  pollPerMinutePerSession: 90,
} as const;

// ---------------------------------------------------------------------------
// Resolusi tenant + konteks widget
// ---------------------------------------------------------------------------
export interface WidgetTenantContext {
  client: any;
  organizationId: string;
  slug: string;
  settings: WebsiteWidgetSettingsValue;
  allowedOrigins: string[];
  /** Jam kerja InboxSettings: true = dalam jam / jam kerja mati. */
  online: boolean;
}

/**
 * Slug publik -> tenant AKTIF (master companySlug) -> Organization
 * mirror + setting widget. Semua kegagalan = null yang sama
 * (anti-enumerasi: slug tak dikenal / tenant nonaktif / org hilang
 * tidak bisa dibedakan dari luar).
 */
export async function resolveWidgetTenant(slugRaw: string): Promise<WidgetTenantContext | null> {
  const slug = String(slugRaw ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,61}$/.test(slug)) return null;
  const tenant = await masterPrisma.tenant
    .findFirst({
      where: { companySlug: { equals: slug, mode: 'insensitive' }, tenantStatus: 'ACTIVE' },
      select: { id: true, tenantCode: true },
    })
    .catch(() => null);
  if (!tenant) return null;
  let client: any;
  try {
    client = await getTenantClientForCode(tenant.tenantCode);
  } catch {
    return null;
  }
  // Organization mirror di-seed dengan id = Tenant.id (provisioning);
  // subdomain org bisa berbeda dari companySlug (data asli: slug
  // 'kayu-putih-c42fa4' vs subdomain 'kayuputih') atau kosong, jadi
  // JANGAN syaratkan subdomain == slug. Fallback subdomain untuk
  // tenant lama yang id org-nya berbeda.
  const org =
    (await client.organization
      .findFirst({ where: { id: tenant.id, isActive: true }, select: { id: true, subdomain: true } })
      .catch(() => null)) ??
    (await client.organization
      .findFirst({ where: { subdomain: slug, isActive: true }, select: { id: true, subdomain: true } })
      .catch(() => null));
  if (!org) return null;
  return getWidgetContext(client, org.id, slug, new Date(), org.subdomain ?? null);
}

export async function getWidgetContext(
  client: any,
  organizationId: string,
  slug: string,
  now: Date = new Date(),
  orgSubdomain?: string | null,
): Promise<WidgetTenantContext> {
  const [row, site, inboxRow] = await Promise.all([
    client.websiteWidgetSettings.findUnique({ where: { organizationId } }).catch(() => null),
    client.websiteSite
      .findUnique({ where: { organizationId }, select: { customDomain: true, isPublished: true } })
      .catch(() => null),
    client.inboxSettings.findUnique({ where: { organizationId } }).catch(() => null),
  ]);
  const settings = widgetSettingsFromRow(row);
  const hours = settingsFromRow(inboxRow);
  return {
    client,
    organizationId,
    slug,
    settings,
    allowedOrigins: widgetAllowedOrigins({
      slug,
      // Situs publik tenant hidup di <subdomain>.woork.id yang bisa
      // berbeda dari companySlug — keduanya domain tenant sendiri.
      extraSlugs: orgSubdomain && orgSubdomain !== slug ? [orgSubdomain] : [],
      customDomain: site?.customDomain ?? null,
      extraOrigins: settings.allowedOrigins,
    }),
    online: !hours.enabled || isWithinBusinessHours(hours, now),
  };
}

/** Konfigurasi publik untuk widget — hanya field tampilan/form. */
export function publicWidgetConfig(ctx: WidgetTenantContext) {
  const s = ctx.settings;
  return {
    title: s.title,
    greeting: s.greeting,
    color: s.color,
    position: s.position,
    nameMode: s.nameMode,
    phoneMode: s.phoneMode,
    emailMode: s.emailMode,
    privacyText: s.privacyText,
    online: ctx.online,
    offlineMessage: ctx.online ? null : s.offlineMessage,
  };
}

export async function logWidgetAbuse(
  client: any | null,
  args: { organizationId?: string | null; kind: string; ipHash?: string | null; detail?: string },
): Promise<void> {
  // Tanpa token mentah / isi pesan / data pre-chat.
  console.warn(`[widget] abuse kind=${args.kind} org=${args.organizationId ?? '-'} ipHash=${args.ipHash ?? '-'}`);
  if (!client) return;
  await client.websiteWidgetAbuseLog
    .create({
      data: {
        organizationId: args.organizationId ?? null,
        kind: args.kind.slice(0, 40),
        ipHash: args.ipHash ?? null,
        detail: args.detail ? args.detail.slice(0, 200) : null,
      },
    })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Sesi pengunjung
// ---------------------------------------------------------------------------
export interface CreatedWidgetSession {
  token: string;
  sessionId: string;
  conversationId: string;
  customerId: string;
  visitorId: string;
  expiresAt: Date;
  /** True bila pre-chat cocok pelanggan lama (tidak pernah dibocorkan ke pengunjung). */
  matchedExistingCustomer: boolean;
}

/**
 * Buat sesi: pelanggan + percakapan WEBSITE + token hash.
 * Aturan dedup eksplisit: telepon ternormalisasi dulu, lalu email
 * ternormalisasi, hanya di dalam organizationId yang sama. Cocok =
 * percakapan ditempel ke pelanggan itu TANPA menimpa nama/telepon/
 * email lama dan tanpa memberi tahu pengunjung; identitas ditandai
 * belum terverifikasi di metadata percakapan (pesan sistem internal
 * tidak dibuat — penanda di Customer.meta + source). Tidak cocok =
 * pelanggan baru channelIdentityType=WEBSITE, visitorId acak per
 * sesi — nama sama tidak pernah menggabungkan pengunjung berbeda.
 */
export async function createWidgetSession(
  client: any,
  args: {
    organizationId: string;
    settings: WebsiteWidgetSettingsValue;
    prechat: PrechatInput;
    origin?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<CreatedWidgetSession> {
  const now = args.now ?? new Date();
  const orgId = args.organizationId;
  const visitorId = generateVisitorId();
  const p = args.prechat;

  let customer: { id: string } | null = null;
  let matchedExistingCustomer = false;
  if (p.phoneNormalized) {
    customer = await client.customer.findFirst({
      where: { organizationId: orgId, phoneNormalized: p.phoneNormalized },
      select: { id: true },
    });
  }
  if (!customer && p.emailNormalized) {
    customer = await client.customer.findFirst({
      where: { organizationId: orgId, emailNormalized: p.emailNormalized },
      select: { id: true },
    });
  }
  if (customer) {
    matchedExistingCustomer = true;
    // K-25: klaim nomor/email pre-chat TIDAK terverifikasi — jangan
    // menulis apa pun ke data pelanggan lama (termasuk melengkapi
    // field kosong) berdasarkan klaim itu. Penanda untuk agen dibuat
    // sebagai pesan sistem internal di percakapan (di bawah).
  }
  if (!customer) {
    customer = (await client.customer.create({
      data: {
        organizationId: orgId,
        name: p.name ?? 'Pengunjung Website',
        phone: p.phone,
        email: p.email,
        phoneNormalized: p.phoneNormalized,
        emailNormalized: p.emailNormalized,
        channelIdentity: visitorId,
        channelIdentityType: WIDGET_CHANNEL_TYPE,
        source: WIDGET_CHANNEL_TYPE,
        stage: 'Baru',
        meta: JSON.stringify({ widget: { identityVerified: false, firstSeenAt: now.toISOString() } }),
      },
      select: { id: true },
    })) as { id: string };
  }

  const customerId = customer.id;
  let channel = await client.channel.findFirst({
    where: { organizationId: orgId, type: WIDGET_CHANNEL_TYPE },
    select: { id: true },
  });
  if (!channel) {
    channel = await client.channel.create({
      data: { organizationId: orgId, type: WIDGET_CHANNEL_TYPE, name: 'Website Chat', status: 'CONNECTED' },
      select: { id: true },
    });
  }

  const conversation = await client.conversation.create({
    data: {
      organizationId: orgId,
      customerId,
      channelId: channel.id,
      channelType: WIDGET_CHANNEL_TYPE,
      status: 'NEW',
      assignedTo: 'WOO',
      lastMessageAt: now,
    },
    select: { id: true },
  });
  // K-25: tandai identitas belum terverifikasi agar agen tidak
  // memperlakukan pengunjung sebagai pelanggan lama yang cocok.
  await client.conversationMessage.create({
    data: {
      conversationId: conversation.id,
      senderType: 'SYSTEM',
      body: matchedExistingCustomer
        ? '⚠️ Identitas pengunjung BELUM TERVERIFIKASI: nomor/email pre-chat cocok dengan pelanggan lama, tetapi belum dibuktikan milik pengunjung ini. Verifikasi dulu sebelum membagikan data pelanggan.'
        : 'ℹ️ Pengunjung website baru — identitas dari formulir pre-chat belum terverifikasi.',
    },
  }).catch(() => {});
  publishConversation(orgId, conversation.id);

  const token = generateWidgetToken();
  const expiresAt = new Date(now.getTime() + WIDGET_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  const session = await client.websiteVisitorSession.create({
    data: {
      organizationId: orgId,
      conversationId: conversation.id,
      customerId,
      visitorId,
      tokenHash: hashWidgetToken(token),
      origin: args.origin ?? null,
      ipHash: args.ipHash ?? null,
      expiresAt,
      lastSeenAt: now,
    },
    select: { id: true },
  });

  return {
    token,
    sessionId: session.id,
    conversationId: conversation.id,
    customerId,
    visitorId,
    expiresAt,
    matchedExistingCustomer,
  };
}

export interface AuthenticatedWidgetSession {
  id: string;
  organizationId: string;
  conversationId: string;
  customerId: string;
  visitorId: string;
  expiresAt: Date;
}

/**
 * Token -> sesi, hanya di dalam organizationId tenant ini. Token
 * tenant lain / palsu / kedaluwarsa / sudah diakhiri = null yang sama.
 * ID percakapan tidak pernah diterima dari pengunjung.
 */
export async function authenticateWidgetSession(
  client: any,
  args: { organizationId: string; token: string | null | undefined; now?: Date },
): Promise<AuthenticatedWidgetSession | null> {
  const token = typeof args.token === 'string' ? args.token.trim() : '';
  if (!/^ww_[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const now = args.now ?? new Date();
  const row = await client.websiteVisitorSession
    .findUnique({ where: { tokenHash: hashWidgetToken(token) } })
    .catch(() => null);
  if (!row) return null;
  // Perbandingan hash konstan-waktu sebagai lapis kedua.
  const a = Buffer.from(row.tokenHash);
  const b = Buffer.from(hashWidgetToken(token));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (row.organizationId !== args.organizationId) return null;
  if (row.endedAt) return null;
  if (row.expiresAt.getTime() <= now.getTime()) return null;
  return {
    id: row.id,
    organizationId: row.organizationId,
    conversationId: row.conversationId,
    customerId: row.customerId,
    visitorId: row.visitorId,
    expiresAt: row.expiresAt,
  };
}

export async function endWidgetSession(client: any, sessionId: string, now: Date = new Date()): Promise<void> {
  await client.websiteVisitorSession
    .update({ where: { id: sessionId }, data: { endedAt: now } })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Pesan dua arah
// ---------------------------------------------------------------------------
export interface WidgetMessageView {
  id: string;
  from: 'visitor' | 'agent';
  body: string;
  createdAt: string;
}

function toWidgetMessageView(m: any): WidgetMessageView {
  return {
    id: m.id,
    from: m.senderType === 'CUSTOMER' ? 'visitor' : 'agent',
    body: m.body?.trim() ? m.body : m.attachmentPath ? '[Lampiran dari agen]' : '',
    createdAt: new Date(m.createdAt).toISOString(),
  };
}

/**
 * Pesan yang boleh dilihat pengunjung: hanya percakapannya sendiri,
 * hanya CUSTOMER/AGENT/WOO. SYSTEM (eskalasi internal dsb.) dan
 * catatan internal (Note, tabel terpisah) tidak pernah keluar.
 */
export async function listWidgetMessages(
  client: any,
  args: { session: AuthenticatedWidgetSession; afterId?: string | null; limit?: number },
): Promise<WidgetMessageView[]> {
  const limit = Math.min(Math.max(args.limit ?? 100, 1), 100);
  let cursorWhere: any = {};
  if (args.afterId) {
    const anchor = await client.conversationMessage.findFirst({
      where: { id: args.afterId, conversationId: args.session.conversationId },
      select: { id: true, createdAt: true },
    });
    if (!anchor) return [];
    cursorWhere = {
      OR: [
        { createdAt: { gt: anchor.createdAt } },
        { createdAt: anchor.createdAt, id: { gt: anchor.id } },
      ],
    };
  }
  const rows = await client.conversationMessage.findMany({
    where: {
      conversationId: args.session.conversationId,
      senderType: { in: ['CUSTOMER', 'AGENT', 'WOO'] },
      ...cursorWhere,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { id: true, senderType: true, body: true, attachmentPath: true, createdAt: true },
  });
  await client.websiteVisitorSession
    .update({ where: { id: args.session.id }, data: { lastSeenAt: new Date() } })
    .catch(() => {});
  return rows.map(toWidgetMessageView);
}

export type SendWidgetMessageResult =
  | { ok: true; message: WidgetMessageView; duplicate: boolean; incoming: IncomingResult | null }
  | { ok: false; reason: 'session-message-cap' };

/**
 * Simpan pesan pengunjung + orkestrasi incoming yang sama dengan
 * kanal lain. Idempoten per clientMessageId (retry jaringan tidak
 * menggandakan pesan / tidak menjalankan automation dua kali).
 */
export async function sendWidgetMessage(
  client: any,
  args: {
    session: AuthenticatedWidgetSession;
    settings: WebsiteWidgetSettingsValue;
    text: string;
    clientMessageId?: string | null;
    customerName?: string | null;
    now?: Date;
    deps?: any;
  },
): Promise<SendWidgetMessageResult> {
  const now = args.now ?? new Date();
  const { session } = args;

  if (args.clientMessageId) {
    const dup = await client.conversationMessage.findFirst({
      where: {
        conversationId: session.conversationId,
        senderType: 'CUSTOMER',
        metadata: { contains: `"clientMessageId":"${args.clientMessageId}"` },
      },
      select: { id: true, senderType: true, body: true, attachmentPath: true, createdAt: true },
    });
    if (dup) return { ok: true, message: toWidgetMessageView(dup), duplicate: true, incoming: null };
  }

  const customerCount = await client.conversationMessage.count({
    where: { conversationId: session.conversationId, senderType: 'CUSTOMER' },
  });
  if (customerCount >= WIDGET_MAX_MESSAGES_PER_SESSION) {
    return { ok: false, reason: 'session-message-cap' };
  }

  const created = await client.conversationMessage.create({
    data: {
      conversationId: session.conversationId,
      senderType: 'CUSTOMER',
      body: args.text,
      metadata: JSON.stringify({
        via: 'website-widget',
        visitorId: session.visitorId,
        ...(args.clientMessageId ? { clientMessageId: args.clientMessageId } : {}),
      }),
    },
    select: { id: true, senderType: true, body: true, attachmentPath: true, createdAt: true },
  });

  const conv = await client.conversation.findFirst({
    where: { id: session.conversationId, organizationId: session.organizationId },
    select: { status: true },
  });
  await client.conversation.update({
    where: { id: session.conversationId },
    data: {
      lastMessageAt: now,
      // Pola WA/Meta: pesan baru membuka kembali yang RESOLVED.
      ...(conv?.status === 'RESOLVED' ? { status: 'NEW' } : {}),
    },
  });
  await client.customer
    .update({
      where: { id: session.customerId },
      data: { lastMessageAt: now, unreadCount: { increment: 1 } },
    })
    .catch(() => {});
  await client.websiteVisitorSession
    .update({ where: { id: session.id }, data: { lastSeenAt: now } })
    .catch(() => {});

  publishMessage(session.organizationId, {
    id: created.id,
    conversationId: session.conversationId,
    senderType: 'CUSTOMER',
    sender: args.customerName ? { name: args.customerName } : null,
    body: created.body,
    createdAt: now.toISOString(),
  });

  let incoming: IncomingResult | null = null;
  try {
    incoming = await processIncomingMessage(client, {
      organizationId: session.organizationId,
      conversationId: session.conversationId,
      channelType: WIDGET_CHANNEL_TYPE,
      text: args.text,
      messageId: created.id,
      customerMessageCount: customerCount + 1,
      websiteAiEnabled: args.settings.aiEnabled,
      deps: args.deps,
      now,
    });
  } catch {
    incoming = null; // orkestrasi gagal tidak menggagalkan pesan tersimpan
  }

  // Fase 0 native: Notification + push pesan masuk (fire-and-forget).
  void import('./notify-incoming')
    .then(({ notifyIncomingInboxMessage }) =>
      notifyIncomingInboxMessage({
        organizationId: session.organizationId,
        conversationId: session.conversationId,
        customerName: args.customerName ?? null,
        body: created.body,
      }),
    )
    .catch(() => {});
  return { ok: true, message: toWidgetMessageView(created), duplicate: false, incoming };
}

export { validatePrechat };
