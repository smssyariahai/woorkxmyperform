// Live chat widget website (Inbox Fase 5, 2026-12-11) — tipe + aturan
// murni (aman client): default setting, validasi setting admin,
// normalisasi/allowlist Origin, validasi pre-chat form pengunjung.
// Sisi server (token, sesi, rate limit, DB) di website-widget.ts.
//
// Keamanan: slug situs tenant bersifat publik (subdomain), bukan
// rahasia. Gerbang endpoint publik = Origin harus ada di allowlist:
//   1. https://<slug>.woork.id (+ domain lama xsramazys.dev)
//   2. customDomain WebsiteSite tenant (https, + www bila tanpa www)
//   3. origin tambahan yang diatur admin (https; http hanya localhost)
import { OFFICE_DOMAIN } from '../office-domain';
import { normalizeEmail, normalizePhone } from '../crm/duplicates';

export type PrechatMode = 'REQUIRED' | 'OPTIONAL' | 'OFF';
export const PRECHAT_MODES: PrechatMode[] = ['REQUIRED', 'OPTIONAL', 'OFF'];

export interface WebsiteWidgetSettingsValue {
  enabled: boolean;
  title: string;
  greeting: string;
  color: string;
  position: 'right' | 'left';
  nameMode: PrechatMode;
  phoneMode: PrechatMode;
  emailMode: PrechatMode;
  privacyText: string | null;
  offlineMessage: string | null;
  allowedOrigins: string[];
  showOnWebsiteSite: boolean;
  aiEnabled: boolean;
}

export function defaultWidgetSettings(): WebsiteWidgetSettingsValue {
  return {
    enabled: false,
    title: 'Chat dengan kami',
    greeting: 'Halo! Ada yang bisa kami bantu?',
    color: '#0F2A4A',
    position: 'right',
    nameMode: 'REQUIRED',
    phoneMode: 'OPTIONAL',
    emailMode: 'OPTIONAL',
    privacyText: null,
    offlineMessage: null,
    allowedOrigins: [],
    showOnWebsiteSite: true,
    aiEnabled: false,
  };
}

export function widgetSettingsFromRow(row: any): WebsiteWidgetSettingsValue {
  const d = defaultWidgetSettings();
  if (!row) return d;
  const mode = (v: any, fallback: PrechatMode): PrechatMode =>
    PRECHAT_MODES.includes(v) ? v : fallback;
  return {
    enabled: row.enabled === true,
    title: typeof row.title === 'string' && row.title.trim() ? row.title : d.title,
    greeting: typeof row.greeting === 'string' ? row.greeting : d.greeting,
    color: isValidColor(row.color) ? row.color : d.color,
    position: row.position === 'left' ? 'left' : 'right',
    nameMode: mode(row.nameMode, d.nameMode),
    phoneMode: mode(row.phoneMode, d.phoneMode),
    emailMode: mode(row.emailMode, d.emailMode),
    privacyText: typeof row.privacyText === 'string' && row.privacyText.trim() ? row.privacyText : null,
    offlineMessage:
      typeof row.offlineMessage === 'string' && row.offlineMessage.trim() ? row.offlineMessage : null,
    allowedOrigins: normalizeOriginList(row.allowedOrigins),
    showOnWebsiteSite: row.showOnWebsiteSite !== false,
    aiEnabled: row.aiEnabled === true,
  };
}

export function isValidColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim());
}

/**
 * Normalisasi satu origin: terima "https://www.contoh.com" atau
 * "www.contoh.com" (dianggap https). Tolak path/query/kredensial,
 * skema selain https (http hanya localhost/127.0.0.1 untuk uji),
 * wildcard, dan host tanpa titik (kecuali localhost).
 * Hasil: origin kanonis "https://host[:port]" atau null.
 */
export function normalizeOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (!s || s.length > 253 || s.includes('*') || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.pathname !== '/' && u.pathname !== '') return null;
  if (u.search || u.hash) return null;
  const host = u.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (u.protocol === 'http:') {
    if (!isLocal) return null;
  } else if (u.protocol !== 'https:') {
    return null;
  }
  if (!isLocal && !host.includes('.')) return null;
  if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return null;
  }
  return u.origin;
}

/** Daftar origin admin: array string valid, unik, maks 20. */
export function normalizeOriginList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const o = normalizeOrigin(item);
    if (o && !out.includes(o)) out.push(o);
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * Allowlist origin efektif satu tenant: domain situs tenant sendiri
 * selalu boleh (itu situs terbit Website Builder-nya), customDomain
 * bila diatur, plus origin tambahan admin.
 */
export function widgetAllowedOrigins(args: {
  slug: string;
  /** Subdomain situs tenant bila berbeda dari slug pendaftaran. */
  extraSlugs?: string[];
  customDomain?: string | null;
  extraOrigins?: string[];
}): string[] {
  const out = new Set<string>();
  for (const raw of [args.slug, ...(args.extraSlugs ?? [])]) {
    const slug = String(raw ?? '').trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{0,61}$/.test(slug)) {
      out.add(`https://${slug}.${OFFICE_DOMAIN}`);
      out.add(`https://${slug}.xsramazys.dev`);
    }
  }
  const custom = normalizeOrigin(args.customDomain ?? null);
  if (custom) {
    out.add(custom);
    const host = new URL(custom).hostname;
    if (!host.startsWith('www.')) out.add(`https://www.${host}`);
  }
  for (const o of normalizeOriginList(args.extraOrigins ?? [])) out.add(o);
  return [...out];
}

/** Origin request persis ada di allowlist? Tanpa Origin = ditolak. */
export function isOriginAllowed(originHeader: string | null | undefined, allowed: string[]): boolean {
  if (!originHeader) return false;
  const origin = normalizeOrigin(originHeader);
  if (!origin) return false;
  // Header Origin dari browser tidak pernah membawa path; bentuk
  // ternormalisasi harus sama persis dengan header aslinya.
  if (origin !== originHeader.trim().toLowerCase()) return false;
  return allowed.includes(origin);
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!s || s.length > max) return null;
  return s;
}

/** Validasi setting dari UI admin. null = tidak valid (422). */
export function validateWidgetSettings(body: any): WebsiteWidgetSettingsValue | null {
  if (!body || typeof body !== 'object') return null;
  const d = defaultWidgetSettings();
  const title = cleanText(body.title ?? d.title, 80);
  if (!title) return null;
  const greeting = typeof body.greeting === 'string' ? cleanText(body.greeting, 300) ?? '' : d.greeting;
  if (typeof body.greeting === 'string' && body.greeting.trim() && !greeting) return null;
  const color = typeof body.color === 'string' ? body.color.trim() : d.color;
  if (!isValidColor(color)) return null;
  const position = body.position === 'left' ? 'left' : body.position === 'right' || body.position === undefined ? 'right' : null;
  if (!position) return null;
  const mode = (v: any, fallback: PrechatMode): PrechatMode | null =>
    v === undefined ? fallback : PRECHAT_MODES.includes(v) ? v : null;
  const nameMode = mode(body.nameMode, d.nameMode);
  const phoneMode = mode(body.phoneMode, d.phoneMode);
  const emailMode = mode(body.emailMode, d.emailMode);
  if (!nameMode || !phoneMode || !emailMode) return null;
  const privacyText =
    body.privacyText === undefined || body.privacyText === null || body.privacyText === ''
      ? null
      : cleanText(body.privacyText, 500);
  if (body.privacyText && !privacyText) return null;
  const offlineMessage =
    body.offlineMessage === undefined || body.offlineMessage === null || body.offlineMessage === ''
      ? null
      : cleanText(body.offlineMessage, 500);
  if (body.offlineMessage && !offlineMessage) return null;
  // Origin tambahan: setiap entri yang dikirim harus valid — entri
  // rusak = seluruh simpan ditolak (admin tahu, bukan diam-diam dibuang).
  let allowedOrigins: string[] = [];
  if (body.allowedOrigins !== undefined) {
    if (!Array.isArray(body.allowedOrigins) || body.allowedOrigins.length > 20) return null;
    for (const item of body.allowedOrigins) {
      const o = normalizeOrigin(item);
      if (!o) return null;
      if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
    }
  }
  return {
    enabled: body.enabled === true,
    title,
    greeting,
    color,
    position,
    nameMode,
    phoneMode,
    emailMode,
    privacyText,
    offlineMessage,
    allowedOrigins,
    showOnWebsiteSite: body.showOnWebsiteSite !== false,
    aiEnabled: body.aiEnabled === true,
  };
}

export interface PrechatInput {
  name: string | null;
  phone: string | null;
  phoneNormalized: string | null;
  email: string | null;
  emailNormalized: string | null;
}

/**
 * Validasi pre-chat form terhadap mode field tenant.
 * - Field OFF: nilai yang dikirim DIABAIKAN (tidak disimpan).
 * - REQUIRED kosong / format salah = tidak valid.
 * - OPTIONAL terisi tapi format salah = tidak valid (jujur, bukan dibuang diam-diam).
 * Pesan error generik per field untuk ditampilkan ke pengunjung.
 */
export function validatePrechat(
  settings: Pick<WebsiteWidgetSettingsValue, 'nameMode' | 'phoneMode' | 'emailMode'>,
  body: any,
): { ok: true; value: PrechatInput } | { ok: false; field: string; message: string } {
  const b = body && typeof body === 'object' ? body : {};

  let name: string | null = null;
  if (settings.nameMode !== 'OFF') {
    name = cleanText(b.name, 80);
    if (settings.nameMode === 'REQUIRED' && !name) {
      return { ok: false, field: 'name', message: 'Nama wajib diisi.' };
    }
    if (typeof b.name === 'string' && b.name.trim() && !name) {
      return { ok: false, field: 'name', message: 'Nama tidak valid (maks 80 karakter).' };
    }
  }

  let phone: string | null = null;
  let phoneNormalized: string | null = null;
  if (settings.phoneMode !== 'OFF') {
    const raw = typeof b.phone === 'string' ? b.phone.trim() : '';
    if (raw) {
      phoneNormalized = normalizePhone(raw);
      if (!phoneNormalized) {
        return { ok: false, field: 'phone', message: 'Nomor telepon tidak valid.' };
      }
      phone = phoneNormalized;
    } else if (settings.phoneMode === 'REQUIRED') {
      return { ok: false, field: 'phone', message: 'Nomor telepon wajib diisi.' };
    }
  }

  let email: string | null = null;
  let emailNormalized: string | null = null;
  if (settings.emailMode !== 'OFF') {
    const raw = typeof b.email === 'string' ? b.email.trim() : '';
    if (raw) {
      emailNormalized = normalizeEmail(raw);
      if (!emailNormalized || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailNormalized) || raw.length > 160) {
        return { ok: false, field: 'email', message: 'Alamat email tidak valid.' };
      }
      email = emailNormalized;
    } else if (settings.emailMode === 'REQUIRED') {
      return { ok: false, field: 'email', message: 'Email wajib diisi.' };
    }
  }

  return { ok: true, value: { name, phone, phoneNormalized, email, emailNormalized } };
}

/** Batas pesan pengunjung. */
export const WIDGET_MAX_MESSAGE_CHARS = 2000;
export const WIDGET_SESSION_TTL_DAYS = 30;

export function validateVisitorMessage(body: any): { ok: true; text: string; clientMessageId: string | null } | { ok: false; message: string } {
  const b = body && typeof body === 'object' ? body : {};
  if (typeof b.body !== 'string') return { ok: false, message: 'Pesan tidak valid.' };
  const text = b.body.replace(/\u0000/g, '').trim();
  if (!text) return { ok: false, message: 'Pesan kosong.' };
  if (text.length > WIDGET_MAX_MESSAGE_CHARS) {
    return { ok: false, message: `Pesan terlalu panjang (maks ${WIDGET_MAX_MESSAGE_CHARS} karakter).` };
  }
  const cmid =
    typeof b.clientMessageId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(b.clientMessageId)
      ? b.clientMessageId
      : null;
  return { ok: true, text, clientMessageId: cmid };
}
