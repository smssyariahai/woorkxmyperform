// Backfill jadwal rutinitas harian default §5 (Fase 2) untuk semua
// tenant ACTIVE: satu baris AgentWorkSchedule per tenant dengan nilai
// default yang sudah dikunci user 2026-12-02.
//
//   06:00-07:30 aktivitas pagi di Residence; 07:30-07:55 persiapan /
//   perjalanan ke kantor; 07:55-08:00 kumpul di ruang meeting;
//   08:00-08:10 Morning Briefing; 08:10-12:00 kerja/standby;
//   12:00-13:00 istirahat + salat; 13:00-17:00 kerja/standby;
//   17:00-17:15 persiapan pulang; 17:15-22:00 aktivitas bebas;
//   22:00-06:00 istirahat di Residence; salat ikut waktu aktual;
//   Senin-Jumat, Asia/Jakarta; salat 2 kelompok x 8, Jumat OFF.
//
// Dijalankan sekali setelah migrasi 20261202110000_daily_routine:
//   npx tsx scripts/backfill-daily-routine.ts
// Idempotent (upsert per organizationId): jalankan ulang aman — tenant
// yang sudah punya jadwal (mis. diubah admin lewat PUT /api/kantor/
// routine) TIDAK ditimpa; hanya tenant yang belum punya baris yang
// dibuat. organizationId = Tenant.id di master (id mirror org di tenant
// DB — sama seperti yang dipakai requireAuth).
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';

async function main(): Promise<void> {
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { id: true, tenantCode: true, companyName: true },
    orderBy: { createdAt: 'asc' },
  });
  if (tenants.length === 0) {
    console.log('[backfill-routine] tidak ada tenant ACTIVE — lewati');
    await masterPrisma.$disconnect();
    process.exit(0);
  }
  let created = 0;
  let existing = 0;
  let failed = 0;
  for (const t of tenants) {
    try {
      const client = await getTenantClientForCode(t.tenantCode);
      const row = await client.agentWorkSchedule.findUnique({
        where: { organizationId: t.id },
        select: { id: true },
      });
      if (row) {
        console.log(`[backfill-routine] ${t.tenantCode} (${t.companyName}): jadwal sudah ada — TIDAK ditimpa`);
        existing++;
        continue;
      }
      // Nilai default §5 hidup di model (Prisma @default) — create tanpa
      // field lain sudah menghasilkan jadwal default yang benar.
      await client.agentWorkSchedule.create({ data: { organizationId: t.id } });
      console.log(`[backfill-routine] ${t.tenantCode} (${t.companyName}): jadwal default §5 dibuat`);
      created++;
    } catch (e: any) {
      console.log(`[backfill-routine] ${t.tenantCode}: GAGAL — ${String(e?.message ?? e).slice(-1000)}`);
      failed++;
    }
  }
  console.log(`[backfill-routine] selesai: ${created} dibuat, ${existing} sudah ada, ${failed} gagal`);
  await masterPrisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[backfill-routine] GAGAL:', e?.message ?? e);
  try {
    await masterPrisma.$disconnect();
  } catch {
    /* abaikan */
  }
  process.exit(1);
});
