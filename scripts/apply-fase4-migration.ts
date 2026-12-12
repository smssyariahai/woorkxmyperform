// Terapkan migrasi tenant Fase 4 gabungan Inbox+CRM
// (20261211200000_fase4_laporan_csat_segmen_otomasi_crm: laporan,
// CSAT, opt-out segmen, otomasi CRM, riwayat stage/status) ke SEMUA database
// tenant aktif + update registry.migrationVersion + hak baca backup —
// pola scripts/apply-inbox-fase1-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-fase4-migration.ts
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum
// tercatat. ADITIF: server lama yang berjalan tidak rusak.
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

const MIGRATION = '20261211200000_fase4_laporan_csat_segmen_otomasi_crm';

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
      const newTables = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('ConversationStatusEvent','CsatSurvey','CrmStageEvent','CrmAutomationRule','CrmAutomationLog')`,
      );
      const colsRaw = await runPsql(
        deployUrl,
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'Conversation' AND column_name IN ('firstResponseAt','resolvedAt')) OR (table_name = 'Customer' AND column_name = 'waOptOut') OR (table_name = 'InboxSettings' AND column_name IN ('csatEnabled','csatQuestion','csatCooldownDays','csatWindowHours'))) ORDER BY 1`,
      );
      const cols = String(colsRaw).split('\n').map((s) => s.trim()).filter(Boolean);
      const backfill = await runPsql(
        deployUrl,
        `SELECT (SELECT count(*) FROM "Conversation" WHERE "firstResponseAt" IS NOT NULL) || '/' || (SELECT count(*) FROM "Conversation") || ' firstResponse, ' || (SELECT count(*) FROM "CrmStageEvent" WHERE source = 'BACKFILL_ACTIVITY') || ' stageEventBackfill, ' || (SELECT count(*) FROM "Conversation" WHERE status = 'RESOLVED' AND "resolvedAt" IS NULL) || ' resolvedTanpaBukti'`,
      );
      console.log(`[apply-migration] ${code}: backfill ${backfill}`);
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk =
        tableCount === EXPECTED_TABLE_COUNT && Number(newTables) === 5 && cols.length === 7;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), TabelFase4=${newTables}, kolom=[${cols.join(',')}] ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
