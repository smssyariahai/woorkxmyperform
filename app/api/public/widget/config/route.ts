// GET /api/public/widget/config?site=<slug> — konfigurasi publik
// widget (Inbox Fase 5). Slug tak dikenal / widget mati / origin di
// luar allowlist = 404 generik yang sama (anti-enumerasi).
import {
  gateWidgetRequest,
  widgetError,
  widgetGenericError,
  widgetJson,
  widgetOptions,
} from '@/lib/inbox/website-widget-http';
import {
  publicWidgetConfig,
  widgetRateLimiter,
  WIDGET_RATE_LIMITS,
} from '@/lib/inbox/website-widget';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req: Request) {
  return widgetOptions(req);
}

export async function GET(req: Request) {
  const site = new URL(req.url).searchParams.get('site');
  const gated = await gateWidgetRequest(req, site);
  if (!gated) return widgetGenericError();
  const rl = widgetRateLimiter.check(
    `config:${gated.ctx.organizationId}:${gated.ipHash}`,
    WIDGET_RATE_LIMITS.configPerMinute,
    60_000,
  );
  if (!rl.ok) {
    return widgetError('Terlalu banyak permintaan. Coba lagi sebentar lagi.', gated.origin, 429, {
      'Retry-After': String(rl.retryAfterSec),
    });
  }
  return widgetJson(publicWidgetConfig(gated.ctx), gated.origin);
}
