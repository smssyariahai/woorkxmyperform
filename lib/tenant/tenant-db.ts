// Tenant database helpers — connection strings, psql execution, per-tenant
// Prisma clients and tenant migration runner.
//
// SECURITY: connection strings carry passwords. NEVER log a connection
// string, argv containing one, or a decrypted secret. Error messages are
// sanitised (any `://...@` fragment is redacted) before being thrown.
import { execFile } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { PrismaClient } from '@prisma/tenant-client';
import { loadTenantEnv, requireEnv } from './env';

const execFileAsync = promisify(execFile);

/**
 * Root repo (tempat `prisma/tenant/schema.prisma` berada).
 *
 * JANGAN pakai `path.resolve(__dirname, '..', '..')`: di bundle produksi
 * webpack `__dirname` adalah direktori file hasil build (di bawah `.next/`),
 * sehingga REPO_ROOT jatuh ke `.next/` dan `latestTenantMigrationVersion()`
 * / `runTenantMigrateDeploy()` gagal ENOENT — terbukti live 2026-11-23
 * (detail + health + migrate tenant 500). Sebagai gantinya: jalan naik
 * dari `__dirname` sampai ketemu penanda skema tenant (maks 6 tingkat),
 * fallback ke `process.cwd()` (server start-all.sh + tsx jalan dari root
 * repo, jadi cwd selalu benar di sana).
 */
function findRepoRoot(): string {
  const marker = path.join('prisma', 'tenant', 'schema.prisma');
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, marker))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

const REPO_ROOT = findRepoRoot();

function readDatabaseUrl(): string {
  loadTenantEnv();
  const raw = requireEnv('DATABASE_URL').trim();
  // Strip a wrapping quote pair, mirroring backup-db.sh / env.ts.
  return raw.replace(/^["']|["']$/g, '');
}

function parseDatabaseUrl(): URL {
  return new URL(readDatabaseUrl());
}

/** Connection string to the `postgres` maintenance DB, as the admin user
 *  from DATABASE_URL (the `woo` role, which has CREATEDB). Used for
 *  CREATE DATABASE / CREATE ROLE — never for tenant data. */
export function adminConnectionString(): string {
  const url = parseDatabaseUrl();
  url.pathname = '/postgres';
  url.search = '';
  return url.toString();
}

/** Connection string to a tenant database as its own least-privilege role
 *  (user = tenant code, database = tenant code). */
export function tenantConnectionString(code: string, password: string): string {
  const url = parseDatabaseUrl();
  url.username = code;
  url.password = password;
  url.pathname = '/' + code;
  // JANGAN tambah parameter pool di sini: URL ini juga dipakai psql /
  // runPsql, dan psql menolak parameter `connection_limit` ("invalid URI
  // query parameter", terbukti 2026-11-23 saat restore gagal). Batas pool
  // dipasang di getTenantClient() (datasourceUrl Prisma) saja.
  url.search = '';
  return url.toString();
}

/** Connection string to the `postgres` maintenance DB as the tenant's own
 *  role. Dipakai untuk mematikan koneksi tenant yang masih menempel sebelum
 *  DROP DATABASE: role tenant BOLEH men-terminate backend miliknya sendiri,
 *  sementara admin (`woo`) TIDAK BOLEH men-terminate backend role lain —
 *  terbukti live 2026-11-24 saat penghapusan Fase 4 gagal karena satu
 *  koneksi idle milik role tenant menghalangi DROP. */
export function tenantMaintenanceConnectionString(code: string, password: string): string {
  const url = parseDatabaseUrl();
  url.username = code;
  url.password = password;
  url.pathname = '/postgres';
  url.search = '';
  return url.toString();
}

/**
 * Batas pool per tenant — HANYA untuk PrismaClient (datasourceUrl).
 * Audit Phase 4: default Prisma 9 koneksi/pool (CPU×2+1) dengan
 * max_connections=100 hanya cukup untuk ~8 tenant (legacy 9 + master 9 +
 * N×9). connection_limit=3 → ~25 tenant; satu perusahaan jarang memakai
 * >3 koneksi bersamaan. Bila tenant mendekati ~20–25, pasang PgBouncer
 * (lihat PHASE4_AUDIT_2026-11-23.md §2.3). pool_timeout tetap 10 dtk.
 */
function withPoolLimit(tenantUrl: string): string {
  const u = new URL(tenantUrl);
  u.searchParams.set('connection_limit', '3');
  u.searchParams.set('pool_timeout', '10');
  return u.toString();
}

/** Admin connection string for one specific database (same admin user as
 *  DATABASE_URL, database name replaced). Used for schema grants. */
export function adminConnectionStringForDb(databaseName: string): string {
  const url = parseDatabaseUrl();
  url.pathname = '/' + databaseName;
  url.search = '';
  return url.toString();
}

/** The admin (superuser-ish) role name from DATABASE_URL — the owner of
 *  newly created tenant databases. */
export function adminDbUser(): string {
  return decodeURIComponent(parseDatabaseUrl().username);
}

/** Redact any `://credentials@` fragment from a message (psql errors
 *  should never contain credentials, but never trust that). */
function redactCredentials(text: string): string {
  return text.replace(/:\/\/[^/\s]*@/g, '://***@');
}

/** Run one SQL statement via `psql` against the given connection string.
 *  Uses `-t -A` (tuples only, unaligned) so stdout is machine-parseable.
 *  Timeout 60s. Throws an Error with the (redacted) stderr on failure.
 *  The connection string is passed as an argv element and is NEVER logged. */
export async function runPsql(connectionString: string, sql: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('psql', [
      connectionString,
      '-t',
      '-A',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ], { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 });
    return stdout.trim();
  } catch (e: any) {
    // Pakai || (bukan ??): stderr KOSONG ('') harus jatuh ke e.message,
    // kalau tidak pesan error yang tersimpan jadi kosong.
    const stderr = redactCredentials(String(e?.stderr || e?.message || e));
    throw new Error(`psql failed: ${stderr}`);
  }
}

/** Generate a random database-role password (32 chars, URL-safe base64). */
export function generateDbPassword(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/** Latest tenant migration version: the lexicographically largest directory
 *  in prisma/tenant/migrations (migration_lock.toml is not a version). */
export function latestTenantMigrationVersion(): string {
  const dir = path.join(REPO_ROOT, 'prisma', 'tenant', 'migrations');
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  return names.length ? names[names.length - 1] : '';
}

/** Inti menjalankan satu perintah `prisma migrate ...` (deploy / resolve)
 *  dengan DATABASE_URL yang diberikan. Dipakai bersama oleh
 *  runTenantMigrateDeploy + runTenantMigrateResolve. Timeout 180s.
 *  Throws on non-zero exit. */
async function runPrismaMigrateCommand(url: string, args: string[], label: string): Promise<string> {
  const engines = path.join(REPO_ROOT, 'node_modules', '@prisma', 'engines');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: url,
    PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING: '1',
    CHECKPOINT_DISABLE: '1',
  };
  // Path engine + mirror lokal HANYA berlaku di VM (Linux, tanpa internet).
  // Di Windows (PC server user) file engine Linux itu tidak ada — biarkan
  // Prisma menyelesaikan engine-nya sendiri dari node_modules (sudah
  // terunduh saat npm install). Inilah penyebab provisioning tenant baru
  // gagal di langkah MIGRATING di PC (job FAILED, "prisma migrate deploy
  // failed:" tanpa detail).
  if (process.platform !== 'win32') {
    env.PRISMA_ENGINES_MIRROR = 'http://localhost:8765';
    env.PRISMA_SCHEMA_ENGINE_BINARY = path.join(engines, 'schema-engine-debian-openssl-3.0.x');
    env.PRISMA_QUERY_ENGINE_LIBRARY = path.join(engines, 'libquery_engine-debian-openssl-3.0.x.so.node');
  }
  try {
    // JANGAN spawn `npx`: di Windows `npx` adalah shim .cmd yang tidak
    // bisa di-spawn execFile tanpa shell (ENOENT, stdout/stderr kosong —
    // itulah kenapa job provisioning gagal tanpa pesan error). Jalankan CLI
    // Prisma langsung dengan node — bekerja identik di Linux dan Windows.
    const prismaCli = path.join(REPO_ROOT, 'node_modules', 'prisma', 'build', 'index.js');
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [prismaCli, ...args],
      { cwd: REPO_ROOT, timeout: 180_000, maxBuffer: 10 * 1024 * 1024, env },
    );
    return (stdout + '\n' + stderr).trim();
  } catch (e: any) {
    // Pakai || (bukan ??): stderr KOSONG ('') harus jatuh ke e.message,
    // kalau tidak pesan error yang tersimpan jadi kosong seperti sebelumnya.
    const out = redactCredentials(String(e?.stdout ?? '') + '\n' + String(e?.stderr || e?.message || e));
    throw new Error(`prisma migrate ${label} failed: ${out.trim()}`);
  }
}

/** Run `prisma migrate deploy` for the tenant schema against a tenant
 *  database. Uses the local Prisma engine mirror (same env as heal.sh).
 *  Timeout 180s. Throws on non-zero exit. */
export async function runTenantMigrateDeploy(tenantUrl: string): Promise<string> {
  return runPrismaMigrateCommand(tenantUrl, ['migrate', 'deploy', '--schema=prisma/tenant/schema.prisma'], 'deploy');
}

/** Tandai satu migrasi yang tercatat GAGAL sebagai sudah di-rollback
 *  (`prisma migrate resolve --rolled-back`), supaya `migrate deploy`
 *  berikutnya mau mencoba menerapkannya lagi. Aman: tiap migrasi Prisma
 *  berjalan dalam satu transaksi, jadi migrasi yang gagal tidak
 *  meninggalkan objek setengah jadi di database. */
export async function runTenantMigrateResolve(tenantUrl: string, migration: string): Promise<string> {
  return runPrismaMigrateCommand(
    tenantUrl,
    ['migrate', 'resolve', '--rolled-back', migration, '--schema=prisma/tenant/schema.prisma'],
    'resolve',
  );
}

/** Ambil nama-nama migrasi yang tercatat GAGAL dari pesan error Prisma
 *  (cabang P3009). Nama migrasi berformat `<14 digit timestamp>_<nama>`,
 *  mis. `20261205110000_sidebar_favorites`. Pesan P3009 mencantumkan nama
 *  migrasi yang gagal, tapi formatnya bisa berbeda antar versi Prisma dan
 *  berbeda dari prefix `Migration name: ` pada P3018 — jadi dipakai pola
 *  generik atas seluruh pesan (urut kemunculan, tanpa duplikat). Bila
 *  tidak ada yang cocok, fallback ke migrasi target (perilaku lama).
 *  (Insiden PC 2026-12-05: resolve memakai migrasi target
 *  `20261205113000_sidebar_favorites_nullable` yang belum pernah
 *  diterapkan → P3011; yang tercatat gagal justru
 *  `20261205110000_sidebar_favorites`.) Di-export agar bisa diuji unit
 *  (tidak dipakai di luar file ini selain untuk tes). */
export function parseFailedMigrationNames(msg: string, fallback: string): string[] {
  const found = [...new Set(msg.match(/\b\d{14}_[a-z0-9_]+\b/g) ?? [])];
  return found.length > 0 ? found : [fallback];
}

/**
 * Deploy satu migrasi tenant dengan jalur adaptif kepemilikan tabel
 * (insiden PC 2026-12-02 — migrasi Fase 1 gagal 42501 "permission denied
 * for table Agent" di 7 tenant lama; insiden PC 2026-12-05 — migrasi
 * sidebar-favorites gagal P3018 42501 "must be owner of table
 * Membership" di 7 tenant):
 *
 * - Bila SEMUA tabel di skema public dimiliki role tenant (VM staging +
 *   tenant hasil provisioning — perilaku normal) → deploy sebagai role
 *   tenant, seperti selama ini.
 * - Bila ADA SATU tabel pun yang pemiliknya bukan role tenant (`woork`
 *   di PC — DB hasil restore) → deploy sebagai admin, karena role
 *   tenant tidak punya REFERENCES (untuk FK) maupun ALTER atas tabel
 *   milik admin. Setelah deploy, beri hak CRUD+REFERENCES atas semua
 *   tabel + USAGE sequence ke role tenant, supaya runtime aplikasi
 *   (yang jalan sebagai role tenant) tetap bisa baca/tulis tabel baru;
 *   plus default privileges agar tabel yang dibuat admin belakangan
 *   ikut tercakup.
 *   (Pelajaran 2026-12-05: kepemilikan di PC bisa CAMPURAN per tabel —
 *   cek pemilik satu tabel `Agent` saja tidak cukup, karena `Agent`
 *   boleh saja milik role tenant sementara `Membership` milik `woork`.)
 *
 * Bila deploy gagal P3009 (migrasi tercatat GAGAL di _prisma_migrations),
 * jalankan `migrate resolve --rolled-back` untuk migrasi YANG GAGAL itu
 * (nama di-parse dari pesan error — bisa lebih dari satu, dan bisa
 * berbeda dari migrasi target) lalu coba deploy sekali lagi dengan URL
 * yang sama. Bila deploy ulang sesudah resolve itu gagal lagi P3018/42501
 * (jalur tenant, tabel milik peran lain), resolve dulu migrasi yang BARU
 * gagal dalam percobaan itu (nama di-parse dari pesan P3018 — percobaan
 * deploy yang gagal MENCATAT baris GAGAL BARU di _prisma_migrations,
 * jadi tanpa resolve ini admin deploy akan P3009 lagi; ini BUKAN resolve
 * kedua atas baris lama yang sudah rolled_back), lalu deploy sebagai
 * admin. Bila deploy gagal P3018/42501 (role deploy bukan pemilik salah
 * satu tabel — kepemilikan campuran), resolve migrasi YANG GAGAL itu
 * (nama di-parse dari pesan error, bisa berbeda dari migrasi target)
 * lalu coba deploy sekali lagi SEBAGAI ADMIN (sekaligus menjalankan
 * grant admin-path). Mengembalikan URL yang dipakai deploy (pemilik
 * tabel) + apakah migrasi diterapkan — pemanggil memakai URL itu untuk
 * langkah lanjutan (grant backup reader, hitung tabel).
 */
export async function deployTenantMigrationAdaptive(args: {
  code: string;
  tenantUrl: string;
  migration: string;
}): Promise<{ applied: boolean; deployUrl: string }> {
  const adminUrl = adminConnectionStringForDb(args.code);
  const adminUser = adminDbUser();
  let deployUrl = args.tenantUrl;
  let adminPath = false;
  try {
    // Kepemilikan tabel di PC bisa CAMPURAN per tabel (tabel hasil
    // restore dimiliki `woork`, tabel baru milik role tenant) — cek
    // pemilik satu tabel saja tidak cukup. Bila ADA SATU tabel pun di
    // skema public yang pemiliknya bukan role tenant → deploy sebagai
    // admin (murah: satu query hitung).
    const escapedCode = args.code.replace(/'/g, "''");
    const foreignOwned = await runPsql(
      adminUrl,
      `SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tableowner <> '${escapedCode}'`,
    );
    if (Number(foreignOwned) > 0) {
      deployUrl = adminUrl;
      adminPath = true;
      console.log(`[deploy] ${args.code}: ${foreignOwned} tabel dimiliki peran lain (bukan role tenant) — deploy sebagai admin`);
    }
  } catch (e: any) {
    // Bila pengecekan gagal (mis. admin tak bisa konek ke DB tenant,
    // atau psql tidak ada di PATH), pakai jalur lama (deploy sebagai
    // role tenant) apa adanya — tapi JANGAN diam-diam: koneksi admin
    // yang rusak harus terlihat di log, kalau tidak deploy bisa gagal
    // 42501 tanpa petunjuk.
    console.warn(
      `[deploy] ${args.code}: PERINGATAN — cek pemilik tabel gagal (${String(e?.message ?? e).slice(0, 200)}); lanjut deploy sebagai role tenant`,
    );
  }
  let out: string;
  try {
    out = await runTenantMigrateDeploy(deployUrl);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (msg.includes('P3009')) {
      // Ada migrasi yang tercatat GAGAL di _prisma_migrations. Resolve
      // migrasi YANG GAGAL itu — namanya di-parse dari pesan error
      // (bisa lebih dari satu, urut kemunculan), karena bisa berbeda
      // dari args.migration yang bernilai migrasi terbaru yang belum
      // pernah diterapkan; resolve terhadapnya selalu P3011 (insiden PC
      // 2026-12-05: yang gagal 20261205110000_sidebar_favorites,
      // sementara args.migration 20261205113000_sidebar_favorites_nullable).
      const failedMigrations = parseFailedMigrationNames(msg, args.migration);
      console.log(
        `[deploy] ${args.code}: P3009 — migrasi tercatat gagal, resolve --rolled-back ${failedMigrations.join(', ')} lalu coba deploy lagi`,
      );
      for (const m of failedMigrations) {
        await runTenantMigrateResolve(deployUrl, m);
      }
      try {
        out = await runTenantMigrateDeploy(deployUrl);
      } catch (e2: any) {
        const msg2 = String(e2?.message ?? e2);
        if (msg2.includes('P3018') || msg2.includes('42501') || msg2.includes('must be owner of table')) {
          // Deploy ulang sesudah resolve gagal lagi karena kepemilikan
          // (jalur tenant, tabel milik peran lain). Percobaan deploy
          // yang gagal itu MENCATAT baris GAGAL BARU di
          // _prisma_migrations untuk migrasi yang sedang diterapkan —
          // terbukti di simulasi scratch: tanpa resolve atas baris baru
          // ini, admin deploy langsung P3009 lagi (hanya atas migrasi
          // itu). Jadi resolve dulu migrasi yang BARU gagal itu (nama
          // di-parse dari pesan P3018, fallback ke migrasi pertama yang
          // di-resolve tadi) sebagai admin, lalu deploy sebagai admin.
          // Ini BUKAN resolve kedua atas baris lama (yang sudah
          // rolled_back dan tidak akan P3011) — ini resolve atas baris
          // gagal baru hasil percobaan deploy barusan.
          const freshMatch = msg2.match(/Migration name: (\S+)/);
          const freshFailed = freshMatch?.[1] ?? failedMigrations[0];
          console.log(`[deploy] ${args.code}: P3018 sesudah resolve — resolve --rolled-back ${freshFailed} lalu deploy sebagai admin`);
          await runTenantMigrateResolve(adminUrl, freshFailed);
          deployUrl = adminUrl;
          adminPath = true;
          out = await runTenantMigrateDeploy(deployUrl);
        } else {
          throw e2;
        }
      }
    } else if (msg.includes('P3018') || msg.includes('42501') || msg.includes('must be owner of table')) {
      // Role deploy bukan pemilik salah satu tabel (kepemilikan campuran
      // di PC — insiden 2026-12-05). Migrasi yang gagal kini tercatat
      // GAGAL di _prisma_migrations, jadi resolve dulu migrasi YANG
      // GAGAL itu — namanya di-parse dari pesan error, karena bisa
      // berbeda dari args.migration yang bernilai migrasi terbaru —
      // lalu deploy ulang sebagai admin (adminPath = true supaya grant
      // admin-path di bawah tetap jalan).
      const failedMatch = msg.match(/Migration name: (\S+)/);
      const failedMigration = failedMatch?.[1] ?? args.migration;
      console.log(`[deploy] ${args.code}: P3018/42501 — bukan pemilik tabel, resolve --rolled-back ${failedMigration} lalu coba deploy lagi sebagai admin`);
      await runTenantMigrateResolve(adminUrl, failedMigration);
      deployUrl = adminUrl;
      adminPath = true;
      out = await runTenantMigrateDeploy(deployUrl);
    } else {
      throw e;
    }
  }
  const applied = out.includes(args.migration);
  if (adminPath) {
    // Tabel baru dimiliki admin — beri hak ke role tenant agar runtime
    // aplikasi (role tenant) tetap bisa baca/tulis, sekarang dan untuk
    // tabel yang dibuat admin belakangan.
    await runPsql(
      adminUrl,
      `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public TO "${args.code}"`,
    );
    await runPsql(adminUrl, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${args.code}"`);
    await runPsql(
      adminUrl,
      `ALTER DEFAULT PRIVILEGES FOR ROLE "${adminUser}" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES TO "${args.code}"`,
    );
    await runPsql(
      adminUrl,
      `ALTER DEFAULT PRIVILEGES FOR ROLE "${adminUser}" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${args.code}"`,
    );
  }
  return { applied, deployUrl };
}

// ---------------------------------------------------------------------------
// Per-tenant Prisma clients (tenant schema), cached by tenant code.
// Same global-cache pattern as lib/db.ts / lib/tenant/master.ts.
// ---------------------------------------------------------------------------
const tenantClients = new Map<string, PrismaClient>();
/** Terakhir client dipakai (ms sejak epoch), per kode tenant. */
const tenantClientLastUsed = new Map<string, number>();
/** Query yang sedang berjalan per kode tenant (B-6: client aktif tidak
 *  pernah dieviksi di tengah query). */
const tenantClientInFlight = new Map<string, number>();
/** Batas idle sebelum client dieviksi (30 menit, rekomendasi audit §2.3). */
const TENANT_CLIENT_IDLE_MS = 30 * 60 * 1000;

/** Handler yang dipanggil saat satu client dieviksi (didaftarkan resolver). */
let evictedHandler: ((code: string) => void) | null = null;
/**
 * Daftarkan handler eviksi — dipakai lib/tenant/resolver.ts untuk menghapus
 * entri cache-nya sendiri (resolvedClients/tenantInfoCache), karena resolver
 * memegang referensi client yang sama. Tanpa ini, proxy tetap memakai
 * client yang sudah di-disconnect (cache resolver tidak tahu eviksi).
 */
export function onTenantClientEvicted(handler: (code: string) => void): void {
  evictedHandler = handler;
}

/**
 * Eviksi malas (P2-5): putuskan client tenant yang tidak dipakai lebih
 * dari TENANT_CLIENT_IDLE_MS. Dijalankan saat getTenantClient dipanggil —
 * tanpa timer global/setInterval. Client yang sedang diminta (exceptCode)
 * tidak pernah dieviksi; client lain hanya dieviksi bila lastUsed-nya
 * sudah lewat batas (request yang sedang berjalan selalu memperbarui
 * lastUsed di awal resolve, jadi tidak ikut terhapus).
 */
export function evictIdleClients(exceptCode: string): void {
  const now = Date.now();
  for (const [code, client] of tenantClients) {
    if (code === exceptCode) continue;
    // B-6: query masih berjalan -> jangan disconnect; segarkan
    // lastUsed supaya dievaluasi lagi nanti.
    if ((tenantClientInFlight.get(code) ?? 0) > 0) {
      tenantClientLastUsed.set(code, now);
      continue;
    }
    const lastUsed = tenantClientLastUsed.get(code) ?? 0;
    if (now - lastUsed <= TENANT_CLIENT_IDLE_MS) continue;
    tenantClients.delete(code);
    tenantClientLastUsed.delete(code);
    try {
      evictedHandler?.(code);
    } catch {
      // Handler eviksi tidak boleh menggagalkan pemakaian client lain.
    }
    // Jangan tunggu disconnect — client ini sudah idle >30 menit; tutup
    // pool-nya di latar belakang.
    void client.$disconnect().catch(() => {});
  }
}

/**
 * B-6: tandai client tenant baru saja dipakai. Dipanggil jalur cache
 * resolver + proxy lib/db.ts pada SETIAP akses query — sebelumnya
 * lastUsed hanya diperbarui getTenantClient (jalur resolve awal),
 * sehingga tenant yang aktif terus tetap dieviksi tiap ±30 menit.
 */
export function touchTenantClient(code: string, at: number = Date.now()): void {
  if (tenantClients.has(code)) tenantClientLastUsed.set(code, at);
}

/** B-6: mulai/selesai satu query tenant (dipakai proxy lib/db.ts). */
export function beginTenantClientUse(code: string): void {
  tenantClientInFlight.set(code, (tenantClientInFlight.get(code) ?? 0) + 1);
  touchTenantClient(code);
}
export function endTenantClientUse(code: string): void {
  const n = (tenantClientInFlight.get(code) ?? 1) - 1;
  if (n <= 0) tenantClientInFlight.delete(code);
  else tenantClientInFlight.set(code, n);
  touchTenantClient(code);
}

/** Untuk verifikasi: apakah client kode ini ada di cache. */
export function hasTenantClient(code: string): boolean {
  return tenantClients.has(code);
}

function tenantCodeFromUrl(tenantUrl: string): string {
  return new URL(tenantUrl).pathname.replace(/^\//, '');
}

/** Get (or create) the cached Prisma client for one tenant database. */
export function getTenantClient(tenantUrl: string): PrismaClient {
  const code = tenantCodeFromUrl(tenantUrl);
  const existing = tenantClients.get(code);
  tenantClientLastUsed.set(code, Date.now());
  if (existing) {
    evictIdleClients(code);
    return existing;
  }
  const client = new PrismaClient({
    datasourceUrl: withPoolLimit(tenantUrl),
    log: ['error'],
  });
  tenantClients.set(code, client);
  evictIdleClients(code);
  return client;
}

/** Disconnect and drop the cached client for a tenant code. */
export async function disconnectTenantClient(code: string): Promise<void> {
  const client = tenantClients.get(code);
  if (!client) return;
  tenantClients.delete(code);
  tenantClientLastUsed.delete(code);
  try {
    await client.$disconnect();
  } catch {
    // Already disconnected — ignore.
  }
}
