// One-off helper for the PC-server migration (2026-11-30): create the
// per-tenant database roles + grants for tenant databases that were
// restored from --no-owner dumps.
//
// Background: pg_dump does not dump roles (they are cluster-global), so
// after restoring the 7 tenant dumps on the PC the roles `woork_t_*`
// do not exist and the app cannot log in to any tenant DB ("credentials
// for `woork_t_*` are not valid"). The passwords live encrypted in
// woork_master.TenantDatabaseRegistry (decrypted here with
// MASTER_ENCRYPTION_KEY from .env) — they are never printed.
//
// Per tenant this runs, as the admin user from DATABASE_URL (`woork`):
//   1. CREATE ROLE "<code>" LOGIN PASSWORD '<registry password>'
//      (or ALTER ROLE ... WITH PASSWORD if the role already exists)
//   2. GRANT CONNECT ON DATABASE "<code>" TO "<code>"
//   3. GRANT USAGE, CREATE ON SCHEMA public TO "<code>"
//   4. GRANT SELECT/INSERT/UPDATE/DELETE on existing tables + usage on
//      sequences to the role, + ALTER DEFAULT PRIVILEGES for future
//      tables (the restored tables are owned by `woork`, unlike on the
//      VM where migrate deploy created them as the tenant role)
//   5. As the tenant role: default privileges so `woork` keeps SELECT
//      on tables the tenant role creates later (10-min tenant backup).
//
// Usage (from the repo root, with psql on PATH):
//   set PATH=C:\Program Files\PostgreSQL\18\bin;%PATH%
//   npx tsx scripts/tmp-fix-tenant-roles-pc.ts
// Delete this file after a successful run.
import { masterPrisma } from '../lib/tenant/master';
import { decryptSecret } from '../lib/tenant/crypto';
import {
  adminConnectionString,
  adminConnectionStringForDb,
  adminDbUser,
  runPsql,
  tenantConnectionString,
} from '../lib/tenant/tenant-db';

function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function main(): Promise<void> {
  const admin = adminDbUser();
  const tenants = await masterPrisma.tenant.findMany({
    include: { registry: true },
    orderBy: { createdAt: 'asc' },
  });
  let ok = 0;
  let failed = 0;
  for (const t of tenants) {
    const code = t.tenantCode;
    if (!t.registry?.secretReference) {
      console.log(`[${code}] LEWATI — registry/secret tidak ada`);
      failed++;
      continue;
    }
    try {
      const password = decryptSecret(t.registry.secretReference);
      const adminConn = adminConnectionString();
      const roleExists =
        (await runPsql(adminConn, `SELECT count(*) FROM pg_roles WHERE rolname = '${code}'`)) === '1';
      if (!roleExists) {
        await runPsql(adminConn, `CREATE ROLE "${code}" LOGIN PASSWORD ${sqlQuote(password)}`);
        console.log(`[${code}] role dibuat`);
      } else {
        await runPsql(adminConn, `ALTER ROLE "${code}" WITH PASSWORD ${sqlQuote(password)}`);
        console.log(`[${code}] role sudah ada — password di-reset ke registry`);
      }
      await runPsql(adminConn, `GRANT CONNECT ON DATABASE "${code}" TO "${code}"`);
      await runPsql(
        adminConnectionStringForDb(code),
        `GRANT USAGE, CREATE ON SCHEMA public TO "${code}"`,
      );
      const dbConn = adminConnectionStringForDb(code);
      await runPsql(dbConn, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${code}"`);
      await runPsql(dbConn, `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${code}"`);
      await runPsql(dbConn, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${code}"`);
      await runPsql(dbConn, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO "${code}"`);
      const tenantUrl = tenantConnectionString(code, password);
      await runPsql(tenantUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${admin}"`);
      await runPsql(tenantUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${admin}"`);
      await runPsql(tenantUrl, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "${admin}"`);
      await runPsql(tenantUrl, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO "${admin}"`);
      console.log(`[${code}] OK — role + grant selesai`);
      ok++;
    } catch (e: any) {
      console.log(`[${code}] GAGAL — ${String(e?.message ?? e).slice(0, 300)}`);
      failed++;
    }
  }
  console.log(`[fix-tenant-roles] selesai: ${ok} OK, ${failed} gagal/dilewati`);
  await masterPrisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('[fix-tenant-roles] FATAL:', e);
  process.exit(1);
});
