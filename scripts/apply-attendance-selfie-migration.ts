// Terapkan migrasi tenant Absensi Selfie Fase 1
// (20261209161000_attendance_selfie: AttendanceSetting.requireSelfie
// BOOLEAN NOT NULL DEFAULT false + AttendanceRecord.checkInPhotoPath /
// checkOutPhotoPath TEXT nullable, mengikuti pola dashboard customization)
// ke SEMUA database tenant yang ada + update registry.migrationVersion +
// beri hak baca backup (woo) atas kolom baru — pola yang sama dengan
// scripts/apply-dashboard-customization-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-attendance-selfie-migration.ts
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum tercatat
// di _prisma_migrations; registry + grant diulang aman.
// DAMPAK: HANYA tambah kolom — jumlah tabel TIDAK berubah.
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

const MIGRATION = '20261209161000_attendance_selfie';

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
      const hasSelfie = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'AttendanceSetting' AND column_name = 'requireSelfie'`,
      );
      const hasInPhoto = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'AttendanceRecord' AND column_name = 'checkInPhotoPath'`,
      );
      const hasOutPhoto = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'AttendanceRecord' AND column_name = 'checkOutPhotoPath'`,
      );
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk =
        tableCount === EXPECTED_TABLE_COUNT &&
        Number(hasSelfie) === 1 &&
        Number(hasInPhoto) === 1 &&
        Number(hasOutPhoto) === 1;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), requireSelfie=${hasSelfie}, checkInPhotoPath=${hasInPhoto}, checkOutPhotoPath=${hasOutPhoto} ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
