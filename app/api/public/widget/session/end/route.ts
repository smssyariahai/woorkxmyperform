// POST /api/public/widget/session/end?site=<slug> — pengunjung
// mengakhiri sesinya (token dicabut; riwayat Inbox tetap ada).
import {
  bearerToken,
  gateWidgetRequest,
  widgetGenericError,
  widgetJson,
  widgetOptions,
} from '@/lib/inbox/website-widget-http';
import { authenticateWidgetSession, endWidgetSession } from '@/lib/inbox/website-widget';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req: Request) {
  return widgetOptions(req);
}

export async function POST(req: Request) {
  const site = new URL(req.url).searchParams.get('site');
  const gated = await gateWidgetRequest(req, site);
  if (!gated) return widgetGenericError();
  const session = await authenticateWidgetSession(gated.ctx.client, {
    organizationId: gated.ctx.organizationId,
    token: bearerToken(req),
  });
  // Token tidak valid pun dijawab sukses generik (idempoten, tidak
  // membocorkan apakah token pernah ada).
  if (session) await endWidgetSession(gated.ctx.client, session.id);
  return widgetJson({ ended: true }, gated.origin);
}
