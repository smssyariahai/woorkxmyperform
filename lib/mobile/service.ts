/**
 * Layanan token mobile (Fase 0 aplikasi native, 2026-12-17).
 *
 * - Access token: JWT HS256 45 menit (lib/mobile/access-token.ts).
 * - Refresh token: opaque acak 384-bit, hanya hash SHA-256 tersimpan
 *   di master (MobileRefreshToken), per perangkat (keluarga token),
 *   ROTASI tiap pakai + deteksi reuse (token lama dipakai lagi =
 *   seluruh keluarga perangkat itu dicabut), umur geser 60 hari dengan
 *   batas mutlak keluarga 180 hari, terikat user + tenant aktif +
 *   deviceName + tokenVersion identitas.
 * - Logout mobile mencabut refresh perangkat itu saja; sesi web dan
 *   perangkat lain tidak ikut keluar. Sebaliknya logout/ganti/reset
 *   password web menaikkan tokenVersion -> refresh mobile ikut mati
 *   pada pemakaian berikutnya (dan access token ditolak requireAuth).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { legacyPrisma } from '@/lib/db';
import { hashToken } from '@/lib/token-hash';
import type { AuthIdentity } from '@/lib/auth-core';
import {
  MOBILE_ACCESS_TTL_SEC,
  signMobileAccessToken,
  type MobileAccessClaims,
} from './access-token';

export const REFRESH_TTL_MS = 60 * 24 * 3600 * 1000;
export const FAMILY_TTL_MS = 180 * 24 * 3600 * 1000;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;

export interface MobileTenantInfo {
  code: string;
  name: string;
  role: string;
}

export interface MobileTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  activeTenantCode: string | null;
}

export interface MobileLoginData extends MobileTokenPair {
  user: { id: string; name: string; email: string; image: string | null };
  tenants: MobileTenantInfo[];
}

/** Daftar tenant ACTIVE pengguna (master; fallback organisasi legacy). */
export async function listMobileTenants(userId: string): Promise<MobileTenantInfo[]> {
  const memberships = await masterPrisma.tenantMembership.findMany({
    where: { userId, membershipStatus: 'ACTIVE' },
    include: { tenant: { select: { tenantCode: true, companyName: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (memberships.length > 0) {
    return memberships.map((m) => ({
      code: m.tenant.tenantCode,
      name: m.tenant.companyName,
      role: m.roleReference,
    }));
  }
  // Pengguna legacy murni: belum ada tenantCode; kode = organizationId
  // legacy agar switch-tenant tetap bisa memilih organisasi. Aplikasi
  // memperlakukannya sama seperti kode tenant biasa.
  const legacy = await legacyPrisma.membership.findMany({
    where: { userId, status: 'ACTIVE' },
    include: { organization: { select: { name: true, isActive: true } }, role: { select: { name: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  return legacy
    .filter((m) => m.organization.isActive)
    .map((m) => ({ code: m.organizationId, name: m.organization.name, role: m.role.name }));
}

function activeCodeOf(identity: AuthIdentity): string | null {
  if (identity.tenantCode) return identity.tenantCode;
  if (identity.organizationId && !identity.pendingRegistrationId) return identity.organizationId;
  return null;
}

async function issueAccessToken(identity: AuthIdentity, familyId: string): Promise<string> {
  const token = await signMobileAccessToken({
    sub: identity.id,
    email: identity.email,
    name: identity.name,
    image: identity.image ?? null,
    organizationId: identity.organizationId ?? identity.tenantId ?? null,
    organizationName: identity.organizationName ?? null,
    role: identity.role ?? null,
    tenantCode: identity.tenantCode ?? null,
    tenantId: identity.tenantId ?? null,
    tenantStatus: identity.tenantStatus ?? null,
    tokenVersion: identity.tokenVersion,
    isSuperAdmin: identity.isSuperAdmin,
    pendingRegistrationId: identity.pendingRegistrationId ?? null,
    pendingRegistrationStatus: identity.pendingRegistrationStatus ?? null,
    fam: familyId,
  });
  if (!token) {
    // Tanpa AUTH_SECRET maupun MOBILE_AUTH_SECRET server memang tidak
    // bisa menerbitkan token apa pun (auth.config juga menolak start).
    throw new Error('Secret autentikasi belum diatur di server.');
  }
  return token;
}

function newRefreshPlaintext(): string {
  return `wrt_${randomBytes(48).toString('base64url')}`;
}

/** Terbitkan pasangan token baru (keluarga/perangkat baru). */
export async function issueMobileTokens(
  identity: AuthIdentity,
  deviceName?: string | null,
): Promise<MobileLoginData> {
  const familyId = randomUUID();
  const refreshToken = newRefreshPlaintext();
  const now = new Date();
  await masterPrisma.mobileRefreshToken.create({
    data: {
      userId: identity.id,
      familyId,
      tokenHash: hashToken(refreshToken),
      tenantCode: identity.tenantCode ?? null,
      organizationId: identity.organizationId ?? identity.tenantId ?? null,
      deviceName: deviceName?.slice(0, 120) || null,
      tokenVersion: identity.tokenVersion,
      expiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
      familyExpiresAt: new Date(now.getTime() + FAMILY_TTL_MS),
    },
  });
  const [accessToken, tenants] = await Promise.all([
    issueAccessToken(identity, familyId),
    listMobileTenants(identity.id),
  ]);
  return {
    accessToken,
    refreshToken,
    expiresIn: MOBILE_ACCESS_TTL_SEC,
    activeTenantCode: activeCodeOf(identity),
    user: {
      id: identity.id,
      name: identity.name,
      email: identity.email,
      image: identity.image ?? null,
    },
    tenants,
  };
}

/**
 * Bangun identitas SEGAR dari DB untuk user + tenant/organisasi tujuan.
 * Dipakai refresh, switch-tenant, dan penukaran kode Google: status
 * akun, tokenVersion, dan membership ACTIVE selalu dicek ulang, role
 * dan tenantStatus dibaca dari DB (bukan klaim token lama).
 * null = tidak lagi berhak (akun nonaktif / membership dicabut / versi
 * sesi berubah bila expectedTokenVersion diberikan).
 */
/**
 * Foto profil pengguna tenant: PlatformUser di master tidak punya kolom
 * avatar; foto tersimpan di mirror User database tenant (User.avatar),
 * dengan fallback baris legacy bila ada. Gagal baca = null (inisial),
 * tidak boleh menjatuhkan login/profil.
 */
async function avatarTenant(
  tenantCode: string | null,
  userId: string,
): Promise<string | null> {
  if (tenantCode) {
    try {
      const client = await getTenantClientForCode(tenantCode);
      const u = await client.user.findUnique({
        where: { id: userId },
        select: { avatar: true },
      });
      if (u?.avatar) return u.avatar;
    } catch {
      // lanjut ke fallback legacy
    }
  }
  try {
    const u = await legacyPrisma.user.findUnique({
      where: { id: userId },
      select: { avatar: true },
    });
    return u?.avatar ?? null;
  } catch {
    return null;
  }
}

export async function resolveFreshIdentity(opts: {
  userId: string;
  tenantCode?: string | null;
  organizationId?: string | null;
  expectedTokenVersion?: number;
}): Promise<AuthIdentity | null> {
  const platformUser = await masterPrisma.platformUser.findUnique({
    where: { id: opts.userId },
  });
  if (platformUser) {
    if (platformUser.status !== 'ACTIVE') return null;
    if (
      opts.expectedTokenVersion !== undefined &&
      platformUser.tokenVersion !== opts.expectedTokenVersion
    ) {
      return null;
    }
    const memberships = await masterPrisma.tenantMembership.findMany({
      where: { userId: platformUser.id, membershipStatus: 'ACTIVE' },
      include: {
        tenant: { select: { id: true, tenantCode: true, companyName: true, tenantStatus: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const chosen =
      memberships.find((m) => opts.tenantCode && m.tenant.tenantCode === opts.tenantCode) ??
      memberships.find((m) => opts.organizationId && m.tenant.id === opts.organizationId) ??
      // Tenant tujuan eksplisit tapi membership-nya hilang = tolak,
      // jangan diam-diam pindah tenant.
      (opts.tenantCode || opts.organizationId ? undefined : memberships[0]);
    if (chosen) {
      return {
        id: platformUser.id,
        name: platformUser.name,
        email: platformUser.email,
        image: await avatarTenant(chosen.tenant.tenantCode, platformUser.id),
        organizationId: chosen.tenant.id,
        organizationName: chosen.tenant.companyName,
        role: chosen.roleReference,
        isSuperAdmin: platformUser.isSuperAdmin,
        loginDoor: 'office',
        tenantCode: chosen.tenant.tenantCode,
        tenantId: chosen.tenant.id,
        tenantStatus: chosen.tenant.tenantStatus,
        tokenVersion: platformUser.tokenVersion,
      };
    }
    if (opts.tenantCode || opts.organizationId) return null;
    // Tanpa membership: pendaftar pending tetap boleh memegang sesi
    // terbatas (pola login-lihat-status web); selain itu tolak.
    const pending = await masterPrisma.tenantRegistration.findFirst({
      where: {
        platformUserId: platformUser.id,
        status: { in: ['PENDING_VERIFICATION', 'NEEDS_REVISION', 'REJECTED'] },
      },
      select: { id: true, status: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!pending) return null;
    return {
      id: platformUser.id,
      name: platformUser.name,
      email: platformUser.email,
      image: await avatarTenant(null, platformUser.id),
      isSuperAdmin: false,
      loginDoor: 'office',
      tenantCode: null,
      tenantId: null,
      tenantStatus: null,
      pendingRegistrationId: pending.id,
      pendingRegistrationStatus: pending.status,
      tokenVersion: platformUser.tokenVersion,
    };
  }
  // Pengguna legacy murni.
  const user = await legacyPrisma.user.findUnique({ where: { id: opts.userId } });
  if (!user || user.status !== 'ACTIVE') return null;
  if (opts.expectedTokenVersion !== undefined && user.tokenVersion !== opts.expectedTokenVersion) {
    return null;
  }
  const memberships = await legacyPrisma.membership.findMany({
    where: { userId: user.id, status: 'ACTIVE' },
    include: { organization: true, role: true },
    orderBy: { joinedAt: 'asc' },
  });
  const chosen =
    memberships.find((m) => opts.organizationId && m.organizationId === opts.organizationId) ??
    (opts.organizationId || opts.tenantCode ? undefined : memberships[0]);
  if (!chosen || !chosen.organization.isActive) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.avatar ?? null,
    organizationId: chosen.organizationId,
    organizationName: chosen.organization.name,
    role: chosen.role.name,
    isSuperAdmin: user.isSuperAdmin,
    loginDoor: 'office',
    tokenVersion: user.tokenVersion,
  };
}

async function revokeFamily(familyId: string): Promise<void> {
  await masterPrisma.mobileRefreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Rotasi refresh token. Token lama mati seketika; pemakaian ulang
 * token yang sudah dirotasi/dicabut terdeteksi sebagai reuse dan
 * mencabut seluruh keluarga perangkat itu.
 */
export async function rotateRefreshToken(
  refreshToken: string,
): Promise<MobileTokenPair | null> {
  if (!refreshToken || refreshToken.length > 512) return null;
  const row = await masterPrisma.mobileRefreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
  });
  if (!row) return null;
  const now = new Date();
  if (row.revokedAt) {
    // REUSE: token yang sudah mati dipakai lagi — indikasi pencurian.
    console.warn('[mobile-auth] reuse refresh token terdeteksi; keluarga token dicabut.');
    await revokeFamily(row.familyId).catch(() => {});
    return null;
  }
  if (row.expiresAt <= now || row.familyExpiresAt <= now) return null;
  const identity = await resolveFreshIdentity({
    userId: row.userId,
    tenantCode: row.tenantCode,
    organizationId: row.organizationId,
    expectedTokenVersion: row.tokenVersion,
  });
  if (!identity) {
    await revokeFamily(row.familyId).catch(() => {});
    return null;
  }
  const nextPlain = newRefreshPlaintext();
  const next = await masterPrisma.mobileRefreshToken.create({
    data: {
      userId: row.userId,
      familyId: row.familyId,
      tokenHash: hashToken(nextPlain),
      tenantCode: identity.tenantCode ?? null,
      organizationId: identity.organizationId ?? identity.tenantId ?? null,
      deviceName: row.deviceName,
      tokenVersion: identity.tokenVersion,
      expiresAt: new Date(Math.min(now.getTime() + REFRESH_TTL_MS, row.familyExpiresAt.getTime())),
      familyExpiresAt: row.familyExpiresAt,
    },
  });
  // Klaim atomik token lama: hanya satu rotasi yang menang. Kalah
  // balapan = token yang sama dipakai dua kali = reuse.
  const claimed = await masterPrisma.mobileRefreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: now, replacedById: next.id, lastUsedAt: now },
  });
  if (claimed.count !== 1) {
    await revokeFamily(row.familyId).catch(() => {});
    return null;
  }
  return {
    accessToken: await issueAccessToken(identity, row.familyId),
    refreshToken: nextPlain,
    expiresIn: MOBILE_ACCESS_TTL_SEC,
    activeTenantCode: activeCodeOf(identity),
  };
}

/** Logout mobile: cabut refresh perangkat itu saja. Idempoten. */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  if (!refreshToken || refreshToken.length > 512) return;
  await masterPrisma.mobileRefreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Ganti tenant aktif untuk keluarga perangkat ini: validasi membership
 * ACTIVE di tenant tujuan, lalu rotasi refresh dalam keluarga yang
 * sama terikat tenant baru (refresh lama tenant sebelumnya mati).
 */
export async function switchMobileTenant(
  claims: MobileAccessClaims,
  tenantCode: string,
): Promise<MobileTokenPair | null> {
  const identity = await resolveFreshIdentity({
    userId: claims.sub,
    tenantCode,
    organizationId: tenantCode,
    expectedTokenVersion: claims.tokenVersion,
  });
  if (!identity) return null;
  const familyId = claims.fam ?? randomUUID();
  const now = new Date();
  const current = claims.fam
    ? await masterPrisma.mobileRefreshToken.findFirst({
        where: { familyId: claims.fam, userId: claims.sub, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      })
    : null;
  const nextPlain = newRefreshPlaintext();
  const familyExpiresAt = current?.familyExpiresAt ?? new Date(now.getTime() + FAMILY_TTL_MS);
  const next = await masterPrisma.mobileRefreshToken.create({
    data: {
      userId: claims.sub,
      familyId,
      tokenHash: hashToken(nextPlain),
      tenantCode: identity.tenantCode ?? null,
      organizationId: identity.organizationId ?? identity.tenantId ?? null,
      deviceName: current?.deviceName ?? null,
      tokenVersion: identity.tokenVersion,
      expiresAt: new Date(Math.min(now.getTime() + REFRESH_TTL_MS, familyExpiresAt.getTime())),
      familyExpiresAt,
    },
  });
  if (current) {
    await masterPrisma.mobileRefreshToken.updateMany({
      where: { familyId, userId: claims.sub, revokedAt: null, id: { not: next.id } },
      data: { revokedAt: now, replacedById: next.id, lastUsedAt: now },
    });
  }
  return {
    accessToken: await issueAccessToken(identity, familyId),
    refreshToken: nextPlain,
    expiresIn: MOBILE_ACCESS_TTL_SEC,
    activeTenantCode: activeCodeOf(identity),
  };
}

/** Buat kode sekali pakai untuk deep link hasil login Google. */
export async function createMobileAuthCode(
  identity: AuthIdentity,
  deviceName?: string | null,
): Promise<string> {
  const code = randomBytes(32).toString('base64url');
  await masterPrisma.mobileAuthCode.create({
    data: {
      codeHash: hashToken(code),
      userId: identity.id,
      tenantCode: identity.tenantCode ?? null,
      organizationId: identity.organizationId ?? identity.tenantId ?? null,
      deviceName: deviceName?.slice(0, 120) || null,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
    },
  });
  // Bersihkan kode kedaluwarsa sesekali (tanpa cron khusus).
  if (Math.random() < 0.05) {
    masterPrisma.mobileAuthCode
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => {});
  }
  return code;
}

/** Tukar kode sekali pakai menjadi pasangan token. Sekali pakai saja. */
export async function exchangeMobileAuthCode(code: string): Promise<MobileLoginData | null> {
  if (!code || code.length > 512) return null;
  const row = await masterPrisma.mobileAuthCode.findUnique({
    where: { codeHash: hashToken(code) },
  });
  if (!row || row.usedAt || row.expiresAt <= new Date()) return null;
  const claimed = await masterPrisma.mobileAuthCode.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) return null;
  const identity = await resolveFreshIdentity({
    userId: row.userId,
    tenantCode: row.tenantCode,
    organizationId: row.organizationId,
  });
  if (!identity) return null;
  return issueMobileTokens(identity, row.deviceName);
}
