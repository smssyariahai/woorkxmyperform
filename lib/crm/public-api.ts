// Autentikasi + gerbang API publik CRM v1 (Fase 5, 2026-12-11).
//
// Model ancaman & penutupannya:
// - Tenant HANYA ditentukan key terverifikasi. tenantCode di dalam key
//   memilih DB tempat hash dicek; header/body tenant tidak pernah dibaca.
//   Key tenant A yang diarahkan ke tenant B gagal hash di DB B (401 sama).
// - Key salah/cabut/kedaluwarsa/tenant nonaktif/modul mati dibedakan
//   seperlunya: 401 generik untuk kredensial, 403 untuk scope/modul yang
//   memang milik key sah. Tanpa enumerasi tenant/key.
// - Rate limit berlapis in-memory (server tunggal, pola widget): per IP
//   pra-auth, per key, per key+IP, tulis lebih ketat. Body maks 32 KB,
//   content-type JSON ketat, pagination maks 100.
// - Setiap pemakaian/penolakan key sah dicatat CrmApiAccessLog (tanpa key
//   mentah, IP hanya hash) + lastUsedAt diperbarui terbatas (1x/menit).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getClientIp } from '../audit';
import { getSubscription, isModuleSubscribed } from '../subscription';
import { masterPrisma } from '../tenant/master';
import { getTenantClientForCode, runWithTenant } from '../tenant/resolver';
import { FixedWindowRateLimiter, hashIp } from '../inbox/website-widget';
import {
  apiKeyPrefix,
  parseApiKey,
  PUBLIC_API_LIMITS,
  scopesFromRow,
  type CrmApiScope,
} from './public-api-meta';

export const publicApiRateLimiter = new FixedWindowRateLimiter();

export function hashApiSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** Buat key baru: plaintext hanya dikembalikan sekali ke pemanggil. */
export function generateApiKey(tenantCode: string): { plaintext: string; keyPrefix: string; keyHash: string } {
  const keyId = randomBytes(9).toString('base64url'); // 12 karakter
  const secret = randomBytes(32).toString('base64url'); // 43 karakter, 256-bit
  return {
    plaintext: `wk1.${tenantCode}.${keyId}.${secret}`,
    keyPrefix: apiKeyPrefix(tenantCode, keyId),
    keyHash: hashApiSecret(secret),
  };
}

export interface PublicApiContext {
  client: any;
  organizationId: string;
  tenantCode: string;
  apiKeyId: string;
  apiKeyName: string;
  keyPrefix: string;
  scopes: CrmApiScope[];
  ipHash: string;
}

export function publicApiJson(data: unknown, status = 200, extra?: Record<string, string>): Response {
  return Response.json(
    { success: true, data },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(extra ?? {}) } },
  );
}

export function publicApiError(message: string, status: number, code?: string, extra?: Record<string, string>): Response {
  return Response.json(
    { success: false, message, ...(code ? { code } : {}) },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(extra ?? {}) } },
  );
}

const GENERIC_401 = () => publicApiError('Kunci API tidak valid.', 401, 'UNAUTHORIZED');

async function logAccess(
  client: any,
  ctx: { organizationId: string; apiKeyId: string | null; ipHash: string },
  req: Request,
  status: number,
  scope: string | null,
): Promise<void> {
  try {
    await client.crmApiAccessLog.create({
      data: {
        organizationId: ctx.organizationId,
        apiKeyId: ctx.apiKeyId,
        ipHash: ctx.ipHash,
        method: req.method,
        path: new URL(req.url).pathname.slice(0, 200),
        status,
        scope,
      },
    });
  } catch {
    /* log tidak boleh menggagalkan request */
  }
}

/**
 * Gerbang bersama endpoint /api/public/v1/*: rate-limit IP -> parse key
 * -> tenant AKTIF (master) -> hash cocok (timing-safe) -> belum
 * cabut/kedaluwarsa -> modul chat aktif dalam paket -> scope cukup ->
 * rate-limit key. Mengembalikan konteks atau Response error siap kirim.
 */
export async function authenticatePublicApi(
  req: Request,
  requiredScope: CrmApiScope,
): Promise<{ ok: true; ctx: PublicApiContext } | { ok: false; response: Response }> {
  const ip = getClientIp(req);
  const ipHash = hashIp(ip);
  const ipRl = publicApiRateLimiter.check(
    `pubapi:ip:${ipHash}`,
    PUBLIC_API_LIMITS.perIpPerMinute,
    60_000,
  );
  if (!ipRl.ok) {
    return {
      ok: false,
      response: publicApiError('Terlalu banyak permintaan. Coba lagi nanti.', 429, 'RATE_LIMITED', {
        'Retry-After': String(ipRl.retryAfterSec),
      }),
    };
  }
  const auth = req.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  const parsed = parseApiKey(m ? m[1] : null);
  if (!parsed) return { ok: false, response: GENERIC_401() };

  const tenant = await masterPrisma.tenant
    .findFirst({
      where: { tenantCode: parsed.tenantCode, tenantStatus: 'ACTIVE' },
      select: { id: true, tenantCode: true },
    })
    .catch(() => null);
  if (!tenant) return { ok: false, response: GENERIC_401() };

  let client: any;
  try {
    client = await getTenantClientForCode(tenant.tenantCode);
  } catch {
    return { ok: false, response: GENERIC_401() };
  }
  if (!client.crmApiKey) return { ok: false, response: GENERIC_401() };
  const key = await client.crmApiKey
    .findUnique({ where: { keyPrefix: parsed.keyPrefix } })
    .catch(() => null);
  if (!key) return { ok: false, response: GENERIC_401() };
  const expected = Buffer.from(String(key.keyHash), 'hex');
  const actual = Buffer.from(hashApiSecret(parsed.secret), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, response: GENERIC_401() };
  }
  // Hash cocok: mulai sini key terverifikasi; penolakan dicatat.
  const logCtx = { organizationId: key.organizationId, apiKeyId: key.id, ipHash };
  const deny = async (response: Response, status: number) => {
    await logAccess(client, logCtx, req, status, requiredScope);
    return { ok: false as const, response };
  };
  if (key.revokedAt || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) {
    return deny(GENERIC_401(), 401);
  }
  // Organization key wajib organisasi tenant ini (id org = id Tenant).
  const org = await client.organization
    .findFirst({ where: { id: key.organizationId, isActive: true }, select: { id: true } })
    .catch(() => null);
  if (!org || key.organizationId !== tenant.id) return deny(GENERIC_401(), 401);

  // Gerbang paket: modul chat (Inbox+CRM) harus aktif untuk tenant.
  const subscribed = await runWithTenant(tenant.tenantCode, async () => {
    const sub = await getSubscription(key.organizationId);
    return isModuleSubscribed(sub, 'chat');
  }).catch(() => false);
  if (!subscribed) {
    return deny(
      publicApiError('Modul CRM tidak aktif dalam langganan kantor ini.', 403, 'MODULE_INACTIVE'),
      403,
    );
  }

  const scopes = scopesFromRow(key.scopes);
  if (!scopes.includes(requiredScope)) {
    return deny(
      publicApiError('Kunci API tidak memiliki izin untuk tindakan ini.', 403, 'INSUFFICIENT_SCOPE'),
      403,
    );
  }

  const isWrite = requiredScope.endsWith(':write');
  const keyRl = publicApiRateLimiter.check(
    `pubapi:key:${key.id}`,
    isWrite ? PUBLIC_API_LIMITS.writePerKeyPerMinute : PUBLIC_API_LIMITS.perKeyPerMinute,
    60_000,
  );
  const keyIpRl = publicApiRateLimiter.check(
    `pubapi:keyip:${key.id}:${ipHash}`,
    PUBLIC_API_LIMITS.perKeyIpPerMinute,
    60_000,
  );
  if (!keyRl.ok || !keyIpRl.ok) {
    const retry = Math.max(keyRl.retryAfterSec, keyIpRl.retryAfterSec);
    return deny(
      publicApiError('Terlalu banyak permintaan. Coba lagi nanti.', 429, 'RATE_LIMITED', {
        'Retry-After': String(retry),
      }),
      429,
    );
  }

  // lastUsedAt: perbarui maks 1x/menit per key (hindari write tiap request).
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    void client.crmApiKey
      .update({ where: { id: key.id }, data: { lastUsedAt: new Date(), lastUsedIpHash: ipHash } })
      .catch(() => null);
  }

  return {
    ok: true,
    ctx: {
      client,
      organizationId: key.organizationId,
      tenantCode: tenant.tenantCode,
      apiKeyId: key.id,
      apiKeyName: key.name,
      keyPrefix: key.keyPrefix,
      scopes,
      ipHash,
    },
  };
}

/** Catat pemakaian sukses/gagal bisnis setelah auth (best-effort). */
export async function logPublicApiAccess(
  ctx: PublicApiContext,
  req: Request,
  status: number,
  scope: string,
): Promise<void> {
  await logAccess(ctx.client, ctx, req, status, scope);
}

/** Baca body JSON: content-type ketat + batas 32 KB (pola widget). */
export async function readPublicApiJsonBody(
  req: Request,
): Promise<{ ok: true; body: any } | { ok: false; response: Response }> {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    return { ok: false, response: publicApiError('Format tidak didukung. Gunakan application/json.', 415, 'UNSUPPORTED_MEDIA_TYPE') };
  }
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > PUBLIC_API_LIMITS.maxBodyBytes) {
    return { ok: false, response: publicApiError('Permintaan terlalu besar.', 413, 'PAYLOAD_TOO_LARGE') };
  }
  const text = await req.text().catch(() => '');
  if (new TextEncoder().encode(text).length > PUBLIC_API_LIMITS.maxBodyBytes) {
    return { ok: false, response: publicApiError('Permintaan terlalu besar.', 413, 'PAYLOAD_TOO_LARGE') };
  }
  try {
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, response: publicApiError('Permintaan tidak valid.', 400, 'INVALID_BODY') };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, response: publicApiError('Permintaan tidak valid.', 400, 'INVALID_BODY') };
  }
}

// ---------------------------------------------------------------------------
// Idempotency-Key untuk POST: retry body sama = respons tersimpan;
// kunci sama body beda = 409. Berlaku 24 jam per API key.
// ---------------------------------------------------------------------------
export function idempotencyKeyOf(req: Request): string | null {
  const raw = req.headers.get('idempotency-key');
  if (!raw) return null;
  const key = raw.trim();
  return /^[A-Za-z0-9._-]{8,128}$/.test(key) ? key : '__invalid__';
}

export async function findIdempotentResponse(
  ctx: PublicApiContext,
  idempotencyKey: string,
  body: unknown,
): Promise<{ hit: true; response: Response } | { hit: false; requestHash: string } | { conflict: true; response: Response }> {
  const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const row = await ctx.client.crmApiIdempotency
    .findUnique({ where: { apiKeyId_idempotencyKey: { apiKeyId: ctx.apiKeyId, idempotencyKey } } })
    .catch(() => null);
  if (!row || row.expiresAt.getTime() <= Date.now()) return { hit: false, requestHash };
  if (row.requestHash !== requestHash) {
    return {
      conflict: true,
      response: publicApiError(
        'Idempotency-Key sudah dipakai dengan isi permintaan berbeda.',
        409,
        'IDEMPOTENCY_CONFLICT',
      ),
    };
  }
  return { hit: true, response: publicApiJson(row.responseBody, row.responseStatus) };
}

export async function storeIdempotentResponse(
  ctx: PublicApiContext,
  idempotencyKey: string,
  requestHash: string,
  status: number,
  data: unknown,
): Promise<void> {
  await ctx.client.crmApiIdempotency
    .upsert({
      where: { apiKeyId_idempotencyKey: { apiKeyId: ctx.apiKeyId, idempotencyKey } },
      create: {
        organizationId: ctx.organizationId,
        apiKeyId: ctx.apiKeyId,
        idempotencyKey,
        requestHash,
        responseStatus: status,
        responseBody: data as any,
        expiresAt: new Date(Date.now() + 24 * 3600_000),
      },
      update: {
        requestHash,
        responseStatus: status,
        responseBody: data as any,
        expiresAt: new Date(Date.now() + 24 * 3600_000),
      },
    })
    .catch(() => null);
}
