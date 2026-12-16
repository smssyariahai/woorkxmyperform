// Backfill permission PENGUMUMAN_MANAGE untuk tenant + legacy yang SUDAH ADA.
//
// Latar (Fase 1 audit 2026-12-16, K-8): route pengumuman kini menuntut
// PENGUMUMAN_MANAGE. Kunci ini baru ditambahkan ke ROLE_PERMISSIONS
// (OWNER/ADMIN/SUPERVISOR) — tenant baru mendapatkannya otomatis lewat
// seedTenantDb saat provisioning, tetapi role di tenant lama dibuat
// sebelum kunci ini ada, jadi baris RolePermission-nya harus ditanam
// sekali di tiap server (staging + PC produksi) SEBELUM/saat deploy:
//   npx tsx --env-file=.env scripts/backfill-pengumuman-permissions.ts
//
// Idempotent (upsert): aman dijalankan berulang. Tanpa script ini,
// OWNER/ADMIN tenant lama akan kena 403 saat membuat/menerbitkan
// pengumuman — jangan deploy kode K-8 ke PC sebelum script ini jalan.
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { legacyPrisma } from '../lib/db';
import { ROLE_PERMISSIONS, PERMISSION_CATALOG } from '../lib/permissions';

const KEY = 'PENGUMUMAN_MANAGE' as const;

async function backfillClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  label: string,
): Promise<void> {
  const catalog = PERMISSION_CATALOG.find((c) => c.key === KEY);
  const perm = await client.permission.upsert({
    where: { key: KEY },
    update: { module: catalog?.module ?? 'Pengumuman', description: catalog?.description ?? '' },
    create: { key: KEY, module: catalog?.module ?? 'Pengumuman', description: catalog?.description ?? '' },
  });
  const roleNames = Object.entries(ROLE_PERMISSIONS)
    .filter(([, keys]) => (keys as readonly string[]).includes(KEY))
    .map(([name]) => name);
  let links = 0;
  for (const roleName of roleNames) {
    // Legacy: satu role per organisasi; tenant: satu role per DB.
    // findMany menutup keduanya.
    const roles = await client.role.findMany({ where: { name: roleName } });
    for (const role of roles) {
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
      links++;
    }
  }
  console.log(`- ${label}: permission upsert=1, role links=${links} (${roleNames.join('/')})`);
}

async function main(): Promise<void> {
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true, companyName: true },
    orderBy: { companyName: 'asc' },
  });
  console.log(`Tenant ACTIVE: ${tenants.length}`);
  let ok = 0;
  for (const t of tenants) {
    try {
      const client = await getTenantClientForCode(t.tenantCode);
      await backfillClient(client, t.companyName);
      ok++;
    } catch (e) {
      console.error(`- ${t.companyName}: GAGAL — ${(e as Error).message}`);
    }
  }
  await backfillClient(legacyPrisma, 'legacy (woork_saas)');
  console.log(`Selesai: ${ok}/${tenants.length} tenant + legacy.`);
  if (ok !== tenants.length) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await masterPrisma.$disconnect().catch(() => {});
    await legacyPrisma.$disconnect().catch(() => {});
  });
