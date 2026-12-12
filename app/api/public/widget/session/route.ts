// POST /api/public/widget/session?site=<slug> — buat sesi pengunjung
// dari pre-chat form (Inbox Fase 5). Token mentah hanya dikembalikan
// sekali di respons ini; server menyimpan hash-nya. Respons sama
// persis apakah pre-chat cocok pelanggan lama atau tidak.
import {
  gateWidgetRequest,
  readWidgetJsonBody,
  widgetError,
  widgetGenericError,
  widgetJson,
  widgetOptions,
} from '@/lib/inbox/website-widget-http';
import {
  createWidgetSession,
  logWidgetAbuse,
  widgetRateLimiter,
  WIDGET_RATE_LIMITS,
} from '@/lib/inbox/website-widget';
import { validatePrechat } from '@/lib/inbox/website-widget-meta';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req: Request) {
  return widgetOptions(req);
}

export async function POST(req: Request) {
  const site = new URL(req.url).searchParams.get('site');
  const gated = await gateWidgetRequest(req, site);
  if (!gated) return widgetGenericError();
  const { ctx, origin, ipHash } = gated;

  const rl = widgetRateLimiter.check(
    `session:${ctx.organizationId}:${ipHash}`,
    WIDGET_RATE_LIMITS.sessionPerHour,
    60 * 60_000,
  );
  if (!rl.ok) {
    await logWidgetAbuse(ctx.client, { organizationId: ctx.organizationId, kind: 'rate-limit-session', ipHash });
    return widgetError('Terlalu banyak sesi dibuat. Coba lagi nanti.', origin, 429, {
      'Retry-After': String(rl.retryAfterSec),
    });
  }
  // Batas persisten (tahan restart): sesi per IP+tenant per jam dari DB.
  const recentSessions = await ctx.client.websiteVisitorSession
    .count({
      where: {
        organizationId: ctx.organizationId,
        ipHash,
        createdAt: { gt: new Date(Date.now() - 60 * 60_000) },
      },
    })
    .catch(() => 0);
  if (recentSessions >= WIDGET_RATE_LIMITS.sessionPerHour) {
    await logWidgetAbuse(ctx.client, { organizationId: ctx.organizationId, kind: 'rate-limit-session-db', ipHash });
    return widgetError('Terlalu banyak sesi dibuat. Coba lagi nanti.', origin, 429, {
      'Retry-After': '3600',
    });
  }

  const parsed = await readWidgetJsonBody(req);
  if (!parsed.ok) return widgetError(parsed.message, origin, parsed.status);
  const body = parsed.body;

  // Honeypot: field tersembunyi yang hanya diisi bot.
  if (typeof body.website === 'string' && body.website.trim()) {
    await logWidgetAbuse(ctx.client, { organizationId: ctx.organizationId, kind: 'honeypot', ipHash });
    return widgetError('Permintaan tidak valid.', origin, 400);
  }
  if (body.consent !== true) {
    return widgetError('Persetujuan wajib dicentang untuk memulai chat.', origin, 422);
  }

  const prechat = validatePrechat(ctx.settings, body);
  if (!prechat.ok) {
    return widgetError(prechat.message, origin, 422);
  }

  const created = await createWidgetSession(ctx.client, {
    organizationId: ctx.organizationId,
    settings: ctx.settings,
    prechat: prechat.value,
    origin,
    ipHash,
  });

  return widgetJson(
    { token: created.token, expiresAt: created.expiresAt.toISOString() },
    origin,
    201,
  );
}
