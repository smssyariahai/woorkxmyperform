// Terapkan migrasi tenant 20261202120000_add_custom_industry_name
// (Fase 1 Company Management 2.1 — SATU KOLOM nullable customIndustryName
// di Organization) ke SEMUA database tenant ACTIVE staging + update
// registry.migrationVersion — pola yang sama dengan
// scripts/apply-daily-routine-migration.ts.
//
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum tercatat
// di _prisma_migrations; registry + grant diulang aman.
// Jumlah tabel TIDAK berubah (hanya tambah kolom) — tetap 142, JANGAN
// ubah EXPECTED_TABLE_COUNT.
//
// Dijalankan sekali di staging (VM ini): npx tsx scripts/apply-custom-industry-migration.ts
// JANGAN jalankan terhadap database produksi/PC.
import { masterPrisma } from '../lib/tenant/master';
import { decryptSecret } from '../lib/tenant/crypto';
import {
  adminDbUser,
  deployTenantMigrationAdaptive,
  latestTenantMigrationVersion,
  runPsql,
  tenantConnectionString,
} from '../lib/tenant/tenant-db';
import { EXPECTED_TABLE_COUNT } from '../lib/tenant/provisioning';

const MIGRATION = '20261202120000_add_custom_industry_name';

async function main(): Promise<void> {
  const latest = latestTenantMigrationVersion();
  console.log(`[apply-migration] migrasi target ${MIGRATION}; terbaru di repo: ${latest}`);
  if (latest !== MIGRATION) {
    console.log(`[apply-migration] PERINGATAN: migrasi terbaru bukan ${MIGRATION} — lanjut apa adanya`);
  }
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    include: { registry: true },
    orderBy: { createdAt: 'asc' },
  });
  if (tenants.length === 0) {
    console.log('[apply-migration] tidak ada tenant di master — lewati');
    await masterPrisma.$disconnect();
    process.exit(0);
  }
  const backupReader = adminDbUser();
  let ok = 0;
  let failed = 0;
  for (const t of tenants) {
    const code = t.tenantCode;
    if (!t.registry?.secretReference) {
      console.log(`[apply-migration] ${code}: registry/secret hilang — LEWATI`);
      failed++;
      continue;
    }
    try {
      const password = decryptSecret(t.registry.secretReference);
      const url = tenantConnectionString(code, password);
      const { applied: wasApplied, deployUrl } = await deployTenantMigrationAdaptive({
        code,
        tenantUrl: url,
        migration: MIGRATION,
      });
      const applied = wasApplied ? 'diterapkan' : 'sudah ada';
      await runPsql(deployUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${backupReader}"`);
      await runPsql(deployUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${backupReader}"`);
      const tablesRaw = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      const tableCount = Number(tablesRaw);
      const colRaw = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Organization' AND column_name = 'customIndustryName'`,
      );
      const hasColumn = Number(colRaw) === 1;
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk = tableCount === EXPECTED_TABLE_COUNT && hasColumn;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), customIndustryName=${hasColumn ? 'ADA' : 'HILANG'} ${countOk ? 'OK' : 'MISMATCH'}`,
      );
      if (!countOk) failed++;
      else ok++;
    } catch (e: unknown) {
      const msg = String((e as Error)?.message ?? e);
      const shown = msg.length > 3000 ? '…(dipotong) ' + msg.slice(-3000) : msg;
      console.log(`[apply-migration] ${code}: GAGAL — ${shown}`);
      failed++;
    }
  }
  console.log(`[apply-migration] selesai: ${ok} OK, ${failed} gagal/dilewati`);
  await masterPrisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[apply-migration] GAGAL:', (e as Error)?.message ?? e);
  try {
    await masterPrisma.$disconnect();
  } catch {
    /* abaikan */
  }
  process.exit(1);
});
