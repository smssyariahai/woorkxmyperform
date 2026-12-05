// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
//
// PERHATIAN (2026-11-30): angka Kantor di sini WAJIB dari master Tenant,
// bukan legacy Organization. Tenant Jalur B (pendaftaran biasa) TIDAK punya
// baris legacy (Tenant.legacyOrganizationId NULL), jadi hitungan legacy
// melewatkan mereka — PT Aksara dkk. tidak pernah muncul di dashboard.
// Pengguna & audit tetap dari legacy (metrik platform).
import { legacyPrisma as prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { countTenantUsers } from '@/lib/super/tenant-user-count';
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/** GET /api/super/stats — statistik global untuk dashboard Administrator Pusat. */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_VIEW', req);
    const [offices, activeOffices, users, memberships, auditToday] = await Promise.all([
      masterPrisma.tenant.count({ where: { tenantStatus: { not: 'DELETED' } } }),
      masterPrisma.tenant.count({ where: { tenantStatus: 'ACTIVE' } }),
      prisma.user.count(),
      prisma.membership.count({ where: { status: 'ACTIVE' } }),
      prisma.auditLog.count({
        where: { createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
      }),
    ]);
    const recentOffices = await masterPrisma.tenant.findMany({
      where: { tenantStatus: { not: 'DELETED' } },
      orderBy: { createdAt: 'desc' },
      // Tanpa batas: dashboard menampilkan SEMUA kantor (bukan 5 terbaru).
      select: { id: true, companyName: true, companySlug: true, tenantCode: true, tenantStatus: true, createdAt: true },
    });
    // Jumlah pengguna aktif per tenant (Membership ACTIVE di DB tenant,
    // lihat lib/super/tenant-user-count.ts) — paralel; helper tidak pernah
    // throw, tenant yang DB-nya tidak terbaca mendapat null ('—' di UI).
    const userCounts = await Promise.all(
      recentOffices.map((o) => countTenantUsers(o.tenantCode, o.id)),
    );
    return apiOk({
      offices,
      activeOffices,
      users,
      activeMemberships: memberships,
      auditToday,
      recentOffices: recentOffices.map((o, i) => ({
        id: o.id,
        name: o.companyName,
        slug: o.companySlug,
        isActive: o.tenantStatus === 'ACTIVE',
        userCount: userCounts[i],
        createdAt: o.createdAt,
      })),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat statistik.', 500);
  }
}
