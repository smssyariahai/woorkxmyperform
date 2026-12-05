// Jumlah pengguna aktif per tenant — WOORK Master Admin.
//
// "Pengguna" di sini = jumlah Membership berstatus ACTIVE di database
// tenant (organizationId = id master Tenant). Definisi ini sama dengan yang
// dipakai kuota pengguna (`countActiveMembers` di lib/subscription.ts dan
// lib/trial.ts) dan dengan halaman Pengguna tenant sendiri, yang menampilkan
// daftar Membership (pengguna yang dinonaktifkan = Membership INACTIVE).
// BUKAN hitungan PlatformUser master mentah-mentah: tidak semua
// PlatformUser punya Membership di tenant itu, dan sebaliknya akun tenant
// (mis. Owner hasil approve) selalu punya Membership.
//
// Pola: best-effort, mengikuti `getTenantOrgFields`
// (lib/super/tenant-org-filters.ts) — TIDAK PERNAH throw. Database tenant
// yang tidak terjangkau / gagal autentikasi sementara (pernah terjadi
// setelah reset VM) mengembalikan null, dan pemanggil menampilkan '—'
// untuk tenant itu saja — dashboard / daftar TIDAK BOLEH 500 gara-gara
// satu tenant.
import { getTenantClientForCode } from '@/lib/tenant/resolver';

/** Jumlah Membership ACTIVE di DB tenant, atau null bila tidak terbaca. */
export async function countTenantUsers(
  tenantCode: string,
  tenantId: string,
): Promise<number | null> {
  try {
    const client = await getTenantClientForCode(tenantCode);
    return await client.membership.count({
      where: { organizationId: tenantId, status: 'ACTIVE' },
    });
  } catch {
    return null;
  }
}
