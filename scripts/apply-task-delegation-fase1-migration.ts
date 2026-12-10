// Terapkan migrasi tenant alur delegasi tugas berjenjang Fase 1
// (20261210110000_task_delegation_fase1: AgentTask.parentTaskId
// self-FK ON DELETE SET NULL + assignedByAgentId + deliveredAt +
// deliveredToAgentId + Department.headAgentId + 2 index) ke SEMUA
// database tenant yang ada + update registry.migrationVersion +
// beri hak baca backup (woo) atas kolom baru — pola yang sama dengan
// scripts/apply-agent-reports-to-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-task-delegation-fase1-migration.ts
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum tercatat
// di _prisma_migrations; registry + grant diulang aman.
// DAMPAK: HANYA tambah kolom + FK + index — jumlah tabel TIDAK berubah,
// semua nilai awal NULL (tidak ada data yang hilang/diubah).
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

const MIGRATION = '20261210110000_task_delegation_fase1';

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
      const colsRaw = await runPsql(
        deployUrl,
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'AgentTask' AND column_name IN ('parentTaskId','assignedByAgentId','deliveredAt','deliveredToAgentId')) OR (table_name = 'Department' AND column_name = 'headAgentId')) ORDER BY 1`,
      );
      const cols = String(colsRaw).split('\n').map((s) => s.trim()).filter(Boolean);
      const hasFk = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.table_constraints WHERE table_schema = 'public' AND table_name = 'AgentTask' AND constraint_type = 'FOREIGN KEY' AND constraint_name = 'AgentTask_parentTaskId_fkey'`,
      );
      const fkOnDelete = await runPsql(
        deployUrl,
        `SELECT delete_rule FROM information_schema.referential_constraints WHERE constraint_schema = 'public' AND constraint_name = 'AgentTask_parentTaskId_fkey'`,
      );
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk =
        tableCount === EXPECTED_TABLE_COUNT &&
        cols.length === 5 &&
        Number(hasFk) === 1 &&
        String(fkOnDelete).trim() === 'SET NULL';
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), kolom=${cols.length}/5 [${cols.join(',')}], fk=${hasFk}, onDelete=${String(fkOnDelete).trim()} ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
