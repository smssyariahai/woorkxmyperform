// Helper HTTP endpoint publik widget (Inbox Fase 5): CORS ketat
// allowlist, error generik anti-enumerasi, batas ukuran/content-type.
// Dipakai route app/api/public/widget/* saja.
import { getClientIp } from '../audit';
import { isOriginAllowed } from './website-widget-meta';
import {
  hashIp,
  logWidgetAbuse,
  resolveWidgetTenant,
  type WidgetTenantContext,
} from './website-widget';

export const WIDGET_MAX_BODY_BYTES = 8192;

export function widgetCorsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
}

/** Error generik: slug tak dikenal / widget mati / origin ditolak sama persis. */
export function widgetGenericError(status = 404): Response {
  return Response.json(
    { success: false, message: 'Tidak ditemukan.' },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
  );
}

export function widgetJson(data: unknown, origin: string, status = 200): Response {
  return Response.json({ success: true, data }, { status, headers: widgetCorsHeaders(origin) });
}

export function widgetError(message: string, origin: string, status: number, extra?: Record<string, string>): Response {
  return Response.json(
    { success: false, message },
    { status, headers: { ...widgetCorsHeaders(origin), ...(extra ?? {}) } },
  );
}

export interface WidgetRequestContext {
  ctx: WidgetTenantContext;
  origin: string;
  ip: string;
  ipHash: string;
}

/**
 * Gerbang bersama semua endpoint publik widget:
 * slug valid + tenant aktif + widget AKTIF + Origin di allowlist.
 * Gagal di titik mana pun = null (route menjawab generik 404).
 * Origin ditolak untuk tenant yang widget-nya aktif dicatat ke log
 * abuse tenant itu (tanpa data sensitif).
 */
export async function gateWidgetRequest(
  req: Request,
  siteParam: string | null,
): Promise<WidgetRequestContext | null> {
  const origin = req.headers.get('origin');
  const ip = getClientIp(req);
  const ipHash = hashIp(ip);
  if (!siteParam) return null;
  const ctx = await resolveWidgetTenant(siteParam).catch(() => null);
  if (!ctx || !ctx.settings.enabled) return null;
  if (!isOriginAllowed(origin, ctx.allowedOrigins)) {
    await logWidgetAbuse(ctx.client, {
      organizationId: ctx.organizationId,
      kind: 'origin-rejected',
      ipHash,
      detail: origin ? origin.slice(0, 120) : 'no-origin',
    });
    return null;
  }
  return { ctx, origin: origin as string, ip, ipHash };
}

/** Preflight CORS: hanya origin allowlist tenant aktif yang dijawab. */
export async function widgetOptions(req: Request): Promise<Response> {
  const site = new URL(req.url).searchParams.get('site');
  const gated = await gateWidgetRequest(req, site);
  if (!gated) return widgetGenericError(404);
  return new Response(null, { status: 204, headers: widgetCorsHeaders(gated.origin) });
}

/** Baca body JSON dengan batas ukuran + content-type ketat. */
export async function readWidgetJsonBody(
  req: Request,
): Promise<{ ok: true; body: any } | { ok: false; status: number; message: string }> {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    return { ok: false, status: 415, message: 'Format tidak didukung.' };
  }
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > WIDGET_MAX_BODY_BYTES) {
    return { ok: false, status: 413, message: 'Permintaan terlalu besar.' };
  }
  const text = await req.text().catch(() => '');
  if (new TextEncoder().encode(text).length > WIDGET_MAX_BODY_BYTES) {
    return { ok: false, status: 413, message: 'Permintaan terlalu besar.' };
  }
  try {
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, status: 400, message: 'Permintaan tidak valid.' };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, status: 400, message: 'Permintaan tidak valid.' };
  }
}

export function bearerToken(req: Request): string | null {
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
