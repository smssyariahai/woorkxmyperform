// Backfill permission Website Builder untuk tenant yang SUDAH ADA.
//
// Latar: kunci WEBSITE_VIEW / WEBSITE_MANAGE / WEBSITE_PUBLISH baru
// ditambahkan ke ROLE_PERMISSIONS (lib/permissions.ts) pada Fase 1
// Website Builder 2.0. Tenant BARU mendapatkannya otomatis lewat
// seedTenantDb saat provisioning, tetapi role OWNER/ADMIN di tenant
// lama dibuat SEBELUM kunci ini ada — baris RolePermission-nya tidak
// ada sehingga GET /api/website/* mengembalikan 500 (assertPermission
// melempar Response 403 yang tidak tertangani sebagai respons).
//
// Script ini idempotent (upsert): jalankan sekali di tiap server
// (staging + PC produksi) setelah deploy Fase 1:
//   npx tsx scripts/backfill-website-permissions.ts
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { ROLE_PERMISSIONS, PERMISSION_CATALOG } from '../lib/permissions';

const WEBSITE_KEYS = ['WEBSITE_VIEW', 'WEBSITE_MANAGE', 'WEBSITE_PUBLISH'] as const;

async function main(): Promise<void> {
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true, companyName: true },
    orderBy: { companyName: 'asc' },
  });
  for (const t of tenants) {
    const client = await getTenantClientForCode(t.tenantCode);
    let perms = 0;
    let links = 0;
    for (const key of WEBSITE_KEYS) {
      const catalog = PERMISSION_CATALOG.find((c) => c.key === key);
      const perm = await client.permission.upsert({
        where: { key },
        update: { module: catalog?.module ?? 'Website', description: catalog?.description ?? '' },
        create: { key, module: catalog?.module ?? 'Website', description: catalog?.description ?? '' },
      });
      perms++;
      // Role yang berhak atas kunci ini menurut ROLE_PERMISSIONS.
      const roleNames = Object.entries(ROLE_PERMISSIONS)
        .filter(([, keys]) => (keys as readonly string[]).includes(key))
        .map(([name]) => name);
      for (const roleName of roleNames) {
        const role = await client.role.findFirst({ where: { name: roleName } });
        if (!role) continue;
        await client.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
        links++;
      }
    }
    console.log(`- ${t.companyName}: permission upsert=${perms}, role links=${links}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await masterPrisma.$disconnect();
  });
