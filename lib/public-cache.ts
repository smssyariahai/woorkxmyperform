/**
 * Cache + rate-limit endpoint publik mahal (Fase 2 audit 2026-12-16, K-27).
 *
 * Endpoint publik (lowongan semua tenant, katalog harga, master-data)
 * dulu menghitung ulang dari DB legacy + SEMUA tenant pada setiap
 * request tanpa cache/rate-limit — satu skrip bisa membebani PC
 * produksi. Kini:
 *   - hasil di-cache in-memory 60 detik per kunci (data publik yang
 *     berubah jarang; keterlambatan maks 60 detik diterima);
 *   - rate-limit per IP (bucket DB AuthRateLimit 'public-read-ip',
 *     300/5 menit — longgar untuk manusia/NAT, memotong skrip).
 * Cache per proses cukup: WOORK satu proses (PC/staging).
 */
import { hitRateLimit } from './auth-rate-limit';
import { getClientIpFromRequest } from './client-ip';
import { apiErr } from './utils';

const store = new Map<string, { value: unknown; expiresAt: number }>();

export async function cachedPublic<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const value = await load();
  store.set(key, { value, expiresAt: now + ttlMs });
  if (store.size > 500) {
    for (const [k, v] of store) {
      if (v.expiresAt <= now) store.delete(k);
    }
  }
  return value;
}

/** Return respons 429 bila IP melewati batas baca publik, selain itu null. */
export async function publicReadRateLimit(req: Request): Promise<Response | null> {
  const rl = await hitRateLimit('public-read-ip', getClientIpFromRequest(req));
  if (rl.allowed) return null;
  return apiErr('Terlalu banyak permintaan. Coba lagi nanti.', 429);
}

export const PUBLIC_CACHE_TTL_MS = 60_000;
export const PUBLIC_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';
