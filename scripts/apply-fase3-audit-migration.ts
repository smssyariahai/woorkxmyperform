// Terapkan migrasi tenant Fase 3 audit 2026-12-16
// (20261216110000_fase3_keandalan: klaim campaign B-3, dedupe pesan
// B-7, unique signer E-Sign B-10; 20261216110100_fase3_trigram_inbox:
// index pg_trgm pencarian inbox B-13) ke SEMUA database tenant
// AKTIF + update registry.migrationVersion + hak baca backup — pola
// scripts/apply-sidebar-favorites-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-fase3-audit-migration.ts
// Idempoten: migrate deploy hanya menerapkan yang belum tercatat;
// SQL memakai IF NOT EXISTS + dedupe tanda tangan ganda (simpan awal).
// DAMPAK: tambah kolom/index; jumlah tabel TIDAK berubah (tetap 168).
// Deploy PC: jalankan script ini SEBELUM build/start kode Fase 3
// (sesudah db:deploy:master + db:deploy legacy + generate semua client).
import { masterPrisma } from '../lib/tenant/master';
import { decryptSecret } from '../lib/tenant/crypto';
import {
  adminConnectionStringForDb,
  adminDbUser,
  deployTenantMigrationAdaptive,
  latestTenantMigrationVersion,
  runPsql,
  runTenantMigrateResolve,
  tenantConnectionString,
} from '../lib/tenant/tenant-db';
import { EXPECTED_TABLE_COUNT } from '../lib/tenant/provisioning';

const MIGRATION = '20261216110100_fase3_trigram_inbox';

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
      // B-13: CREATE EXTENSION pg_trgm butuh pemilik DB (admin) —
      // role tenant ditolak 42501. Buat extension sebagai admin dulu;
      // baris CREATE EXTENSION IF NOT EXISTS di migrasi jadi no-op.
      await runPsql(
        adminConnectionStringForDb(code),
        'CREATE EXTENSION IF NOT EXISTS pg_trgm',
      );
      let deployResult;
      try {
        deployResult = await deployTenantMigrationAdaptive({
          code,
          tenantUrl: url,
          migration: MIGRATION,
        });
      } catch (e: any) {
        // Percobaan sebelumnya bisa meninggalkan migrasi FAILED
        // (P3009). _prisma_migrations dimiliki role tenant, jadi
        // resolve --rolled-back harus sebagai tenant, bukan admin.
        const msg = String(e?.message ?? e);
        if (!/P3009|failed migration|42501|permission denied/i.test(msg)) throw e;
        await runTenantMigrateResolve(url, MIGRATION).catch(() => {});
        deployResult = await deployTenantMigrationAdaptive({
          code,
          tenantUrl: url,
          migration: MIGRATION,
        });
      }
      const { applied: wasApplied, deployUrl } = deployResult;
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
        `SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'CampaignRecipient' AND column_name IN ('claimedAt','claimToken')) OR (table_name = 'ConversationMessage' AND column_name = 'externalMessageId'))) + (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ConversationMessage_body_trgm_idx')`,
      );
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk = tableCount === EXPECTED_TABLE_COUNT && Number(hasColumn) === 4;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), kolom+indexFase3=${hasColumn}/4 ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
