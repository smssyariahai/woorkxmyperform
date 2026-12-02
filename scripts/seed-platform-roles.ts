/**
 * Seed role platform IT / Finance / CS (+ lengkapi "Full Akses").
 *
 * Idempotent — aman dijalankan berulang (dipakai setelah menambah permission
 * baru, dan WAJIB dijalankan sekali di tiap server — VM staging + PC produksi
 * punya database masing-masing):
 *   npx tsx scripts/seed-platform-roles.ts
 *
 * - Upsert baris Permission untuk semua kunci PLATFORM_* di katalog
 *   (lib/permissions.ts) — termasuk PLATFORM_TICKETS_* yang baru.
 * - Buat / perbarui role IT, Finance, CS (organizationId null) dan atur
 *   permission-nya PERSIS sesuai definisi di bawah (tambah yang kurang,
 *   cabut yang berlebih — jadi perubahan definisi di sini tersinkron).
 * - "Full Akses" dilengkapi ke SEMUA permission platform (union, tidak
 *   ada yang dicabut) — namanya memang akses penuh.
 *
 * Pemetaan menu (sidebar + guard halaman/API sudah mengikuti permission ini):
 *   IT      → Dashboard Pusat, Tenant & Database, Verifikasi Pendaftaran
 *              (lihat saja), Audit Global, Master Data Perusahaan,
 *              Monitoring Kompresi.
 *   Finance → Dashboard Pusat, Invoice, Paket & Harga, Pemantauan Langganan,
 *              Billing & Rekonsiliasi, Saldo Master.
 *   CS      → Tiket, Verifikasi Pendaftaran, Pengumuman Platform.
 * Pengguna & Pengaturan Sistem tetap khusus Administrator Pusat.
 */
import { legacyPrisma as prisma } from '../lib/db';
import { PERMISSION_CATALOG } from '../lib/permissions';

const ROLE_DEFS: { name: string; description: string; permissions: string[] }[] = [
  {
    name: 'IT',
    description: 'Tim teknis — mengelola tenant & database, memantau audit platform.',
    permissions: [
      'PLATFORM_TENANTS_VIEW',
      'PLATFORM_TENANTS_MANAGE',
      'PLATFORM_REGISTRATIONS_VIEW',
      'PLATFORM_AUDIT_VIEW',
      // Fase 8 Company Management 2.1: master data perusahaan + monitoring
      // kompresi dikelola tim teknis (bersama Administrator Pusat).
      'PLATFORM_MASTER_DATA_VIEW',
      'PLATFORM_MASTER_DATA_MANAGE',
    ],
  },
  {
    name: 'Finance',
    description: 'Tim keuangan — invoice, paket & harga, langganan, billing, saldo master.',
    permissions: [
      'PLATFORM_TENANTS_VIEW',
      'PLATFORM_PACKAGES_MANAGE',
      'PLATFORM_BILLING_VIEW',
      'PLATFORM_BILLING_MANAGE',
      'PLATFORM_MASTER_VIEW',
      'PLATFORM_MASTER_MANAGE',
    ],
  },
  {
    name: 'CS',
    description: 'Customer service — tiket, verifikasi pendaftaran, pengumuman platform.',
    permissions: [
      'PLATFORM_REGISTRATIONS_VIEW',
      'PLATFORM_REGISTRATIONS_MANAGE',
      'PLATFORM_ANNOUNCEMENTS_VIEW',
      'PLATFORM_ANNOUNCEMENTS_MANAGE',
      'PLATFORM_TICKETS_VIEW',
      'PLATFORM_TICKETS_MANAGE',
    ],
  },
];

/** Cari role platform berdasarkan nama (case-insensitive); Postgres tidak menegakkan unique untuk organizationId NULL. */
async function findPlatformRole(name: string) {
  return prisma.role.findFirst({
    where: { organizationId: null, name: { equals: name, mode: 'insensitive' } },
  });
}

/** Atur link RolePermission sebuah role PERSIS sama dengan daftar kunci yang diinginkan. */
async function syncRolePermissions(roleId: string, wantKeys: string[], permByKey: Map<string, string>) {
  const wantIds = new Set(
    wantKeys.map((k) => permByKey.get(k)).filter((id): id is string => Boolean(id))
  );
  const existing = await prisma.rolePermission.findMany({
    where: { roleId },
    select: { permissionId: true },
  });
  const haveIds = new Set(existing.map((r) => r.permissionId));
  const toDelete = [...haveIds].filter((id) => !wantIds.has(id));
  const toAdd = [...wantIds].filter((id) => !haveIds.has(id));
  if (toDelete.length > 0) {
    await prisma.rolePermission.deleteMany({ where: { roleId, permissionId: { in: toDelete } } });
  }
  if (toAdd.length > 0) {
    await prisma.rolePermission.createMany({
      data: toAdd.map((permissionId) => ({ roleId, permissionId })),
      skipDuplicates: true,
    });
  }
  return { added: toAdd.length, removed: toDelete.length };
}

async function main() {
  // 1) Baris Permission untuk semua kunci PLATFORM_* di katalog.
  const platformDefs = PERMISSION_CATALOG.filter((d) => d.key.startsWith('PLATFORM_'));
  for (const def of platformDefs) {
    await prisma.permission.upsert({
      where: { key: def.key },
      update: { module: def.module, description: def.description },
      create: { key: def.key, module: def.module, description: def.description },
    });
  }
  const permByKey = new Map(
    (
      await prisma.permission.findMany({
        where: { key: { in: platformDefs.map((d) => d.key) } },
        select: { id: true, key: true },
      })
    ).map((p) => [p.key, p.id] as const)
  );
  console.log(`permission platform: ${permByKey.size} kunci`);

  // 2) Role IT / Finance / CS.
  for (const def of ROLE_DEFS) {
    let role = await findPlatformRole(def.name);
    if (!role) {
      role = await prisma.role.create({
        data: {
          organizationId: null,
          name: def.name,
          description: def.description,
          isSystem: false,
        },
      });
      console.log(`role ${def.name}: dibuat`);
    } else if (role.description !== def.description) {
      await prisma.role.update({ where: { id: role.id }, data: { description: def.description } });
    }
    const { added, removed } = await syncRolePermissions(role.id, def.permissions, permByKey);
    console.log(`role ${def.name}: ${def.permissions.length} permission (+${added} -${removed})`);
  }

  // 3) "Full Akses" dilengkapi ke semua permission platform.
  const full = await findPlatformRole('Full Akses');
  if (full) {
    const existing = await prisma.rolePermission.findMany({
      where: { roleId: full.id },
      select: { permissionId: true },
    });
    const haveIds = new Set(existing.map((r) => r.permissionId));
    const missing = [...permByKey.values()].filter((id) => !haveIds.has(id));
    if (missing.length > 0) {
      await prisma.rolePermission.createMany({
        data: missing.map((permissionId) => ({ roleId: full.id, permissionId })),
        skipDuplicates: true,
      });
    }
    console.log(`role Full Akses: dilengkapi ke ${permByKey.size} permission (+${missing.length})`);
  } else {
    console.log('role Full Akses: tidak ditemukan, dilewati');
  }

  console.log('seed-platform-roles selesai.');
}

main()
  .catch((e) => {
    console.error('seed-platform-roles gagal:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
