// Terapkan migrasi tenant Fase 3 CRM
// (20261211190000_crm_fase3_company_custom_import_merge_identity)
// ke SEMUA database tenant aktif + registry + hak baca backup —
// pola scripts/apply-crm-fase2-migration.ts.
//
// Indeks UNIK parsial telepon/email ternormalisasi dipasang per
// tenant HANYA bila audit duplikat bersih. Bila duplikat nyata ada
// (mis. produksi PC), indeks DITUNDA untuk tenant itu dan jumlah
// grup duplikat dilaporkan — data user tidak di-merge/dihapus
// otomatis; jalur merge UI yang menyelesaikan, lalu script ini
// dijalankan ulang.
//
// Dijalankan: npx tsx --env-file=.env scripts/apply-crm-fase3-migration.ts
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

const MIGRATION = '20261211190000_crm_fase3_company_custom_import_merge_identity';

async function main(): Promise<void> {
  const latest = latestTenantMigrationVersion();
  console.log(`[apply-migration] migrasi target ${MIGRATION}; terbaru di repo: ${latest}`);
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
  let indexDeferred = 0;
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
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('Company','CustomerCustomFieldDef','CustomerCustomValue','CustomerImportBatch','CustomerMergeLog')`,
      );
      // Agregat backfill (tanpa data pribadi).
      const agg = await runPsql(
        deployUrl,
        `SELECT (SELECT count(*) FROM "Company") || '/' ||
                (SELECT count(*) FROM "Customer" WHERE "companyId" IS NOT NULL) || '/' ||
                (SELECT count(*) FROM "Customer" WHERE "channelIdentity" IS NOT NULL) || '/' ||
                (SELECT count(*) FROM "Customer" WHERE "phone" ILIKE 'meta:%')`,
      );
      // Audit duplikat ternormalisasi -> indeks unik parsial bersyarat.
      const dupRaw = await runPsql(
        deployUrl,
        `SELECT
           (SELECT count(*) FROM (SELECT 1 FROM "Customer" WHERE "phoneNormalized" IS NOT NULL GROUP BY "organizationId","phoneNormalized" HAVING count(*)>1) s) || '/' ||
           (SELECT count(*) FROM (SELECT 1 FROM "Customer" WHERE "emailNormalized" IS NOT NULL GROUP BY "organizationId","emailNormalized" HAVING count(*)>1) s)`,
      );
      const [phoneDupGroups, emailDupGroups] = String(dupRaw).trim().split('/').map(Number);
      let indexStatus: string;
      if (phoneDupGroups === 0 && emailDupGroups === 0) {
        await runPsql(
          deployUrl,
          `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_org_phoneNormalized_unique" ON "Customer"("organizationId","phoneNormalized") WHERE "phoneNormalized" IS NOT NULL`,
        );
        await runPsql(
          deployUrl,
          `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_org_emailNormalized_unique" ON "Customer"("organizationId","emailNormalized") WHERE "emailNormalized" IS NOT NULL`,
        );
        indexStatus = 'indeks unik parsial TERPASANG';
      } else {
        indexDeferred++;
        indexStatus = `indeks unik DITUNDA (grup duplikat telepon=${phoneDupGroups}, email=${emailDupGroups}; selesaikan via merge UI lalu jalankan ulang script ini)`;
      }
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk = tableCount === EXPECTED_TABLE_COUNT && Number(newTables) === 5;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), tabel baru=${newTables}/5, backfill company/tautan/identitasMeta/phoneMetaSisa=${String(agg).trim()}, ${indexStatus} ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
  console.log(
    `[apply-migration] selesai: ${ok} OK, ${failed} gagal/dilewati, indeks unik ditunda di ${indexDeferred} tenant`,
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
