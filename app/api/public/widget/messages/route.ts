// GET/POST /api/public/widget/messages?site=<slug> — pesan dua arah
// pengunjung (Inbox Fase 5). Identitas HANYA dari token sesi
// (Authorization: Bearer); ID percakapan tidak pernah diterima dari
// pengunjung. GET = polling pesan baru (cursor after=<id pesan
// terakhir yang dilihat>, divalidasi milik percakapan sesi ini).
// Lampiran pengunjung tidak disediakan fase ini.
import {
  bearerToken,
  gateWidgetRequest,
  readWidgetJsonBody,
  widgetError,
  widgetGenericError,
  widgetJson,
  widgetOptions,
} from '@/lib/inbox/website-widget-http';
import {
  authenticateWidgetSession,
  listWidgetMessages,
  logWidgetAbuse,
  sendWidgetMessage,
  widgetRateLimiter,
  WIDGET_RATE_LIMITS,
  type AuthenticatedWidgetSession,
  type WidgetTenantContext,
} from '@/lib/inbox/website-widget';
import { validateVisitorMessage } from '@/lib/inbox/website-widget-meta';
import { runWithTenant } from '@/lib/tenant/resolver';
import { masterPrisma } from '@/lib/tenant/master';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req: Request) {
  return widgetOptions(req);
}

async function authSession(
  req: Request,
  ctx: WidgetTenantContext,
): Promise<AuthenticatedWidgetSession | null> {
  return authenticateWidgetSession(ctx.client, {
    organizationId: ctx.organizationId,
    token: bearerToken(req),
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const gated = await gateWidgetRequest(req, url.searchParams.get('site'));
  if (!gated) return widgetGenericError();
  const session = await authSession(req, gated.ctx);
  if (!session) return widgetError('Sesi tidak valid.', gated.origin, 401);
  const rl = widgetRateLimiter.check(
    `poll:${session.id}`,
    WIDGET_RATE_LIMITS.pollPerMinutePerSession,
    60_000,
  );
  if (!rl.ok) {
    return widgetError('Terlalu banyak permintaan. Coba lagi sebentar lagi.', gated.origin, 429, {
      'Retry-After': String(rl.retryAfterSec),
    });
  }
  const after = url.searchParams.get('after');
  const messages = await listWidgetMessages(gated.ctx.client, {
    session,
    afterId: after && /^[a-zA-Z0-9_-]{10,64}$/.test(after) ? after : null,
  });
  return widgetJson({ messages }, gated.origin);
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const gated = await gateWidgetRequest(req, url.searchParams.get('site'));
  if (!gated) return widgetGenericError();
  const { ctx, origin, ipHash } = gated;
  const session = await authSession(req, ctx);
  if (!session) return widgetError('Sesi tidak valid.', origin, 401);

  const rlSession = widgetRateLimiter.check(
    `send:${session.id}`,
    WIDGET_RATE_LIMITS.sendPerMinutePerSession,
    60_000,
  );
  const rlIp = widgetRateLimiter.check(
    `send-ip:${ctx.organizationId}:${ipHash}`,
    WIDGET_RATE_LIMITS.sendPerMinutePerIp,
    60_000,
  );
  if (!rlSession.ok || !rlIp.ok) {
    await logWidgetAbuse(ctx.client, { organizationId: ctx.organizationId, kind: 'rate-limit-send', ipHash });
    return widgetError('Terlalu cepat mengirim pesan. Tunggu sebentar ya.', origin, 429, {
      'Retry-After': String(Math.max(rlSession.retryAfterSec, rlIp.retryAfterSec)),
    });
  }

  const parsed = await readWidgetJsonBody(req);
  if (!parsed.ok) return widgetError(parsed.message, origin, parsed.status);
  const validated = validateVisitorMessage(parsed.body);
  if (!validated.ok) return widgetError(validated.message, origin, 422);

  const customer = await ctx.client.customer
    .findUnique({ where: { id: session.customerId }, select: { name: true } })
    .catch(() => null);

  // Orkestrasi incoming (automation/AI/auto-responder/auto-assign)
  // memakai proxy prisma untuk gerbang kredit AI — wajib konteks tenant.
  const tenant = await masterPrisma.tenant
    .findFirst({
      where: { companySlug: { equals: ctx.slug, mode: 'insensitive' }, tenantStatus: 'ACTIVE' },
      select: { tenantCode: true },
    })
    .catch(() => null);
  const send = () =>
    sendWidgetMessage(ctx.client, {
      session,
      settings: ctx.settings,
      text: validated.text,
      clientMessageId: validated.clientMessageId,
      customerName: customer?.name ?? null,
    });
  const result = tenant ? await runWithTenant(tenant.tenantCode, send) : await send();

  if (!result.ok) {
    return widgetError(
      'Batas pesan sesi ini tercapai. Akhiri sesi dan mulai chat baru bila masih perlu bantuan.',
      origin,
      429,
    );
  }
  return widgetJson({ message: result.message }, origin, result.duplicate ? 200 : 201);
}
