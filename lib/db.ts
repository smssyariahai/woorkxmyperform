import { PrismaClient } from '@prisma/client';
import { headers } from 'next/headers';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { TENANT_HEADER, TENANT_HEADER_SIG, tenantHeaderPayload } from './tenant-header';
import { getCachedTenantClient, getCurrentTenantCode } from './tenant/resolver';
import { validateTenantCode } from './tenant/tenant-code';
import {
  beginTenantClientUse,
  endTenantClientUse,
  touchTenantClient,
} from './tenant/tenant-db';

/**
 * PENTING — import di file ini HARUS statis, JANGAN eval-require.
 * `eval('require')('./tenant/resolver')` memang membuat `next build`
 * lolos, tapi di bundle produksi webpack `require` hanya mengenal ID
 * modul numerik — path relatif './tenant/resolver' tidak ditemukan saat
 * runtime, sehingga SEMUA query lewat proxy `prisma` throw
 * MODULE_NOT_FOUND (terbukti live 2026-11-23: /api/customers gagal,
 * /api/public/vacancies 500). Static import aman di sini karena TIDAK
 * ADA komponen client yang (transitif, sebagai value) meng-import
 * lib/db.ts: rantai client terakhir (TalBadgeGallery → gamification)
 * sudah diputus dengan memindah tipe/konstanta murni ke
 * lib/tal/gamification-shared.ts; import `import type` terhapus saat
 * compile; server actions ditangani framework. Bila suatu hari ada
 * komponen client baru yang meng-import lib/db.ts, `next build` akan
 * gagal dengan jelas (UnhandledSchemeError node:*) — perbaiki rantai
 * import-nya, JANGAN kembalikan eval-require.
 */

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Klien legacy (woork_saas) mentah. Dipakai sebagai target/fallback proxy
 * `prisma` di bawah, dan diekspor apa adanya untuk jalur yang memang
 * legacy-only (verifikasi sesi legacy, permission platform, bot WA) agar
 * kebal terhadap tenant context yang sedang aktif.
 */
export const legacyPrisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = legacyPrisma;

/**
 * K-7 tuntas: kode tenant dari header request HANYA dipercaya bila
 * tanda tangan HMAC middleware (`x-tenant-code-sig`) valid untuk kode
 * itu. Middleware menulis keduanya dari JWT terverifikasi; header
 * mentah kiriman client (path lolos matcher, rewrite, dsb.) tidak
 * bisa memalsukan tanda tangan tanpa AUTH_SECRET, sehingga proxy
 * mengabaikannya. `headers()` throw di luar request scope (script
 * tsx, cron, prerender) → undefined. Tanpa secret → fail-closed.
 */
export function verifyTenantHeaderSignature(
  code: string | null | undefined,
  sig: string | null | undefined,
  secret: string | undefined = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
): boolean {
  if (!code || !sig || !secret || !validateTenantCode(code)) return false;
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const expected = createHmac('sha256', secret)
    .update(tenantHeaderPayload(code))
    .digest();
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function resolveHeaderCode(): string | undefined {
  try {
    const h = headers();
    const code = h.get(TENANT_HEADER);
    if (code && verifyTenantHeaderSignature(code, h.get(TENANT_HEADER_SIG))) {
      return code;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Kode tenant untuk query ini (perbaikan blokir ALS — Opsi 2):
 * 1. ALS (`runWithTenant` / `enterTenantContext`) — konteks eksplisit,
 *    mis. script/CLI dan cek permission di `requirePermission`.
 * 2. Header `x-tenant-code` bertanda tangan HMAC middleware (K-7) —
 *    ditulis dari JWT terverifikasi, dihapus bila tidak ada sesi
 *    tenant ACTIVE, dan header mentah tanpa tanda tangan valid
 *    diabaikan resolveHeaderCode. `headers()` bekerja
 *    di frame handler/page karena request store Next sendiri berbasis
 *    ALS yang membungkus seluruh eksekusi handler — inilah yang tidak
 *    bisa dilakukan `enterWith` dari dalam `requireAuth`.
 * 3. undefined → legacy (woork_saas).
 */
function resolveTenantCode(): string | undefined {
  return getCurrentTenantCode() ?? resolveHeaderCode();
}

/**
 * Client aktif untuk pemanggil saat ini.
 *
 * - Kode dari ALS: konteks eksplisit yang HANYA dimasuki setelah client
 *   ter-resolve (`requireAuth` / layout / `requirePermission`). Bila
 *   client belum ter-resolve → FAIL CLOSED (throw), jangan fallback
 *   diam-diam ke legacy.
 * - Kode dari header TAPI client belum ter-resolve: request ini belum
 *   melewati `requireAuth` (rute publik tanpa sesi, atau internals
 *   pra-auth seperti `auth()`) — konteksnya LEGACY by design, jadi
 *   fallback ke singleton legacy. Ini aman: rute publik memang membaca
 *   legacy, dan rute terproteksi selalu memanggil `requireAuth` dulu
 *   (yang me-resolve + meng-cache client) sebelum query apa pun.
 *   Tanpa fallback ini, setiap rute publik (E-Sign signing link, tamu
 *   MEET, halaman kantor /o, lowongan, webhook) akan 500 bila dibuka
 *   pengguna yang sedang login sebagai tenant.
 * - Tanpa kode → singleton legacy (perilaku lama).
 */
function activeClient(): { client: PrismaClient; tenantCode?: string } {
  const alsCode = getCurrentTenantCode();
  if (alsCode) {
    const tenant = getCachedTenantClient(alsCode);
    if (!tenant) {
      throw new Error(
        `tenant client belum di-resolve untuk ${alsCode} — panggil getTenantClientForCode dulu`
      );
    }
    return { client: tenant as unknown as PrismaClient, tenantCode: alsCode };
  }
  const headerCode = resolveHeaderCode();
  if (!headerCode) return { client: legacyPrisma };
  const cached = getCachedTenantClient(headerCode);
  if (cached) {
    return { client: cached as unknown as PrismaClient, tenantCode: headerCode };
  }
  return { client: legacyPrisma };
}

/**
 * B-6: catat pemakaian client tenant. PENTING: method delegate Prisma
 * mengembalikan PrismaPromise LAZY — query baru jalan saat di-await,
 * dan $transaction([...]) butuh objek lazy itu apa adanya. Karena itu
 * di sini TIDAK ada .then/.finally pada hasil query (itu memaksa
 * eksekusi di luar transaksi); cukup segarkan lastUsed pada akses
 * delegate + pemanggilan method. Pengecualian: $transaction(callback)
 * mengembalikan Promise sungguhan yang langsung berjalan — itu dilacak
 * in-flight sampai selesai supaya eviksi tidak memutus transaksi.
 */
function trackTenantCall<T>(
  tenantCode: string | undefined,
  run: () => T,
  trackInFlight = false,
): T {
  if (!tenantCode) return run();
  touchTenantClient(tenantCode);
  if (!trackInFlight) return run();
  beginTenantClientUse(tenantCode);
  try {
    const result = run();
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      return (result as unknown as Promise<unknown>).finally(() =>
        endTenantClientUse(tenantCode),
      ) as T;
    }
    endTenantClientUse(tenantCode);
    return result;
  } catch (e) {
    endTenantClientUse(tenantCode);
    throw e;
  }
}

/**
 * Proxy `prisma` (Lapisan F). Seluruh 298 importir tetap memakai nama
 * yang sama; routing terjadi per akses properti:
 * - delegate model (mis. `prisma.user`) dikembalikan apa adanya — method
 *   di dalamnya ter-bind ke delegate itu sendiri;
 * - fungsi `$...` (`$transaction`, `$queryRaw`, `$executeRaw`, `$connect`,
 *   `$disconnect`) di-bind ke client aktif.
 * Cast ke PrismaClient utama agar tipe 298 importir tidak berubah.
 */
export const prisma: PrismaClient = new Proxy(legacyPrisma, {
  get(_target, prop) {
    const { client, tenantCode } = activeClient();
    if (tenantCode) touchTenantClient(tenantCode);
    const value = (client as unknown as Record<string | symbol, unknown>)[prop];
    if (typeof value === 'function') {
      const fn = (value as (...args: never[]) => unknown).bind(client);
      return (...args: never[]) =>
        trackTenantCall(
          tenantCode,
          () => fn(...args),
          prop === '$transaction' && typeof args[0] === 'function',
        );
    }
    if (value && typeof value === 'object' && tenantCode) {
      // Delegate model (prisma.user dll): bungkus method-nya supaya
      // tiap query tercatat sebagai pemakaian client tenant ini.
      return new Proxy(value as Record<string | symbol, unknown>, {
        get(delegate, method) {
          const m = delegate[method];
          if (typeof m !== 'function') return m;
          const bound = (m as (...args: never[]) => unknown).bind(delegate);
          return (...args: never[]) =>
            trackTenantCall(tenantCode, () => bound(...args));
        },
      });
    }
    return value;
  },
});
