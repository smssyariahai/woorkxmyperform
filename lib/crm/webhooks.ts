// Webhook keluar CRM (Fase 5, 2026-12-11) — pengiriman aman:
// - Secret per subscription: plaintext tampil sekali, tersimpan
//   AES-256-GCM (lib/tenant/crypto.ts). Signature HMAC-SHA256 atas
//   "<timestamp>.<body>" di header X-Woork-Signature: t=<unix>,v1=<hex>
//   (pola Stripe; penerima menolak timestamp basi = anti-replay).
// - Anti-SSRF berlapis: URL HTTPS port 443 domain publik (meta), lalu
//   saat kirim SEMUA hasil DNS wajib IP publik dan koneksi di-PIN ke IP
//   tervalidasi itu (lookup kustom https.request, SNI tetap hostname) —
//   DNS rebinding/TOCTOU tidak bisa mengalihkan ke internal. Redirect
//   TIDAK diikuti (3xx = gagal). Timeout 5 dtk, body respons dibuang.
// - Retry backoff terbatas (6 percobaan), delivery log di DB, subscription
//   dinonaktifkan setelah 5 delivery DEAD beruntun. Kegagalan webhook
//   tidak pernah menggagalkan operasi bisnis utama (best-effort).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { decryptSecret, encryptSecret } from '../tenant/crypto';
import { masterPrisma } from '../tenant/master';
import { getTenantClientForCode } from '../tenant/resolver';
import {
  isPublicIp,
  validateWebhookUrl,
  WEBHOOK_LIMITS,
  type CrmWebhookEvent,
} from './public-api-meta';

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

export function encryptWebhookSecret(secret: string): string {
  return encryptSecret(secret);
}

export function webhookSecretPrefix(secret: string): string {
  return secret.slice(0, 12);
}

export function signWebhookPayload(secret: string, timestampSec: number, body: string): string {
  const mac = createHmac('sha256', secret).update(`${timestampSec}.${body}`).digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

/** Verifikasi signature (dipakai uji + contoh dokumentasi penerima). */
export function verifyWebhookSignature(
  secret: string,
  header: string,
  body: string,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec = 300,
): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m) return false;
  const ts = Number(m[1]);
  if (Math.abs(nowSec - ts) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(m[2], 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface WebhookTransportResult {
  statusCode: number;
}
export type WebhookTransport = (args: {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}) => Promise<WebhookTransportResult>;

/**
 * Transport produksi anti-SSRF. Melempar Error berpesan aman bila target
 * tidak publik. `resolveHost` dapat disuntik untuk uji (default DNS asli);
 * pinning tetap berlaku: lookup kustom hanya mengembalikan IP yang sudah
 * divalidasi publik, jadi koneksi tidak pernah ke IP lain.
 */
export function createPinnedHttpsTransport(
  resolveHost: (hostname: string) => Promise<Array<{ address: string; family: number }>> = defaultResolve,
): WebhookTransport {
  return async ({ url, body, headers, timeoutMs }) => {
    const checked = validateWebhookUrl(url);
    if (!checked.ok) throw new Error('URL webhook tidak diizinkan.');
    const u = new URL(checked.url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolveHost(host);
    if (addresses.length === 0) throw new Error('Host webhook tidak ter-resolve.');
    for (const a of addresses) {
      if (!isPublicIp(a.address)) {
        throw new Error('Host webhook me-resolve ke alamat non-publik; ditolak.');
      }
    }
    const pinned = addresses[0];
    return new Promise<WebhookTransportResult>((resolve, reject) => {
      const req = httpsRequest(
        {
          protocol: 'https:',
          hostname: host,
          port: 443,
          path: `${u.pathname}${u.search}`,
          method: 'POST',
          headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
          timeout: timeoutMs,
          servername: host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host) ? undefined : host,
          // Pin: abaikan DNS sistem, hanya IP tervalidasi di atas.
          lookup: (_h: string, _o: unknown, cb: (err: Error | null, address: string, family: number) => void) =>
            cb(null, pinned.address, pinned.family),
        } as any,
        (res) => {
          // Body respons tidak dibutuhkan; buang agar socket bebas.
          res.resume();
          res.on('end', () => resolve({ statusCode: res.statusCode ?? 0 }));
          res.on('error', () => resolve({ statusCode: res.statusCode ?? 0 }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('Webhook timeout.')));
      req.on('error', (e) => reject(new Error(safeTransportError(e))));
      req.end(body);
    });
  };
}

function defaultResolve(hostname: string): Promise<Array<{ address: string; family: number }>> {
  // Literal IP publik: tidak perlu DNS.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    return Promise.resolve([{ address: hostname, family: 4 }]);
  }
  if (hostname.includes(':')) return Promise.resolve([{ address: hostname, family: 6 }]);
  return new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) reject(new Error('Host webhook tidak ter-resolve.'));
      else resolve(addresses as Array<{ address: string; family: number }>);
    });
  });
}

function safeTransportError(e: Error): string {
  // Jangan bocorkan detail jaringan internal ke log/UI.
  const code = (e as any)?.code as string | undefined;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Host webhook tidak ter-resolve.';
  if (e.message === 'Webhook timeout.') return e.message;
  return 'Pengiriman webhook gagal (jaringan/TLS).';
}

export const pinnedHttpsTransport = createPinnedHttpsTransport();

// ---------------------------------------------------------------------------
// Emit + delivery
// ---------------------------------------------------------------------------

export interface CrmWebhookPayload {
  id: string;
  type: CrmWebhookEvent | 'webhook.test';
  createdAt: string;
  data: Record<string, unknown>;
}

function newEventId(): string {
  return `evt_${randomBytes(16).toString('base64url')}`;
}

/**
 * Catat delivery untuk semua subscription aktif yang berlangganan event
 * ini, lalu coba kirim segera (fire-and-forget). Best-effort total:
 * tidak pernah melempar ke operasi bisnis pemanggil.
 */
export async function emitCrmWebhookEvent(
  client: any,
  organizationId: string,
  type: CrmWebhookEvent,
  data: Record<string, unknown>,
  opts?: { transport?: WebhookTransport; now?: Date; awaitDelivery?: boolean },
): Promise<string[]> {
  try {
    if (!client?.crmWebhookSubscription) return [];
    const subs = await client.crmWebhookSubscription.findMany({
      where: { organizationId, isActive: true },
    });
    const matching = subs.filter((s: any) => Array.isArray(s.events) && s.events.includes(type));
    if (matching.length === 0) return [];
    const payload: CrmWebhookPayload = {
      id: newEventId(),
      type,
      createdAt: (opts?.now ?? new Date()).toISOString(),
      data,
    };
    const deliveryIds: string[] = [];
    for (const sub of matching) {
      const row = await client.crmWebhookDelivery
        .create({
          data: {
            organizationId,
            subscriptionId: sub.id,
            eventId: payload.id,
            eventType: type,
            payload: payload as any,
            status: 'PENDING',
            nextAttemptAt: opts?.now ?? new Date(),
          },
        })
        .catch(() => null);
      if (row) deliveryIds.push(row.id);
    }
    const attempts = deliveryIds.map((id) =>
      attemptWebhookDelivery(client, id, { transport: opts?.transport, now: opts?.now }).catch(() => null),
    );
    if (opts?.awaitDelivery) await Promise.all(attempts);
    else void Promise.all(attempts);
    return deliveryIds;
  } catch {
    return [];
  }
}

/** Emit dari route internal yang hanya punya tenantCode (best-effort). */
export async function emitCrmWebhookForTenant(
  tenantCode: string | undefined | null,
  organizationId: string,
  type: CrmWebhookEvent,
  data: Record<string, unknown>,
): Promise<void> {
  if (!tenantCode) return;
  try {
    const client: any = await getTenantClientForCode(tenantCode);
    await emitCrmWebhookEvent(client, organizationId, type, data);
  } catch {
    /* webhook tidak boleh menggagalkan operasi utama */
  }
}

/**
 * Satu percobaan pengiriman delivery PENDING/FAILED yang jatuh tempo.
 * Klaim atomik via updateMany status+attempts agar drain + emit bersamaan
 * tidak dobel kirim. Mengembalikan status akhir percobaan ini.
 */
export async function attemptWebhookDelivery(
  client: any,
  deliveryId: string,
  opts?: { transport?: WebhookTransport; now?: Date },
): Promise<string> {
  const now = opts?.now ?? new Date();
  const delivery = await client.crmWebhookDelivery.findUnique({ where: { id: deliveryId } });
  if (!delivery || delivery.status === 'SUCCESS' || delivery.status === 'DEAD') {
    return delivery?.status ?? 'MISSING';
  }
  const claimed = await client.crmWebhookDelivery.updateMany({
    where: { id: deliveryId, attempts: delivery.attempts, status: { in: ['PENDING', 'FAILED'] } },
    data: { attempts: delivery.attempts + 1 },
  });
  if (claimed.count === 0) return 'CLAIMED_BY_OTHER';
  const attemptNo = delivery.attempts + 1;

  const sub = await client.crmWebhookSubscription.findUnique({
    where: { id: delivery.subscriptionId },
  });
  const fail = async (message: string, statusCode: number | null) => {
    if (attemptNo >= WEBHOOK_LIMITS.maxAttempts) {
      await client.crmWebhookDelivery.update({
        where: { id: deliveryId },
        data: { status: 'DEAD', nextAttemptAt: null, lastStatusCode: statusCode, lastError: message },
      });
      if (sub) {
        const failures = (sub.failureCount ?? 0) + 1;
        await client.crmWebhookSubscription
          .update({
            where: { id: sub.id },
            data: {
              failureCount: failures,
              ...(failures >= WEBHOOK_LIMITS.disableAfterDead
                ? { isActive: false, disabledAt: now }
                : {}),
            },
          })
          .catch(() => null);
      }
      return 'DEAD';
    }
    const delaySec = WEBHOOK_LIMITS.retryDelaysSec[Math.min(attemptNo - 1, WEBHOOK_LIMITS.retryDelaysSec.length - 1)];
    await client.crmWebhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'FAILED',
        nextAttemptAt: new Date(now.getTime() + delaySec * 1000),
        lastStatusCode: statusCode,
        lastError: message,
      },
    });
    return 'FAILED';
  };

  if (!sub || !sub.isActive) return fail('Subscription tidak aktif.', null);

  let secret: string;
  try {
    secret = decryptSecret(sub.secretEncrypted);
  } catch {
    return fail('Secret webhook tidak bisa didekripsi.', null);
  }
  const body = JSON.stringify(delivery.payload);
  const ts = Math.floor(now.getTime() / 1000);
  const transport = opts?.transport ?? pinnedHttpsTransport;
  let statusCode: number;
  try {
    const res = await transport({
      url: sub.url,
      body,
      timeoutMs: WEBHOOK_LIMITS.timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WOORK-Webhook/1.0',
        'X-Woork-Event-Id': delivery.eventId,
        'X-Woork-Event-Type': delivery.eventType,
        'X-Woork-Signature': signWebhookPayload(secret, ts, body),
      },
    });
    statusCode = res.statusCode;
  } catch (e: any) {
    return fail(String(e?.message ?? 'Pengiriman gagal.').slice(0, 200), null);
  }
  if (statusCode >= 200 && statusCode < 300) {
    await client.crmWebhookDelivery.update({
      where: { id: deliveryId },
      data: { status: 'SUCCESS', deliveredAt: now, nextAttemptAt: null, lastStatusCode: statusCode, lastError: null },
    });
    if (sub.failureCount > 0) {
      await client.crmWebhookSubscription
        .update({ where: { id: sub.id }, data: { failureCount: 0 } })
        .catch(() => null);
    }
    return 'SUCCESS';
  }
  // 3xx tidak diikuti (anti-redirect-SSRF); 4xx/5xx = gagal + retry.
  return fail(
    statusCode >= 300 && statusCode < 400
      ? 'Penerima membalas redirect; redirect tidak diikuti.'
      : `Penerima membalas HTTP ${statusCode}.`,
    statusCode,
  );
}

/** Kirim peristiwa uji ke satu subscription (tombol "Kirim uji" UI). */
export async function sendTestWebhook(
  client: any,
  organizationId: string,
  subscriptionId: string,
  opts?: { transport?: WebhookTransport; now?: Date },
): Promise<{ deliveryId: string; status: string } | null> {
  const sub = await client.crmWebhookSubscription.findFirst({
    where: { id: subscriptionId, organizationId },
  });
  if (!sub) return null;
  const now = opts?.now ?? new Date();
  const payload: CrmWebhookPayload = {
    id: newEventId(),
    type: 'webhook.test',
    createdAt: now.toISOString(),
    data: { message: 'Peristiwa uji webhook WOORK.' },
  };
  const row = await client.crmWebhookDelivery.create({
    data: {
      organizationId,
      subscriptionId: sub.id,
      eventId: payload.id,
      eventType: 'webhook.test',
      payload: payload as any,
      status: 'PENDING',
      nextAttemptAt: now,
    },
  });
  const status = await attemptWebhookDelivery(client, row.id, opts);
  return { deliveryId: row.id, status };
}

/**
 * Drain delivery jatuh tempo di semua tenant aktif (interval server
 * instrumentation.ts). Sekuensial + terbatas agar tidak membebani pool
 * koneksi Postgres (pelajaran koneksi habis 2026-12-11).
 */
export async function drainDueWebhookDeliveries(
  now: Date = new Date(),
  maxPerTenant = 20,
): Promise<{ tenants: number; attempted: number }> {
  let tenants = 0;
  let attempted = 0;
  const rows = await masterPrisma.tenant
    .findMany({ where: { tenantStatus: 'ACTIVE' }, select: { tenantCode: true } })
    .catch(() => [] as Array<{ tenantCode: string }>);
  for (const t of rows) {
    try {
      const client: any = await getTenantClientForCode(t.tenantCode);
      if (!client.crmWebhookDelivery) continue;
      const due = await client.crmWebhookDelivery.findMany({
        where: { status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
        orderBy: { nextAttemptAt: 'asc' },
        take: maxPerTenant,
        select: { id: true },
      });
      if (due.length > 0) tenants++;
      for (const d of due) {
        attempted++;
        await attemptWebhookDelivery(client, d.id, { now }).catch(() => null);
      }
    } catch {
      /* satu tenant gagal tidak menghentikan tenant lain */
    }
  }
  return { tenants, attempted };
}
