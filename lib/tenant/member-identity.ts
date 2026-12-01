// Identitas anggota kantor di arsitektur database-per-tenant.
//
// Password HANYA tinggal di dua penyimpan identitas:
//   - legacy User.password (woork_saas) — dipakai jalur login legacy;
//   - master PlatformUser.passwordHash (woork_master) — dipakai jalur login tenant.
// User CERMIN di database tenant TIDAK punya field password — menulis password
// lewat proxy `prisma` dalam konteks tenant meledak ("Unknown argument
// `password`") karena proxy mengarahkan ke tenant client.
//
// Helper ini membuat anggota kantor untuk pemanggil dalam konteks tenant
// (ctx.tenantCode terisi) dengan SATU id yang sama di semua penyimpan:
//   - PlatformUser (master) + TenantMembership (master, roleReference = nama role),
//   - User + Membership cermin (database tenant),
//   - baris User legacy (woork_saas, TANPA membership) sebagai jangkar FK
//     untuk data profil global (UserProfile dkk. hanya ada di woork_saas dan
//     ber-FK ke User) + penyimpan password cadangan agar alur lupa-password
//     yang menyinkronkan kedua penyimpan tetap bekerja.
// Tanpa baris legacy, runUserDetailOps dengan data profil lengkap akan gagal
// FK di userProfile.upsert. Tanpa PlatformUser, anggota tidak bisa login
// lewat jalur tenant sama sekali.
//
// Untuk pemanggil TANPA konteks tenant (legacy), rute pemanggil memakai
// legacyPrisma langsung — helper ini tidak dipakai.
import { randomUUID } from 'node:crypto';
import { legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';

export async function createTenantMember(args: {
  tenantClient: TenantPrismaClient;
  /** Master Tenant id — untuk pemanggil tenant sama dengan ctx.organizationId. */
  tenantId: string;
  name: string;
  email: string;
  username: string | null;
  phone: string | null;
  /** Hash bcrypt bila ada password awal; null bila tanpa password. */
  passwordHash: string | null;
  roleId: string;
  roleName: string;
  departmentId: string | null;
  jobTitle: string | null;
}): Promise<{ userId: string; membership: { id: string; userId: string; organizationId: string; roleId: string; departmentId: string | null; jobTitle: string | null; status: string }; user: { id: string; name: string; email: string } }> {
  const { tenantClient, tenantId } = args;

  // 1. PlatformUser (master) — identitas login jalur tenant. Id dibuat di
  //    sini karena model ini tidak punya @default; id yang sama dipakai di
  //    semua penyimpan lain agar sesi tenant menemukan cermin User-nya.
  let platformUser = await masterPrisma.platformUser.findUnique({ where: { email: args.email } });
  if (!platformUser) {
    platformUser = await masterPrisma.platformUser.create({
      data: {
        id: randomUUID(),
        email: args.email,
        name: args.name,
        passwordHash: args.passwordHash,
        status: 'ACTIVE',
        isSuperAdmin: false,
      },
    });
  }
  const userId = platformUser.id;

  // 2. TenantMembership (master) — syarat login jalur tenant.
  const existingTm = await masterPrisma.tenantMembership.findFirst({
    where: { userId, tenantId },
    select: { id: true },
  });
  if (!existingTm) {
    await masterPrisma.tenantMembership.create({
      data: { userId, tenantId, roleReference: args.roleName, membershipStatus: 'ACTIVE' },
    });
  }

  // 3. Cermin User di database tenant (tanpa password).
  await tenantClient.user.upsert({
    where: { id: userId },
    update: {
      name: args.name,
      email: args.email,
      username: args.username,
      phone: args.phone,
      status: 'ACTIVE',
    },
    create: {
      id: userId,
      name: args.name,
      email: args.email,
      username: args.username,
      phone: args.phone,
      status: 'ACTIVE',
      emailVerified: new Date(),
    },
  });

  // 4. Cermin Membership di database tenant — yang dibaca konteks kantor
  //    (requireAuthTenant, daftar pengguna, runUserDetailOps).
  const membership = await tenantClient.membership.create({
    data: {
      userId,
      organizationId: tenantId,
      roleId: args.roleId,
      departmentId: args.departmentId,
      jobTitle: args.jobTitle,
      status: 'ACTIVE',
    },
  });

  // 5. Jangkar User legacy (tanpa membership — TIDAK bisa login jalur legacy).
  //    Update tidak pernah menyentuh password: hash hanya ditulis saat baris
  //    dibuat, supaya password akun platform yang sudah ada tidak tertimpa.
  await legacyPrisma.user.upsert({
    where: { id: userId },
    update: { name: args.name, email: args.email, username: args.username, phone: args.phone, status: 'ACTIVE' },
    create: {
      id: userId,
      name: args.name,
      email: args.email,
      username: args.username,
      phone: args.phone,
      password: args.passwordHash,
      status: 'ACTIVE',
      emailVerified: new Date(),
    },
  });

  return { userId, membership, user: { id: userId, name: args.name, email: args.email } };
}
