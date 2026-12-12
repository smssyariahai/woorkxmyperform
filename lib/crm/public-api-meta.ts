// Aturan murni API publik + webhook CRM (Fase 5, 2026-12-11).
// Tanpa I/O: scope, format API key, peristiwa webhook, validasi URL
// webhook (lapis pertama anti-SSRF), klasifikasi IP publik, signature.
// Sisi server (auth, DB, pengiriman) di public-api.ts + webhooks.ts.

export const CRM_API_SCOPES = [
  'customers:read',
  'customers:write',
  'leads:read',
  'leads:write',
  'deals:read',
  'deals:write',
] as const;
export type CrmApiScope = (typeof CRM_API_SCOPES)[number];

export const CRM_API_SCOPE_LABELS: Record<CrmApiScope, string> = {
  'customers:read': 'Baca pelanggan',
  'customers:write': 'Tulis pelanggan',
  'leads:read': 'Baca lead',
  'leads:write': 'Tulis lead',
  'deals:read': 'Baca deal',
  'deals:write': 'Tulis deal',
};

/** Scope valid dari input bebas; null bila ada yang tak dikenal/kosong. */
export function parseScopes(input: unknown): CrmApiScope[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const out: CrmApiScope[] = [];
  for (const s of input) {
    if (typeof s !== 'string' || !(CRM_API_SCOPES as readonly string[]).includes(s)) return null;
    if (!out.includes(s as CrmApiScope)) out.push(s as CrmApiScope);
  }
  return out;
}

export function scopesFromRow(value: unknown): CrmApiScope[] {
  return parseScopes(value) ?? [];
}

export const CRM_WEBHOOK_EVENTS = [
  'customer.created',
  'customer.updated',
  'customer.stage_changed',
  'lead.created',
  'lead.updated',
  'lead.stage_changed',
  'deal.created',
  'deal.updated',
  'deal.stage_changed',
] as const;
export type CrmWebhookEvent = (typeof CRM_WEBHOOK_EVENTS)[number];

export const CRM_WEBHOOK_EVENT_LABELS: Record<CrmWebhookEvent, string> = {
  'customer.created': 'Pelanggan dibuat',
  'customer.updated': 'Pelanggan diubah',
  'customer.stage_changed': 'Tahap pelanggan berubah',
  'lead.created': 'Lead dibuat',
  'lead.updated': 'Lead diubah',
  'lead.stage_changed': 'Tahap lead berubah',
  'deal.created': 'Deal dibuat',
  'deal.updated': 'Deal diubah',
  'deal.stage_changed': 'Tahap/status deal berubah',
};

export function parseWebhookEvents(input: unknown): CrmWebhookEvent[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const out: CrmWebhookEvent[] = [];
  for (const e of input) {
    if (typeof e !== 'string' || !(CRM_WEBHOOK_EVENTS as readonly string[]).includes(e)) return null;
    if (!out.includes(e as CrmWebhookEvent)) out.push(e as CrmWebhookEvent);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Format API key: wk1.<tenantCode>.<keyId>.<secret>
// - tenantCode + keyId = bagian publik (keyPrefix terindeks di DB tenant).
//   tenantCode di key TIDAK dipercaya: ia hanya memilih DB tempat hash
//   diverifikasi; hash salah di DB itu = 401 generik. Mengganti tenantCode
//   ke tenant lain tidak memberi akses apa pun tanpa secret yang cocok.
// - secret = 32 byte acak base64url (256-bit); server hanya menyimpan
//   SHA-256(secret) — pola token widget Fase 5 Inbox.
// ---------------------------------------------------------------------------
const API_KEY_RE = /^wk1\.(woork_t_[0-9a-f]{8})\.([A-Za-z0-9_-]{12})\.([A-Za-z0-9_-]{43})$/;

export interface ParsedApiKey {
  tenantCode: string;
  keyId: string;
  secret: string;
  keyPrefix: string;
}

export function parseApiKey(raw: string | null | undefined): ParsedApiKey | null {
  if (!raw) return null;
  const m = API_KEY_RE.exec(raw.trim());
  if (!m) return null;
  return {
    tenantCode: m[1],
    keyId: m[2],
    secret: m[3],
    keyPrefix: `wk1.${m[1]}.${m[2]}`,
  };
}

export function apiKeyPrefix(tenantCode: string, keyId: string): string {
  return `wk1.${tenantCode}.${keyId}`;
}

// ---------------------------------------------------------------------------
// Anti-SSRF: klasifikasi IP. Hanya IP publik global yang boleh dituju
// webhook. Tolak: loopback, privat RFC1918, link-local (termasuk metadata
// cloud 169.254.169.254), CGNAT, multicast, reserved, dokumentasi,
// benchmarking, unspecified, dan padanan IPv6-nya (termasuk IPv4-mapped).
// ---------------------------------------------------------------------------
export function isPublicIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const n = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (n.some((v) => Number.isNaN(v) || v > 255)) return false;
  const [a, b, c] = n;
  if (a === 0 || a === 10 || a === 127) return false; // this-net, privat, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64/10
  if (a === 169 && b === 254) return false; // link-local + metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // privat
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF + TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay (deprecated)
  if (a === 192 && b === 168) return false; // privat
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast + reserved + broadcast
  return true;
}

export function isPublicIpv6(ipRaw: string): boolean {
  const ip = ipRaw.toLowerCase().split('%')[0];
  if (!ip.includes(':')) return false;
  // IPv4-mapped/compatible: nilai dari IPv4-nya.
  const mapped = /^(?:::ffff:|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return isPublicIpv4(mapped[1]);
  if (ip === '::' || ip === '::1') return false; // unspecified, loopback
  const first = ip.split(':')[0];
  const head = first === '' ? 0 : parseInt(first, 16);
  if (Number.isNaN(head)) return false;
  if ((head & 0xfe00) === 0xfc00) return false; // fc00::/7 unique-local
  if ((head & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((head & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (head === 0x2001 && ip.startsWith('2001:db8')) return false; // dokumentasi
  if (head === 0x2001 && ip.startsWith('2001:0:')) return false; // Teredo
  if ((head & 0xe000) !== 0x2000) return false; // hanya global unicast 2000::/3
  return true;
}

export function isPublicIp(ip: string): boolean {
  return ip.includes(':') ? isPublicIpv6(ip) : isPublicIpv4(ip);
}

const BLOCKED_HOSTNAMES = new Set(['localhost']);

/**
 * Validasi URL webhook (lapis statis, tanpa DNS): hanya HTTPS port 443,
 * tanpa kredensial/fragment, hostname bukan localhost/*.local/*.internal
 * dan bukan literal IP non-publik. DNS + pinning IP dicek lagi saat
 * pengiriman (lib/crm/webhooks.ts) — hostname publik yang me-resolve ke
 * IP privat tetap ditolak di sana.
 */
export function validateWebhookUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > 500) {
    return { ok: false, error: 'URL webhook wajib diisi (maks 500 karakter).' };
  }
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'URL webhook tidak valid.' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'URL webhook harus HTTPS.' };
  if (u.username || u.password) return { ok: false, error: 'URL webhook tidak boleh memuat kredensial.' };
  if (u.hash) return { ok: false, error: 'URL webhook tidak boleh memuat fragment (#).' };
  if (u.port && u.port !== '443') return { ok: false, error: 'URL webhook hanya boleh port 443.' };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, error: 'URL webhook tidak valid.' };
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home') ||
    host.endsWith('.lan') ||
    !host.includes('.')
  ) {
    return { ok: false, error: 'URL webhook harus domain publik.' };
  }
  // Literal IP: wajib publik (hostname biasa divalidasi DNS saat kirim).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    if (!isPublicIp(host)) return { ok: false, error: 'URL webhook tidak boleh menunjuk alamat internal/privat.' };
  }
  return { ok: true, url: u.toString() };
}

/** Batas pengiriman webhook (dipakai webhooks.ts + dokumentasi UI). */
export const WEBHOOK_LIMITS = {
  timeoutMs: 5000,
  maxAttempts: 6,
  // Jeda sebelum percobaan ke-2..ke-6 (detik): 1m, 5m, 30m, 2j, 6j.
  retryDelaysSec: [60, 300, 1800, 7200, 21600],
  // Delivery DEAD beruntun sebanyak ini -> subscription dinonaktifkan.
  disableAfterDead: 5,
  maxSubscriptionsPerOrg: 10,
  maxApiKeysPerOrg: 20,
} as const;

/** Batas API publik (dokumentasi UI + penegakan server). */
export const PUBLIC_API_LIMITS = {
  maxBodyBytes: 32768,
  maxPageSize: 100,
  defaultPageSize: 25,
  perIpPerMinute: 120,
  perKeyPerMinute: 120,
  perKeyIpPerMinute: 60,
  writePerKeyPerMinute: 60,
} as const;

export function parsePagination(params: URLSearchParams): { page: number; perPage: number } | null {
  const pageRaw = params.get('page');
  const perRaw = params.get('per_page');
  const page = pageRaw === null ? 1 : Number(pageRaw);
  const perPage = perRaw === null ? PUBLIC_API_LIMITS.defaultPageSize : Number(perRaw);
  if (!Number.isInteger(page) || page < 1 || page > 10000) return null;
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > PUBLIC_API_LIMITS.maxPageSize) return null;
  return { page, perPage };
}
