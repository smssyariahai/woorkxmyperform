// Terapkan migrasi tenant 20261202090000_workstation_assignments (Fase 1
// rutinitas harian) ke SEMUA database tenant yang ada + update
// registry.migrationVersion + beri hak baca backup (woo) atas tabel baru —
// pola yang sama dengan scripts/apply-residence-migration.ts.
//
// Dijalankan sekali: npx tsx scripts/apply-workstation-migration.ts
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum tercatat
// di _prisma_migrations; registry + grant diulang aman.
//
// Perbaikan 2026-12-02 (insiden PC, P3009 + 42501): deploy memakai jalur
// adaptif (deployTenantMigrationAdaptive) — bila tabel dimiliki admin
// (DB hasil restore di PC) deploy jalan sebagai admin + grant ke role
// tenant; bila migrasi tercatat GAGAL, otomatis resolve --rolled-back
// lalu coba deploy sekali lagi.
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

const MIGRATION = '20261202090000_workstation_assignments';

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
      // Hak baca backup (pola provisioning): tabel baru harus bisa dibaca woo.
      // Pakai deployUrl (pemilik tabel) — di jalur admin, role tenant
      // tidak bisa GRANT atas tabel milik admin.
      await runPsql(deployUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${backupReader}"`);
      await runPsql(deployUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${backupReader}"`);
      const tablesRaw = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      const tableCount = Number(tablesRaw);
      // Registry = migrasi script ini (bukan `latest`): di PC, migrasi
      // Fase 2 (20261202110000) belum diterapkan saat script ini jalan,
      // jadi menulis `latest` akan mengklaim migrasi yang belum ada.
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: MIGRATION },
      });
      // Harapan jumlah tabel SETELAH deploy: `migrate deploy` menerapkan
      // SEMUA migrasi yang belum tercatat (bukan hanya migrasi script
      // ini) — jadi bila repo sudah berisi migrasi yang lebih baru
      // (mis. daily-routine Fase 2), hitungannya ikut migrasi terbaru
      // itu. Bandingkan dengan EXPECTED_TABLE_COUNT (saat ini 140),
      // bukan 137: 137 hanya benar bila migrasi workstation adalah yang
      // terbaru di repo (terbukti di PC 2026-12-02: deploy menerapkan
      // workstation + daily-routine sekaligus → 140 tabel, dan "harap
      // 137" salah lapor MISMATCH padahal migrasi berhasil).
      const countOk = tableCount === EXPECTED_TABLE_COUNT;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}) ${countOk ? 'OK' : 'MISMATCH'}, registry=${MIGRATION}`,
      );
      if (!countOk) failed++;
      else ok++;
    } catch (e: any) {
      // JANGAN dipotong 300 karakter seperti sebelumnya: pesan error
      // migrate deploy yang sebenarnya ada di AKHIR string (setelah
      // preamble "Applying migration..."), jadi potongan awal justru
      // menyembunyikan penyebab gagal. Tampilkan penuh (maks 3000
      // karakter terakhir bila sangat panjang).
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
