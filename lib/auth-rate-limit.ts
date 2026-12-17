/**
 * Rate-limit auth DB-backed (Fase 1 audit 2026-12-16, K-3).
 *
 * Bucket disimpan di master DB (model AuthRateLimit) agar tahan
 * restart server dan berbagi antar proses — limiter in-memory lama
 * hilang tiap restart (K-36). Identifier (email/IP/token) di-hash
 * HMAC-SHA256 dengan AUTH_SECRET sebelum disimpan, jadi tabel ini
 * tidak menjadi daftar email/IP percobaan login.
 *
 * Semantik jendela: hitungan dalam jendela `windowMs` sejak
 * `windowStart`; mencapai `limit` → `blockedUntil = now + blockMs`.
 * Sesudah blokir DAN jendela lewat, hitungan mulai dari nol —
 * pengguna sah tidak pernah terkunci permanen, penyerang hanya
 * diperlambat (backoff per jendela).
 *
 * Kegagalan DB = fail-OPEN dengan log keras: rate-limit tidak boleh
 * mengunci seluruh pengguna sah hanya karena tabel/master bermasalah
 * (auth tenant sendiri tetap butuh master, jadi ini bukan celah
 * tambahan yang berarti). Deploy tetap WAJIB memasang migrasi master
 * 20261216090000_auth_rate_limit sebelum kode ini live di PC.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { masterPrisma } from './tenant/master';

export interface RateLimitRule {
  /** Maks hit dalam satu jendela sebelum diblokir. */
  limit: number;
  windowMs: number;
  blockMs: number;
}

export const RATE_LIMIT_RULES = {
  // Login: percobaan (sukses membersihkan bucket email). 10/15 mnt per
  // email cukup untuk salah ketik manusia, jauh di bawah kebutuhan
  // credential stuffing; per IP lebih longgar (NAT kantor bersama).
  'login-email': { limit: 10, windowMs: 15 * 60_000, blockMs: 15 * 60_000 },
  'login-ip': { limit: 60, windowMs: 15 * 60_000, blockMs: 15 * 60_000 },
  // Register Jalur A memprovisioning database tenant — mahal.
  'register-ip': { limit: 5, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'register-email': { limit: 5, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  // Pendaftaran Jalur B (form panjang, manusia lambat) sedikit longgar.
  'registration-ip': { limit: 10, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'registration-email': { limit: 5, windowMs: 24 * 60 * 60_000, blockMs: 60 * 60_000 },
  // Forgot: anti email-bombing + anti pembatalan token korban (K-15).
  'forgot-email': { limit: 5, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'forgot-ip': { limit: 20, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  // Reset: token 244-bit, ini hanya rem kasar.
  'reset-ip': { limit: 20, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'reset-token': { limit: 10, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  // Webhook Meta: rem banjir per IP pengirim (signature tetap gerbang
  // utama K-1). Longgar agar burst sah Meta tidak terpotong.
  'webhook-meta-ip': { limit: 600, windowMs: 5 * 60_000, blockMs: 5 * 60_000 },
  // Fase 2 (K-5): kuota global provisioning tenant self-service
  // (verifikasi email Jalur A + Google pengguna baru). Jalur B yang
  // disetujui Master dan pembuatan oleh Super Admin TIDAK lewat sini.
  'provisioning-global': { limit: 30, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'google-register-email': { limit: 3, windowMs: 24 * 60 * 60_000, blockMs: 60 * 60_000 },
  // Fase 2 (K-5/K-27): verifikasi email + baca endpoint publik mahal.
  'verify-email-ip': { limit: 30, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  'public-read-ip': { limit: 300, windowMs: 5 * 60_000, blockMs: 5 * 60_000 },
  // K-43: oracle status tenant publik per IP (polling provisioning
  // sah ± tiap 2-3 dtk selama beberapa menit tetap muat).
  'tenant-status-ip': { limit: 120, windowMs: 5 * 60_000, blockMs: 5 * 60_000 },
  // Fase 0 native: refresh/exchange token mobile per IP. Tokennya acak
  // 384-bit, ini rem kasar anti-banjir; longgar untuk NAT kantor.
  'mobile-refresh-ip': { limit: 120, windowMs: 15 * 60_000, blockMs: 15 * 60_000 },
  'mobile-exchange-ip': { limit: 60, windowMs: 15 * 60_000, blockMs: 15 * 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitScope = keyof typeof RATE_LIMIT_RULES;

function bucketKey(scope: RateLimitScope, identifier: string): string {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    (process.env.NODE_ENV === 'production' ? '' : 'woork-rate-limit-dev');
  if (!secret) {
    // K-18: tanpa secret di production, bucket tidak boleh memakai
    // kunci yang diketahui publik. auth.config sudah menolak start
    // dalam keadaan ini; ini lapis kedua.
    throw new Error('AUTH_SECRET belum diatur');
  }
  const hash = createHmac('sha256', secret)
    .update(`${scope}:${identifier.trim().toLowerCase()}`)
    .digest('hex');
  return `${scope}:${hash}`;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Detik sampai blokir berakhir (0 bila allowed). */
  retryAfterSec: number;
  count: number;
}

const ALLOWED: RateLimitResult = { allowed: true, retryAfterSec: 0, count: 0 };

/**
 * Catat satu hit dan putuskan boleh/tidak. Atomik satu upsert SQL:
 * jendela kedaluwarsa → mulai lagi count=1; selain itu count+1;
 * count mencapai limit → blockedUntil dipasang. Hit saat sedang
 * diblokir TIDAK memperpanjang blokir (count tetap, blockedUntil
 * tetap) agar pengguna sah pulih tepat waktu.
 */
export async function hitRateLimit(
  scope: RateLimitScope,
  identifier: string,
  ruleOverride?: RateLimitRule,
): Promise<RateLimitResult> {
  if (!identifier) return ALLOWED;
  const rule = ruleOverride ?? RATE_LIMIT_RULES[scope];
  const key = bucketKey(scope, identifier);
  const now = new Date();
  const windowCutoff = new Date(now.getTime() - rule.windowMs);
  const blockUntil = new Date(now.getTime() + rule.blockMs);
  try {
    const rows = await masterPrisma.$queryRaw<
      Array<{ count: number; blockedUntil: Date | null }>
    >`
      INSERT INTO "AuthRateLimit" ("id", "bucketKey", "count", "windowStart", "blockedUntil", "createdAt", "updatedAt")
      VALUES (${randomUUID()}, ${key}, 1, ${now}, ${rule.limit <= 1 ? blockUntil : null}, ${now}, ${now})
      ON CONFLICT ("bucketKey") DO UPDATE SET
        "count" = CASE
          WHEN "AuthRateLimit"."blockedUntil" IS NOT NULL AND "AuthRateLimit"."blockedUntil" > ${now}
            THEN "AuthRateLimit"."count"
          WHEN "AuthRateLimit"."windowStart" <= ${windowCutoff}
            THEN 1
          ELSE "AuthRateLimit"."count" + 1
        END,
        "windowStart" = CASE
          WHEN "AuthRateLimit"."blockedUntil" IS NOT NULL AND "AuthRateLimit"."blockedUntil" > ${now}
            THEN "AuthRateLimit"."windowStart"
          WHEN "AuthRateLimit"."windowStart" <= ${windowCutoff}
            THEN ${now}
          ELSE "AuthRateLimit"."windowStart"
        END,
        "blockedUntil" = CASE
          WHEN "AuthRateLimit"."blockedUntil" IS NOT NULL AND "AuthRateLimit"."blockedUntil" > ${now}
            THEN "AuthRateLimit"."blockedUntil"
          WHEN "AuthRateLimit"."windowStart" <= ${windowCutoff}
            THEN ${rule.limit <= 1 ? blockUntil : null}
          WHEN "AuthRateLimit"."count" + 1 >= ${rule.limit}
            THEN ${blockUntil}
          ELSE NULL
        END,
        "updatedAt" = ${now}
      RETURNING "count", "blockedUntil"
    `;
    const row = rows[0];
    if (!row) return ALLOWED;
    const blocked = row.blockedUntil !== null && row.blockedUntil.getTime() > now.getTime();
    // Bersihkan baris lama sesekali (tanpa cron khusus).
    if (Math.random() < 0.01) {
      masterPrisma.authRateLimit
        .deleteMany({
          where: {
            windowStart: { lt: new Date(now.getTime() - 48 * 60 * 60_000) },
            OR: [{ blockedUntil: null }, { blockedUntil: { lt: now } }],
          },
        })
        .catch(() => {});
    }
    return {
      allowed: !blocked,
      retryAfterSec: blocked
        ? Math.max(1, Math.ceil((row.blockedUntil!.getTime() - now.getTime()) / 1000))
        : 0,
      count: row.count,
    };
  } catch (e) {
    console.error(
      `[rate-limit] GAGAL membaca/menulis bucket ${scope} — fail-open. ` +
        `Pastikan migrasi master 20261216090000_auth_rate_limit terpasang. (${(e as Error).message})`,
    );
    return ALLOWED;
  }
}

/** Hapus bucket (mis. login sukses membersihkan hitungan email). */
export async function clearRateLimit(
  scope: RateLimitScope,
  identifier: string,
): Promise<void> {
  if (!identifier) return;
  try {
    await masterPrisma.authRateLimit.deleteMany({
      where: { bucketKey: bucketKey(scope, identifier) },
    });
  } catch (e) {
    console.error(`[rate-limit] gagal membersihkan bucket ${scope}: ${(e as Error).message}`);
  }
}

/**
 * Hit beberapa bucket sekaligus; ditolak bila SALAH SATU diblokir.
 * Semua bucket tetap dicatat (penyerang tidak bisa menghindari
 * hitungan IP dengan berganti email, dan sebaliknya).
 */
export async function hitRateLimits(
  entries: Array<[RateLimitScope, string]>,
): Promise<RateLimitResult> {
  const results = await Promise.all(
    entries.map(([scope, id]) => hitRateLimit(scope, id)),
  );
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length === 0) return ALLOWED;
  return {
    allowed: false,
    retryAfterSec: Math.max(...blocked.map((r) => r.retryAfterSec)),
    count: Math.max(...blocked.map((r) => r.count)),
  };
}
