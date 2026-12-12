// Terapkan migrasi tenant Fase 1 Inbox milestone B
// (20261211144500_inbox_fase1_conversation: Conversation.priority +
// snoozedUntil, tabel ConversationTag, indeks filter/pencarian, backfill
// status OPEN/WAITING/CLOSED -> NEW/IN_PROGRESS/RESOLVED) ke SEMUA
// database tenant aktif + update registry.migrationVersion + hak baca
// backup — pola scripts/apply-note-conversation-migration.ts.
//
// Dijalankan sekali: npx tsx --env-file=.env scripts/apply-inbox-fase1-migration.ts
// Idempotent: migrate deploy hanya menerapkan migrasi yang belum
// tercatat; hitungan backfill "sebelum" pada jalan ulang = 0.
// ADITIF: server lama yang berjalan tidak rusak.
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

const MIGRATION = '20261211144500_inbox_fase1_conversation';

async function countNonCanonical(url: string): Promise<{ open: number; waiting: number; closed: number }> {
  const raw = await runPsql(
    url,
    `SELECT status || '=' || count(*) FROM "Conversation" WHERE status IN ('OPEN','WAITING','CLOSED') GROUP BY status`,
  );
  const out = { open: 0, waiting: 0, closed: 0 };
  for (const line of String(raw).split('\n').map((s) => s.trim()).filter(Boolean)) {
    const [status, n] = line.split('=');
    if (status === 'OPEN') out.open = Number(n);
    if (status === 'WAITING') out.waiting = Number(n);
    if (status === 'CLOSED') out.closed = Number(n);
  }
  return out;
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
  let backfilled = 0;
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
      // Hitung baris non-kanonis SEBELUM deploy agar jumlah backfill
      // terlaporkan apa adanya (deploy menjalankan UPDATE-nya).
      const before = await countNonCanonical(url).catch(() => ({ open: 0, waiting: 0, closed: 0 }));
      const { applied: wasApplied, deployUrl } = await deployTenantMigrationAdaptive({
        code,
        tenantUrl: url,
        migration: MIGRATION,
      });
      const applied = wasApplied ? 'diterapkan' : 'sudah ada';
      if (wasApplied) backfilled += before.open + before.waiting + before.closed;
      await runPsql(deployUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${backupReader}"`);
      await runPsql(deployUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${backupReader}"`);
      const tablesRaw = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      const tableCount = Number(tablesRaw);
      const colsRaw = await runPsql(
        deployUrl,
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Conversation' AND column_name IN ('priority','snoozedUntil') ORDER BY 1`,
      );
      const cols = String(colsRaw).split('\n').map((s) => s.trim()).filter(Boolean);
      const joinTable = await runPsql(
        deployUrl,
        `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ConversationTag'`,
      );
      const after = await countNonCanonical(deployUrl);
      const afterTotal = after.open + after.waiting + after.closed;
      await masterPrisma.tenantDatabaseRegistry.update({
        where: { tenantId: t.id },
        data: { migrationVersion: latest },
      });
      const countOk =
        tableCount === EXPECTED_TABLE_COUNT &&
        cols.length === 2 &&
        Number(joinTable) === 1 &&
        afterTotal === 0;
      console.log(
        `[apply-migration] ${code}: ${applied}, tabel=${tableCount} (harap ${EXPECTED_TABLE_COUNT}), kolom=[${cols.join(',')}], ConversationTag=${joinTable}, backfill OPEN=${before.open} WAITING=${before.waiting} CLOSED=${before.closed}, sisa non-kanonis=${afterTotal} ${countOk ? 'OK' : 'MISMATCH'}, registry=${latest}`,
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
    `[apply-migration] selesai: ${ok} OK, ${failed} gagal/dilewati, total baris ter-backfill=${backfilled}`,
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
