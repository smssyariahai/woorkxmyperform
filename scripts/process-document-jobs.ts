// Proses antrean kompresi PDF (Fase 4, Company Management 2.1).
//
// Memproses, per tenant ACTIVE: semua job QUEUED + job FAILED yang masih
// boleh retry (attempts < 3) dan sudah lewat backoff-nya, plus reset job
// aktif yang sudah basi (>10 menit — sisa crash/restart server).
// Dijalankan manual atau cron, mis. tiap 5 menit:
//   npx tsx scripts/process-document-jobs.ts [TENANT_CODE?]
// Tanpa argumen: semua tenant ACTIVE. Dengan argumen: hanya tenant itu.
// Idempotent + aman dijalankan bersamaan dengan worker fire-and-forget
// dari route (klaim job atomik — hanya satu pemroses per job).
// Keluar 0 bila semua tenant selesai tanpa error fatal; 1 bila ada
// tenant yang gagal diproses (job gagal individual TIDAK membuat exit 1
// — kegagalannya sudah tercatat di job itu sendiri).
import { masterPrisma } from '../lib/tenant/master';
import { processPendingDocumentJobs } from '../lib/perusahaan/pdf-worker';

async function main(): Promise<void> {
  const onlyCode = process.argv[2]?.trim() || null;
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE', ...(onlyCode ? { tenantCode: onlyCode } : {}) },
    select: { tenantCode: true },
    orderBy: { createdAt: 'asc' },
  });
  if (tenants.length === 0) {
    console.log(`[pdf-jobs] tidak ada tenant ACTIVE${onlyCode ? ` dengan kode ${onlyCode}` : ''} — lewati`);
    await masterPrisma.$disconnect();
    process.exit(0);
  }
  let failedTenants = 0;
  for (const t of tenants) {
    try {
      const s = await processPendingDocumentJobs(t.tenantCode);
      console.log(
        `[pdf-jobs] ${t.tenantCode}: diproses=${s.processed} selesai=${s.completed} gagal=${s.failed} dilewati=${s.skipped}`,
      );
    } catch (e: unknown) {
      failedTenants++;
      console.log(`[pdf-jobs] ${t.tenantCode}: GAGAL — ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`[pdf-jobs] selesai: ${tenants.length - failedTenants}/${tenants.length} tenant OK`);
  await masterPrisma.$disconnect();
  process.exit(failedTenants > 0 ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[pdf-jobs] GAGAL:', e?.message ?? e);
  try {
    await masterPrisma.$disconnect();
  } catch {
    /* abaikan */
  }
  process.exit(1);
});
