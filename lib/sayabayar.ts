// Klien tipis SayaBayar (QRIS) — server-only. JANGAN impor dari client
// component. API key dibaca dari BillingSettings PER PANGGILAN (lihat
// getSayaBayarConfig) — tidak pernah disimpan di module-level, env,
// atau file. Key TIDAK PERNAH di-log, dan tidak pernah muncul di pesan
// error (hanya status HTTP + pesan API).
import { getBillingSettings } from '@/lib/pricing-catalog';

const DEFAULT_BASE_URL = 'https://api.sayabayar.com/v1';
const FETCH_TIMEOUT_MS = 15_000;

/** Base URL SayaBayar. Override SAYABAYAR_API_BASE hanya untuk pengujian
 *  lokal dengan stub (tidak dipakai di produksi). */
function baseUrl(): string {
  const override = process.env.SAYABAYAR_API_BASE?.trim();
  return override || DEFAULT_BASE_URL;
}

export interface SayaBayarConfig {
  /** Toggle Master + key terisi. */
  qrisEnabled: boolean;
  /** true bila API key sudah diisi di settings (nilainya tidak keluar). */
  keyConfigured: boolean;
  /** API key mentah — hanya dipakai server-side di fungsi bawah. */
  apiKey: string | null;
}

/** Baca konfigurasi QRIS dari BillingSettings (tidak di-cache — toggle
 *  langsung berlaku). */
export async function getSayaBayarConfig(): Promise<SayaBayarConfig> {
  const s = await getBillingSettings();
  const apiKey =
    typeof s.sayaBayarApiKey === 'string' && s.sayaBayarApiKey.trim()
      ? s.sayaBayarApiKey.trim()
      : null;
  return {
    qrisEnabled: s.qrisEnabled === true && apiKey !== null,
    keyConfigured: apiKey !== null,
    apiKey,
  };
}

export interface SayaBayarInvoiceData {
  id: string;
  payment_url?: string | null;
  paymentUrl?: string | null;
  status?: string | null;
  amount?: number | string | null;
  [key: string]: unknown;
}

export class SayaBayarError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SayaBayarError';
    this.status = status;
  }
}

function safeApiMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  for (const k of ['message', 'error', 'msg']) {
    if (typeof b[k] === 'string' && (b[k] as string).trim()) {
      return (b[k] as string).trim();
    }
  }
  return null;
}

async function sayaBayarFetch(
  apiKey: string,
  path: string,
  init: RequestInit,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
        ...(init.headers ?? {}),
      },
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new SayaBayarError(
        'SayaBayar tidak merespons (timeout 15 detik). Coba lagi sebentar lagi.',
        504,
      );
    }
    throw new SayaBayarError(
      'Tidak bisa menghubungi SayaBayar. Periksa koneksi lalu coba lagi.',
      502,
    );
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // Pesan aman: status + pesan API saja. TIDAK PERNAH key/header.
    const msg = safeApiMessage(body);
    if (res.status === 401) {
      throw new SayaBayarError(
        'API key SayaBayar ditolak (401). Periksa API key di Pengaturan Master.',
        res.status,
      );
    }
    if (res.status === 403) {
      // Penolakan akses (mis. channel tidak tersedia di paket akun) BUKAN
      // key yang salah — jangan samakan pesannya dengan 401.
      throw new SayaBayarError(
        msg
          ? `SayaBayar menolak akses (403): ${msg}`
          : 'SayaBayar menolak akses (403). Akun SayaBayar mungkin tidak punya akses ke channel/metode ini — periksa paket & channel di dashboard SayaBayar.',
        res.status,
      );
    }
    throw new SayaBayarError(
      msg
        ? `SayaBayar menolak permintaan (${res.status}): ${msg}`
        : `SayaBayar menolak permintaan (HTTP ${res.status}).`,
      res.status,
    );
  }
  return body;
}

/** Ambil objek data dari respons SayaBayar ({ data: {...} } atau langsung). */
function unwrapData(body: unknown): SayaBayarInvoiceData {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    if (b.data && typeof b.data === 'object') {
      return b.data as SayaBayarInvoiceData;
    }
    return b as unknown as SayaBayarInvoiceData;
  }
  throw new SayaBayarError('Respons SayaBayar tidak dikenal.', 502);
}

export async function createSayaBayarInvoice(
  apiKey: string,
  input: {
    customerName: string;
    customerEmail: string;
    amount: number;
    description: string;
    redirectUrl: string;
  },
): Promise<SayaBayarInvoiceData> {
  const body = await sayaBayarFetch(apiKey, '/invoices', {
    method: 'POST',
    body: JSON.stringify({
      customer_name: input.customerName,
      customer_email: input.customerEmail,
      amount: Math.round(input.amount),
      description: input.description,
      payment_method: 'qris',
      redirect_url: input.redirectUrl,
    }),
  });
  const data = unwrapData(body);
  if (!data.id) {
    throw new SayaBayarError(
      'SayaBayar tidak mengembalikan ID invoice.',
      502,
    );
  }
  return data;
}

export async function getSayaBayarInvoice(
  apiKey: string,
  sayaBayarInvoiceId: string,
): Promise<SayaBayarInvoiceData> {
  const body = await sayaBayarFetch(
    apiKey,
    `/invoices/${encodeURIComponent(sayaBayarInvoiceId)}`,
    { method: 'GET' },
  );
  return unwrapData(body);
}

export async function confirmSayaBayarInvoice(
  apiKey: string,
  sayaBayarInvoiceId: string,
): Promise<SayaBayarInvoiceData> {
  const body = await sayaBayarFetch(
    apiKey,
    `/invoices/${encodeURIComponent(sayaBayarInvoiceId)}/confirm`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return unwrapData(body);
}

/* ------------------------------------------------------------------ */
/* Pemetaan status (defensif — nilai "lunas" tidak diketahui pasti)    */
/* ------------------------------------------------------------------ */

/** Status yang dianggap LUNAS (case-insensitive, tanpa spasi). */
const PAID_STATUSES = new Set([
  'paid',
  'success',
  'successful',
  'completed',
  'lunas',
]);

/** Status terminal yang BUKAN lunas — invoice QRIS baru boleh dibuat. */
const TERMINAL_UNPAID_STATUSES = new Set([
  'expired',
  'failed',
  'cancelled',
  'canceled',
  'void',
  'rejected',
]);

export function normalizeSayaBayarStatus(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

/** true bila status mentah SayaBayar berarti sudah lunas. */
export function isSayaBayarPaid(raw: unknown): boolean {
  return PAID_STATUSES.has(normalizeSayaBayarStatus(raw));
}

/** true bila status mentah SayaBayar berarti selesai tanpa bayar
 *  (kedaluwarsa/gagal/dibatalkan) — UI boleh membuat invoice QRIS baru. */
export function isSayaBayarTerminalUnpaid(raw: unknown): boolean {
  return TERMINAL_UNPAID_STATUSES.has(normalizeSayaBayarStatus(raw));
}

/** Ambil nominal dari respons SayaBayar bila ada (number/string). */
export function sayaBayarAmountOf(
  data: SayaBayarInvoiceData,
): number | null {
  const raw = data?.amount;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.floor(raw);
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.replace(/[^0-9]/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return null;
}

/** URL pembayaran dari respons SayaBayar (payment_url / paymentUrl). */
export function sayaBayarPaymentUrlOf(
  data: SayaBayarInvoiceData,
): string | null {
  const u = data?.payment_url ?? data?.paymentUrl;
  return typeof u === 'string' && u.trim() ? u.trim() : null;
}
