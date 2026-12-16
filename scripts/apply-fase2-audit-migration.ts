// Terapkan migrasi tenant Fase 2 audit 2026-12-16
// (20261216100000_fase2_sesi_token_hash: kolom cermin User.tokenVersion
// + hash token E-Sign/MEET yang tersimpan) ke SEMUA database tenant
// AKTIF + update registry.migrationVersion + hak baca backup — pola
// scripts/apply-sidebar-favorites-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-fase2-audit-migration.ts
// Idempoten: migrate deploy hanya menerapkan yang belum tercatat;
// UPDATE hash ber-guard regex UUID (hash tidak ter-hash dua kali).
// DAMPAK: tambah 1 kolom + hash token lama; jumlah tabel TIDAK berubah.
// Deploy PC: jalankan script ini SEBELUM build/start kode Fase 2
// (sesudah db:deploy:master + db:deploy legacy + generate semua client).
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

const MIGRATION = '20261216100000_fase2_sesi_token_hash';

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
      // Hak baca backup (pola provisioning): kolom baru harus bisa dibaca woo.
      await runPsql(deployUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${backupReader}"`);
      await runPsql(deployUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${backupReader}"`);
      const tablesRaw = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      const tableCount = Number(tablesRaw);
      const hasColumn = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'tokenVersion'`,
      );
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk = tableCount === EXPECTED_TABLE_COUNT && Number(hasColumn) === 1;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), tokenVersion=${hasColumn} ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
      );
      if (!countOk) failed++;
      else ok++;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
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
  console.error('[apply-migration] GAGAL:', e?.message ?? e);
  try {
    await masterPrisma.$disconnect();
  } catch {
    /* abaikan */
  }
  process.exit(1);
});
