// Terapkan migrasi tenant Fase 1 CRM milestone C
// (20261211150000_crm_fase1_followup_reminder: FollowUp.remindedAt +
// completedAt nullable + index status/scheduledAt) ke SEMUA database
// tenant ACTIVE + kolom yang sama ke DB legacy (DATABASE_URL, aditif
// IF NOT EXISTS — cron calendar-reminders pass legacy membacanya) +
// update registry.migrationVersion + hak baca backup — pola
// scripts/apply-note-conversation-migration.ts.
//
// Sekalian BACKFILL sinkronisasi satu pipeline: Customer.stage
// pelanggan yang PUNYA lead dicerminkan dari LeadStage-nya
// (lib/crm/pipeline.ts; pelanggan tanpa lead tidak disentuh, stage
// lama tidak dihapus). Jumlah baris berubah dilaporkan per tenant.
//
// Jalankan sekali: npx tsx --env-file=.env scripts/apply-crm-fase1-migration.ts
// Idempotent: migrate deploy hanya menerapkan yang belum tercatat;
// backfill kedua kali mengubah 0 baris.
// DAMPAK: hanya tambah 2 kolom nullable + 1 index — tabel tetap 143,
// server lama yang berjalan tidak rusak.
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
import { LEAD_STAGE_TO_CUSTOMER_STAGE } from '../lib/crm/pipeline';

const MIGRATION = '20261211150000_crm_fase1_followup_reminder';

async function backfillStageSync(deployUrl: string): Promise<number> {
  let changed = 0;
  for (const [leadStage, customerStage] of Object.entries(LEAD_STAGE_TO_CUSTOMER_STAGE)) {
    const raw = await runPsql(
      deployUrl,
      `UPDATE "Customer" c SET "stage" = '${customerStage}'
       FROM "Lead" l JOIN "LeadStage" s ON s."id" = l."stageId"
       WHERE l."customerId" = c."id" AND s."name" = '${leadStage}'
         AND c."stage" <> '${customerStage}'`,
    );
    // psql -t -A mengembalikan "UPDATE n".
    const m = String(raw).match(/UPDATE\s+(\d+)/);
    changed += m ? Number(m[1]) : 0;
  }
  return changed;
}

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
  let backfillTotal = 0;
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
      const colsRaw = await runPsql(
        deployUrl,
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'FollowUp' AND column_name IN ('remindedAt','completedAt') ORDER BY 1`,
      );
      const cols = String(colsRaw).split('\n').map((s) => s.trim()).filter(Boolean);
      const backfilled = await backfillStageSync(deployUrl);
      backfillTotal += backfilled;
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk = tableCount === EXPECTED_TABLE_COUNT && cols.length === 2;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), kolom=${cols.length}/2 [${cols.join(',')}], backfill stage=${backfilled} baris ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
  // DB legacy: kolom sama, aditif. Gagal di sini dilaporkan tapi tidak
  // menggagalkan tenant (pass legacy cron punya try/catch sendiri).
  const legacyUrl = process.env.DATABASE_URL;
  if (legacyUrl) {
    try {
      await runPsql(
        legacyUrl,
        `ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "remindedAt" TIMESTAMP(3)`,
      );
      await runPsql(
        legacyUrl,
        `ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3)`,
      );
      await runPsql(
        legacyUrl,
        `CREATE INDEX IF NOT EXISTS "FollowUp_status_scheduledAt_idx" ON "FollowUp"("status", "scheduledAt")`,
      );
      const legacyBackfill = await backfillStageSync(legacyUrl);
      console.log(`[apply-migration] legacy: kolom OK, backfill stage=${legacyBackfill} baris`);
      backfillTotal += legacyBackfill;
    } catch (e: any) {
      console.log(`[apply-migration] legacy: GAGAL — ${String(e?.message ?? e).slice(-500)}`);
    }
  }
  console.log(
    `[apply-migration] selesai: ${ok} OK, ${failed} gagal/dilewati, backfill stage total ${backfillTotal} baris`,
  );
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
