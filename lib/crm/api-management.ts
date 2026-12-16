// Manajemen API key + webhook CRM (Fase 5) — permukaan admin internal.
// Izin: SETTINGS_MANAGE (admin kantor) + modul chat aktif dalam paket +
// sesi tenant (tabel hanya ada di DB tenant). Plaintext key/secret hanya
// dikembalikan sekali pada respons buat/rotasi; daftar hanya metadata.
import { requirePermission, type AuthContext } from '../auth-helpers';
import { audit, getClientIp } from '../audit';
import { getSubscription, isModuleSubscribed } from '../subscription';
import { getTenantClientForCode } from '../tenant/resolver';
import { apiErr } from '../utils';
import { generateApiKey } from './public-api';
import {
  parseScopes,
  parseWebhookEvents,
  validateWebhookUrl,
  WEBHOOK_LIMITS,
} from './public-api-meta';
import {
  encryptWebhookSecret,
  generateWebhookSecret,
  webhookSecretPrefix,
} from './webhooks';

export interface ApiManagementContext {
  ctx: AuthContext;
  client: any;
  organizationId: string;
  tenantCode: string;
}

export async function requireApiManagement(req?: Request): Promise<ApiManagementContext> {
  const ctx = await requirePermission('SETTINGS_MANAGE', req);
  if (!ctx.tenantCode) {
    throw apiErr('API & webhook CRM hanya tersedia untuk kantor tenant.', 403);
  }
  const sub = await getSubscription(ctx.organizationId, { tenantCode: ctx.tenantCode });
  if (!isModuleSubscribed(sub, 'chat')) {
    throw apiErr('Modul Chat (Inbox & CRM) tidak aktif dalam langganan kantor ini.', 403);
  }
  const client: any = await getTenantClientForCode(ctx.tenantCode);
  return { ctx, client, organizationId: ctx.organizationId, tenantCode: ctx.tenantCode };
}

function shapeKey(k: any) {
  return {
    id: k.id,
    name: k.name,
    keyPrefix: k.keyPrefix,
    scopes: k.scopes,
    expiresAt: k.expiresAt,
    revokedAt: k.revokedAt,
    lastUsedAt: k.lastUsedAt,
    createdAt: k.createdAt,
  };
}

export async function listApiKeys(m: ApiManagementContext) {
  const rows = await m.client.crmApiKey.findMany({
    where: { organizationId: m.organizationId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map(shapeKey);
}

export async function createApiKey(m: ApiManagementContext, req: Request, body: any) {
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
  if (!name) throw apiErr('Nama kunci API wajib diisi.', 422);
  const scopes = parseScopes(body?.scopes);
  if (!scopes) throw apiErr('Pilih minimal satu izin (scope) yang valid.', 422);
  let expiresAt: Date | null = null;
  if (body?.expiresAt) {
    expiresAt = new Date(body.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw apiErr('Tanggal kedaluwarsa harus di masa depan.', 422);
    }
  }
  const active = await m.client.crmApiKey.count({
    where: { organizationId: m.organizationId, revokedAt: null },
  });
  if (active >= WEBHOOK_LIMITS.maxApiKeysPerOrg) {
    throw apiErr(`Maksimal ${WEBHOOK_LIMITS.maxApiKeysPerOrg} kunci API aktif per kantor.`, 422);
  }
  const generated = generateApiKey(m.tenantCode);
  const row = await m.client.crmApiKey.create({
    data: {
      organizationId: m.organizationId,
      name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: scopes as any,
      createdById: m.ctx.userId,
      expiresAt,
    },
  });
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'CREATE_CRM_API_KEY',
    module: 'CRM',
    description: `Membuat kunci API "${name}" (${generated.keyPrefix}, scope: ${scopes.join(', ')})`,
    ipAddress: getClientIp(req),
  });
  // Plaintext HANYA di respons ini.
  return { ...shapeKey(row), apiKey: generated.plaintext };
}

export async function revokeApiKey(m: ApiManagementContext, req: Request, id: string) {
  const row = await m.client.crmApiKey.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!row) throw apiErr('Kunci API tidak ditemukan.', 404);
  if (row.revokedAt) return shapeKey(row);
  const updated = await m.client.crmApiKey.update({
    where: { id: row.id },
    data: { revokedAt: new Date() },
  });
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'REVOKE_CRM_API_KEY',
    module: 'CRM',
    description: `Mencabut kunci API "${row.name}" (${row.keyPrefix})`,
    ipAddress: getClientIp(req),
  });
  return shapeKey(updated);
}

/** Rotasi: cabut key lama + buat pengganti scope/nama sama, plaintext sekali. */
export async function rotateApiKey(m: ApiManagementContext, req: Request, id: string) {
  const row = await m.client.crmApiKey.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!row) throw apiErr('Kunci API tidak ditemukan.', 404);
  if (row.revokedAt) throw apiErr('Kunci API sudah dicabut; buat kunci baru.', 422);
  const generated = generateApiKey(m.tenantCode);
  const [, created] = await m.client.$transaction([
    m.client.crmApiKey.update({ where: { id: row.id }, data: { revokedAt: new Date() } }),
    m.client.crmApiKey.create({
      data: {
        organizationId: m.organizationId,
        name: row.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        scopes: row.scopes,
        createdById: m.ctx.userId,
        expiresAt: row.expiresAt,
      },
    }),
  ]);
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'ROTATE_CRM_API_KEY',
    module: 'CRM',
    description: `Merotasi kunci API "${row.name}" (${row.keyPrefix} -> ${generated.keyPrefix})`,
    ipAddress: getClientIp(req),
  });
  return { ...shapeKey(created), apiKey: generated.plaintext };
}

// ---------------------------------------------------------------------------
// Webhook subscription
// ---------------------------------------------------------------------------
function shapeSubscription(s: any) {
  return {
    id: s.id,
    name: s.name,
    url: s.url,
    events: s.events,
    secretPrefix: s.secretPrefix,
    isActive: s.isActive,
    failureCount: s.failureCount,
    disabledAt: s.disabledAt,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export async function listWebhookSubscriptions(m: ApiManagementContext) {
  const rows = await m.client.crmWebhookSubscription.findMany({
    where: { organizationId: m.organizationId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map(shapeSubscription);
}

export async function createWebhookSubscription(m: ApiManagementContext, req: Request, body: any) {
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
  if (!name) throw apiErr('Nama webhook wajib diisi.', 422);
  const urlCheck = validateWebhookUrl(body?.url);
  if (!urlCheck.ok) throw apiErr(urlCheck.error, 422);
  const events = parseWebhookEvents(body?.events);
  if (!events) throw apiErr('Pilih minimal satu peristiwa yang valid.', 422);
  const count = await m.client.crmWebhookSubscription.count({
    where: { organizationId: m.organizationId },
  });
  if (count >= WEBHOOK_LIMITS.maxSubscriptionsPerOrg) {
    throw apiErr(`Maksimal ${WEBHOOK_LIMITS.maxSubscriptionsPerOrg} webhook per kantor.`, 422);
  }
  const secret = generateWebhookSecret();
  const row = await m.client.crmWebhookSubscription.create({
    data: {
      organizationId: m.organizationId,
      name,
      url: urlCheck.url,
      events: events as any,
      secretEncrypted: encryptWebhookSecret(secret),
      secretPrefix: webhookSecretPrefix(secret),
      createdById: m.ctx.userId,
    },
  });
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'CREATE_CRM_WEBHOOK',
    module: 'CRM',
    description: `Membuat webhook "${name}" ke ${urlCheck.url} (${events.join(', ')})`,
    ipAddress: getClientIp(req),
  });
  // Secret plaintext HANYA di respons ini.
  return { ...shapeSubscription(row), secret };
}

export async function updateWebhookSubscription(
  m: ApiManagementContext,
  req: Request,
  id: string,
  body: any,
) {
  const row = await m.client.crmWebhookSubscription.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!row) throw apiErr('Webhook tidak ditemukan.', 404);
  const data: any = {};
  if (body?.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!name) throw apiErr('Nama webhook wajib diisi.', 422);
    data.name = name;
  }
  if (body?.url !== undefined) {
    const urlCheck = validateWebhookUrl(body.url);
    if (!urlCheck.ok) throw apiErr(urlCheck.error, 422);
    data.url = urlCheck.url;
  }
  if (body?.events !== undefined) {
    const events = parseWebhookEvents(body.events);
    if (!events) throw apiErr('Pilih minimal satu peristiwa yang valid.', 422);
    data.events = events;
  }
  let newSecret: string | null = null;
  if (body?.rotateSecret === true) {
    newSecret = generateWebhookSecret();
    data.secretEncrypted = encryptWebhookSecret(newSecret);
    data.secretPrefix = webhookSecretPrefix(newSecret);
  }
  if (body?.isActive !== undefined) {
    data.isActive = !!body.isActive;
    if (data.isActive) {
      // Aktifkan kembali: reset kegagalan beruntun.
      data.failureCount = 0;
      data.disabledAt = null;
    }
  }
  const updated = await m.client.crmWebhookSubscription.update({ where: { id: row.id }, data });
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'UPDATE_CRM_WEBHOOK',
    module: 'CRM',
    description: `Mengubah webhook "${row.name}"${newSecret ? ' (secret dirotasi)' : ''}${data.isActive !== undefined ? ` (aktif: ${data.isActive})` : ''}`,
    ipAddress: getClientIp(req),
  });
  return { ...shapeSubscription(updated), ...(newSecret ? { secret: newSecret } : {}) };
}

export async function deleteWebhookSubscription(m: ApiManagementContext, req: Request, id: string) {
  const row = await m.client.crmWebhookSubscription.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!row) throw apiErr('Webhook tidak ditemukan.', 404);
  await m.client.crmWebhookDelivery.deleteMany({ where: { subscriptionId: row.id } });
  await m.client.crmWebhookSubscription.delete({ where: { id: row.id } });
  await audit({
    organizationId: m.organizationId,
    userId: m.ctx.userId,
    action: 'DELETE_CRM_WEBHOOK',
    module: 'CRM',
    description: `Menghapus webhook "${row.name}" (${row.url})`,
    ipAddress: getClientIp(req),
  });
  return { deleted: true };
}

export async function listWebhookDeliveries(m: ApiManagementContext, limit = 50) {
  const rows = await m.client.crmWebhookDelivery.findMany({
    where: { organizationId: m.organizationId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 100),
  });
  const subs = await m.client.crmWebhookSubscription.findMany({
    where: { organizationId: m.organizationId },
    select: { id: true, name: true },
  });
  const nameById = new Map(subs.map((s: any) => [s.id, s.name]));
  return rows.map((d: any) => ({
    id: d.id,
    subscriptionId: d.subscriptionId,
    subscriptionName: nameById.get(d.subscriptionId) ?? '-',
    eventId: d.eventId,
    eventType: d.eventType,
    status: d.status,
    attempts: d.attempts,
    lastStatusCode: d.lastStatusCode,
    lastError: d.lastError,
    nextAttemptAt: d.nextAttemptAt,
    deliveredAt: d.deliveredAt,
    createdAt: d.createdAt,
  }));
}

export async function listApiAccessLog(m: ApiManagementContext, limit = 50) {
  const rows = await m.client.crmApiAccessLog.findMany({
    where: { organizationId: m.organizationId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 100),
  });
  return rows.map((r: any) => ({
    id: r.id,
    apiKeyId: r.apiKeyId,
    method: r.method,
    path: r.path,
    status: r.status,
    scope: r.scope,
    createdAt: r.createdAt,
  }));
}
