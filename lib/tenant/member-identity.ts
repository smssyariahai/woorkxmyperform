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
import { getTenantClientForCode } from '@/lib/tenant/resolver';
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

// ── Sinkronisasi role ke semua penyimpan identitas ──────────────────────────
// Masalah yang diperbaiki (2026-12-01): rute ubah-role hanya menulis cermin
// tenant (`Membership.roleId`), sementara login membekukan role dari DUA
// penyimpan lain — master `TenantMembership.roleReference` (jalur tenant,
// `lib/auth.ts` ~baris 148) dan legacy `Membership.role` (jalur legacy,
// `lib/auth.ts` ~baris 194). Akibatnya promosi tidak terlihat di mana-mana:
// sesi lama tetap membawa role lama, dan login ulang pun tetap lama karena
// `roleReference` tidak pernah diperbarui.
//
// Helper ini dipanggil SETELAH rute ubah-role berhasil menulis cermin tenant,
// dan menyinkronkan:
//   (a) master `TenantMembership.roleReference` = nama role baru
//       (updateMany — aman bila tidak ada barisnya);
//   (b) legacy `Membership.roleId` → Role legacy bernama sama di org legacy
//       (hanya bila ada membership legacy + Role legacy bernama itu — anggota
//       baru dari `createTenantMember` tidak punya membership legacy);
//   (c) cermin tenant `Membership.roleId` → Role cermin bernama sama
//       (pengulangan yang tidak berbahaya untuk rute tenant — rute sudah
//       menulisnya; WAJIB untuk rute super yang hanya menulis legacy).
//
// Best-effort per penyimpan: kegagalan satu penyimpan dicatat (console.error)
// dan TIDAK menggagalkan pemanggil — gerbang sensitif (mis. subdomain)
// membaca role segar dari cermin lewat `getFreshMemberRoleName`, jadi tetap
// benar walau sinkron master/legacy sempat gagal.
export async function syncMemberRoleStores(args: {
  userId: string;
  roleName: string;
  /** Master Tenant id — sama dengan ctx.organizationId dalam konteks tenant. */
  tenantId?: string | null;
  /** Id Organization legacy — membership.organizationId di rute super; bila tidak diisi, dicari via tenant.legacyOrganizationId. */
  legacyOrganizationId?: string | null;
}): Promise<{ master: boolean; legacy: boolean; mirror: boolean }> {
  const result = { master: false, legacy: false, mirror: false };

  // 1. Cari baris Tenant master (id + tenantCode + legacyOrganizationId).
  let tenant: { id: string; tenantCode: string; legacyOrganizationId: string | null } | null = null;
  try {
    if (args.tenantId) {
      tenant = await masterPrisma.tenant.findUnique({
        where: { id: args.tenantId },
        select: { id: true, tenantCode: true, legacyOrganizationId: true },
      });
    } else if (args.legacyOrganizationId) {
      tenant = await masterPrisma.tenant.findFirst({
        where: { legacyOrganizationId: args.legacyOrganizationId },
        select: { id: true, tenantCode: true, legacyOrganizationId: true },
      });
    }
  } catch (e) {
    console.error('[syncMemberRole] cari tenant gagal:', e);
  }

  // 2. Master: TenantMembership.roleReference.
  if (tenant) {
    try {
      const r = await masterPrisma.tenantMembership.updateMany({
        where: { userId: args.userId, tenantId: tenant.id },
        data: { roleReference: args.roleName },
      });
      result.master = r.count > 0;
    } catch (e) {
      console.error('[syncMemberRole] master gagal:', e);
    }
  }

  // 3. Legacy: Membership.roleId → Role legacy bernama sama.
  const legacyOrgId = args.legacyOrganizationId ?? tenant?.legacyOrganizationId ?? null;
  if (legacyOrgId) {
    try {
      const [legacyRole, legacyMembership] = await Promise.all([
        legacyPrisma.role.findFirst({
          where: { organizationId: legacyOrgId, name: args.roleName },
          select: { id: true },
        }),
        legacyPrisma.membership.findFirst({
          where: { userId: args.userId, organizationId: legacyOrgId },
          select: { id: true },
        }),
      ]);
      if (legacyRole && legacyMembership) {
        await legacyPrisma.membership.update({
          where: { id: legacyMembership.id },
          data: { roleId: legacyRole.id },
        });
        result.legacy = true;
      }
    } catch (e) {
      console.error('[syncMemberRole] legacy gagal:', e);
    }
  }

  // 4. Cermin tenant: Membership.roleId → Role cermin bernama sama.
  if (tenant) {
    try {
      const tenantClient = await getTenantClientForCode(tenant.tenantCode);
      const [mirrorRole, mirrorMembership] = await Promise.all([
        tenantClient.role.findFirst({
          where: { organizationId: tenant.id, name: args.roleName },
          select: { id: true },
        }),
        tenantClient.membership.findFirst({
          where: { userId: args.userId, organizationId: tenant.id },
          select: { id: true },
        }),
      ]);
      if (mirrorRole && mirrorMembership) {
        await tenantClient.membership.update({
          where: { id: mirrorMembership.id },
          data: { roleId: mirrorRole.id },
        });
        result.mirror = true;
      }
    } catch (e) {
      console.error('[syncMemberRole] cermin gagal:', e);
    }
  }

  return result;
}
