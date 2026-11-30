import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';

export const dynamic = 'force-dynamic';

/**
 * GET /api/super/tenants/summary — kartu ringkasan untuk /admin/tenants.
 * Semua angka dihitung langsung dari master DB (masterPrisma.tenant),
 * tanpa dummy.
 *
 * Definisi (eksplisit):
 * - total: semua baris Tenant.
 * - active: tenantStatus = 'ACTIVE'.
 * - inactive: tenantStatus != 'ACTIVE' — mencakup SUSPENDED, DEACTIVATED,
 *   DELETED, PENDING_PROVISIONING, PROVISIONING, dan nilai lain yang
 *   mungkin muncul. Rincian per status dikembalikan di inactiveByStatus.
 * - databaseActive: databaseStatus = 'ACTIVE'. (Nilai yang benar-benar
 *   dipakai codebase: PROVISIONING / ACTIVE / FAILED — TIDAK ADA 'READY';
 *   lib/tenant/provisioning.ts menandai 'ACTIVE' saat provisioning DONE.)
 * - newThisMonth: createdAt >= awal bulan berjalan WIB (UTC+7, tanpa DST).
 * - subscribed: punya Subscription dengan lifecycleStatus TRIAL atau AKTIF
 *   (nilai enum: TRIAL/AKTIF/MENUNGGAK/DITANGGUHKAN/NONAKTIF/DIHAPUS —
 *   prisma/master/schema.prisma model Subscription).
 */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_VIEW', req);

    // Awal bulan berjalan WIB: WIB = UTC+7 tetap (tanpa DST).
    const now = new Date();
    const jakarta = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(now);
    const year = Number(jakarta.find((p) => p.type === 'year')?.value);
    const month = Number(jakarta.find((p) => p.type === 'month')?.value);
    const monthStartWib = new Date(Date.UTC(year, month - 1, 1) - 7 * 3600 * 1000);

    const [total, active, databaseActive, newThisMonth, subscribed, byStatus] =
      await Promise.all([
        masterPrisma.tenant.count(),
        masterPrisma.tenant.count({ where: { tenantStatus: 'ACTIVE' } }),
        masterPrisma.tenant.count({ where: { databaseStatus: 'ACTIVE' } }),
        masterPrisma.tenant.count({
          where: { createdAt: { gte: monthStartWib } },
        }),
        masterPrisma.tenant.count({
          where: {
            subscription: {
              lifecycleStatus: { in: ['TRIAL', 'AKTIF'] },
            },
          },
        }),
        masterPrisma.tenant.groupBy({
          by: ['tenantStatus'],
          _count: { _all: true },
        }),
      ]);

    const inactiveByStatus: Record<string, number> = {};
    for (const row of byStatus) {
      inactiveByStatus[row.tenantStatus] = row._count._all;
    }

    return apiOk({
      total,
      active,
      inactive: total - active,
      inactiveByStatus,
      databaseActive,
      newThisMonth,
      subscribed,
      monthStartWib: monthStartWib.toISOString(),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat ringkasan tenant.', 500);
  }
}
