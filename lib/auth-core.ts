/**
 * Inti autentikasi bersama web + mobile (Fase 0 aplikasi native,
 * 2026-12-17). Logika `authorize` kredensial dan cabang pasca-Google
 * yang dulu tertanam di lib/auth.ts (NextAuth) dipindah ke sini APA
 * ADANYA agar login web (cookie) dan login mobile (Bearer) memakai
 * aturan pintu/pending/provisioning/kuota yang sama persis — tidak ada
 * dua versi aturan yang bisa bercabang.
 *
 * Semua pemakaian `prisma` di file ini bersifat LEGACY by definition
 * (lihat catatan panjang di lib/auth.ts): file ini memakai
 * `legacyPrisma` mentah, bukan proxy. Cabang tenant memakai
 * masterPrisma langsung.
 */
import { legacyPrisma as prisma } from './db';
import { verifyPassword, verifyPasswordDummy } from './password';
import { loginSchema } from './validation';
import { verifyTurnstile } from './system-settings';
import { getSubscription } from './subscription';
import { masterPrisma } from './tenant/master';
import { hitRateLimits, clearRateLimit } from './auth-rate-limit';
import { registerCompany } from './tenant/registration';

/** Identitas hasil login (bentuk objek user authorize NextAuth lama). */
export interface AuthIdentity {
  id: string;
  name: string;
  email: string;
  image: string | null;
  organizationId?: string;
  organizationName?: string;
  role?: string | null;
  isSuperAdmin: boolean;
  loginDoor: 'admin' | 'office';
  tenantCode?: string | null;
  tenantId?: string | null;
  tenantStatus?: string | null;
  pendingRegistrationId?: string;
  pendingRegistrationStatus?: string;
  tokenVersion: number;
  sessionMaxAgeSec?: number;
}

/** Salah pintu login — hanya dilempar SESUDAH password terverifikasi. */
export class WrongDoorError extends Error {
  code: 'wrong-door-admin' | 'wrong-door-office';
  constructor(code: 'wrong-door-admin' | 'wrong-door-office') {
    super(
      code === 'wrong-door-admin'
        ? 'Akun Administrator WOORK login lewat /admin'
        : 'Akun ini bukan akun Administrator WOORK',
    );
    this.code = code;
  }
}

/**
 * Langganan kantor yang statusnya PENDING_PAYMENT / CANCELLED memblokir
 * login anggotanya (kecuali Administrator Pusat). EXPIRED / SUSPENDED
 * masih boleh login (baca saja; tulis diblokir di assertPermission).
 */
export async function isLoginBlockedBySubscription(
  organizationId: string,
  isSuperAdmin: boolean,
): Promise<boolean> {
  if (isSuperAdmin) return false;
  const sub = await getSubscription(organizationId);
  if (!sub) return false;
  return sub.status === 'PENDING_PAYMENT' || sub.status === 'CANCELLED';
}

// Login terpisah: pintu /admin hanya untuk Administrator Pusat + Admin
// WOORK (platform role dengan organizationId null); pintu /login hanya
// untuk pengguna kantor. Pemeriksaan ini HANYA dipanggil setelah
// password terverifikasi, supaya pesan "salah pintu" tidak bisa
// dipakai untuk menebak jenis akun.
export async function isAdminDoorUser(userId: string, isSuperAdmin: boolean): Promise<boolean> {
  if (isSuperAdmin) return true;
  const n = await prisma.platformRoleAssignment.count({
    where: { userId, role: { organizationId: null } },
  });
  return n > 0;
}

export interface AuthorizeCredentialsInput {
  email: string;
  password: string;
  loginType: 'admin' | 'office';
  ip: string;
  /** Token widget Turnstile (web). Diabaikan bila skipTurnstile. */
  turnstileToken?: string | null;
  /**
   * Keputusan Fase 0 (perlu konfirmasi user): endpoint mobile
   * dikecualikan dari widget Turnstile — aplikasi native tidak punya
   * widget. Rate-limit DB yang sama tetap berlaku penuh.
   */
  skipTurnstile?: boolean;
  sessionMaxAgeSec?: number;
}

export type AuthorizeResult =
  | { ok: true; identity: AuthIdentity }
  | { ok: false; reason: 'invalid' | 'rate-limited'; retryAfterSec?: number };

/**
 * Verifikasi email+password. Urutan dan cabang persis authorize lama:
 * rate-limit DB -> Turnstile (web) -> PlatformUser master -> fallback
 * User legacy. Pesan kegagalan generik di semua cabang.
 */
export async function authorizeCredentials(
  input: AuthorizeCredentialsInput,
): Promise<AuthorizeResult> {
  const parsed = loginSchema.safeParse({ email: input.email, password: input.password });
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const email = parsed.data.email.toLowerCase().trim();
  // K-3: rate-limit DB-backed per email + IP SEBELUM cek
  // password/Turnstile. Bucket email dibersihkan saat login sukses.
  const rl = await hitRateLimits([
    ['login-email', email],
    ['login-ip', input.ip || 'unknown'],
  ]);
  if (!rl.allowed) {
    console.warn(`[auth] login dibatasi rate-limit (coba lagi ~${rl.retryAfterSec} dtk)`);
    return { ok: false, reason: 'rate-limited', retryAfterSec: rl.retryAfterSec };
  }
  if (!input.skipTurnstile) {
    const tOk = await verifyTurnstile(input.turnstileToken);
    if (!tOk) return { ok: false, reason: 'invalid' };
  }
  const loginType = input.loginType;
  const rememberMaxAgeSec = input.sessionMaxAgeSec;
  // LAPISAN D (database-per-tenant): cek PlatformUser di master DULU.
  // - Cocok (status ACTIVE + passwordHash terverifikasi) -> sesi tenant.
  // - Tidak ada di master, passwordHash null, atau password tidak cocok
  //   -> jatuh ke lookup User legacy di bawah (perilaku lama).
  // - Password cocok TAPI status master bukan ACTIVE, atau tidak ada
  //   membership ACTIVE -> tolak (jangan jatuh ke legacy).
  const platformUser = await masterPrisma.platformUser.findUnique({ where: { email } });
  if (platformUser?.passwordHash) {
    const pwOk = await verifyPassword(parsed.data.password, platformUser.passwordHash);
    if (pwOk) {
      if (platformUser.status !== 'ACTIVE') return { ok: false, reason: 'invalid' };
      if (loginType === 'admin' && !platformUser.isSuperAdmin) {
        throw new WrongDoorError('wrong-door-office');
      }
      const tenantMembership = await masterPrisma.tenantMembership.findFirst({
        where: { userId: platformUser.id, membershipStatus: 'ACTIVE' },
        include: {
          tenant: { select: { id: true, tenantCode: true, companyName: true, tenantStatus: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (!tenantMembership) {
        if (loginType === 'admin' && platformUser.isSuperAdmin) {
          return {
            ok: true,
            identity: {
              id: platformUser.id,
              name: platformUser.name,
              email: platformUser.email,
              image: null,
              isSuperAdmin: true,
              loginDoor: loginType,
              tenantCode: null,
              tenantId: null,
              tenantStatus: null,
              tokenVersion: platformUser.tokenVersion,
              sessionMaxAgeSec: rememberMaxAgeSec,
            },
          };
        }
        // Login-lihat-status (2026-12-03): pendaftar yang belum
        // disetujui boleh login pintu office — sesi hanya membawa
        // pendingRegistrationId/Status (tanpa tenant).
        if (loginType === 'office') {
          const pending = await masterPrisma.tenantRegistration.findFirst({
            where: {
              platformUserId: platformUser.id,
              status: { in: ['PENDING_VERIFICATION', 'NEEDS_REVISION', 'REJECTED'] },
            },
            select: { id: true, status: true },
            orderBy: { createdAt: 'desc' },
          });
          if (pending) {
            return {
              ok: true,
              identity: {
                id: platformUser.id,
                name: platformUser.name,
                email: platformUser.email,
                image: null,
                isSuperAdmin: false,
                loginDoor: loginType,
                tenantCode: null,
                tenantId: null,
                tenantStatus: null,
                pendingRegistrationId: pending.id,
                pendingRegistrationStatus: pending.status,
                tokenVersion: platformUser.tokenVersion,
                sessionMaxAgeSec: rememberMaxAgeSec,
              },
            };
          }
        }
        return { ok: false, reason: 'invalid' };
      }
      // Tenant PENDING_PROVISIONING / FAILED tidak diblokir di sini —
      // login sukses, alur berikutnya mengarahkan ke /provisioning.
      return {
        ok: true,
        identity: {
          id: platformUser.id,
          name: platformUser.name,
          email: platformUser.email,
          image: null,
          organizationId: tenantMembership.tenant.id,
          organizationName: tenantMembership.tenant.companyName,
          role: tenantMembership.roleReference,
          isSuperAdmin: platformUser.isSuperAdmin,
          loginDoor: loginType,
          tenantCode: tenantMembership.tenant.tenantCode,
          tenantId: tenantMembership.tenant.id,
          tenantStatus: tenantMembership.tenant.tenantStatus,
          tokenVersion: platformUser.tokenVersion,
          sessionMaxAgeSec: rememberMaxAgeSec,
        },
      };
    }
    // Password tidak cocok di master -> jatuh ke legacy di bawah.
  }
  // --- Jalur legacy (woork_saas), perilaku LAMA, tidak diubah. ---
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.password || user.status !== 'ACTIVE') {
    // K-16: samakan waktu respons (bcrypt dummy) anti-tebak email.
    await verifyPasswordDummy(parsed.data.password);
    return { ok: false, reason: 'invalid' };
  }
  const ok = await verifyPassword(parsed.data.password, user.password);
  if (!ok) return { ok: false, reason: 'invalid' };
  const isAdminDoor = await isAdminDoorUser(user.id, user.isSuperAdmin);
  if (loginType === 'admin' && !isAdminDoor) throw new WrongDoorError('wrong-door-office');
  const membership = await prisma.membership.findFirst({
    where: { userId: user.id, status: 'ACTIVE' },
    include: { organization: true, role: true },
    orderBy: { joinedAt: 'asc' },
  });
  if (!membership) {
    if (loginType === 'office' && isAdminDoor) throw new WrongDoorError('wrong-door-admin');
    return { ok: false, reason: 'invalid' };
  }
  const adminBypass = user.isSuperAdmin && loginType === 'admin';
  if (!membership.organization.isActive && !adminBypass) return { ok: false, reason: 'invalid' };
  if (await isLoginBlockedBySubscription(membership.organizationId, adminBypass)) {
    return { ok: false, reason: 'invalid' };
  }
  return {
    ok: true,
    identity: {
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.avatar ?? null,
      organizationId: membership.organizationId,
      organizationName: membership.organization.name,
      role: membership.role.name,
      isSuperAdmin: user.isSuperAdmin,
      loginDoor: loginType,
      tokenVersion: user.tokenVersion,
      sessionMaxAgeSec: rememberMaxAgeSec,
    },
  };
}

/** Login sukses membersihkan bucket rate-limit email (K-3). */
export async function clearLoginRateLimit(email: string): Promise<void> {
  await clearRateLimit('login-email', email.toLowerCase().trim());
}

export interface GoogleProfileInput {
  email: string;
  name?: string | null;
  image?: string | null;
  emailVerified: boolean;
}

/**
 * Cabang pasca-Google bersama web + mobile (LAPISAN B):
 * (a) email ada di PlatformUser -> identitas tenant/pending;
 * (b) email belum ada di master MAUPUN legacy -> registerCompany
 *     (provisioning tenant baru OWNER, dibatasi kuota);
 * (c) email hanya ada di legacy -> jalur legacy.
 * null = ditolak (email belum terverifikasi Google, akun nonaktif,
 * tanpa membership & tanpa pendaftaran pending, kuota habis, dsb).
 */
export async function resolveGoogleIdentity(
  profile: GoogleProfileInput,
): Promise<AuthIdentity | null> {
  const email = profile.email.toLowerCase();
  // K-5: email Google hanya dipercaya bila Google menyatakan terverifikasi.
  if (profile.emailVerified !== true) return null;
  const platformUser = await masterPrisma.platformUser.findUnique({ where: { email } });
  if (platformUser) {
    // K-6: akun platform nonaktif ditolak; role dari membership DB.
    if (platformUser.status !== 'ACTIVE') return null;
    const membership = await masterPrisma.tenantMembership.findFirst({
      where: { userId: platformUser.id, membershipStatus: 'ACTIVE' },
      include: {
        tenant: { select: { id: true, tenantCode: true, companyName: true, tenantStatus: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!platformUser.emailVerifiedAt) {
      await masterPrisma.platformUser
        .update({ where: { id: platformUser.id }, data: { emailVerifiedAt: new Date() } })
        .catch(() => {});
    }
    const identity: AuthIdentity = {
      id: platformUser.id,
      name: platformUser.name,
      email: platformUser.email,
      image: profile.image ?? null,
      organizationId: membership?.tenant.id,
      organizationName: membership?.tenant.companyName ?? platformUser.name,
      role: membership?.roleReference ?? null,
      isSuperAdmin: platformUser.isSuperAdmin,
      loginDoor: 'office',
      tenantCode: membership?.tenant.tenantCode ?? null,
      tenantId: membership?.tenant.id ?? null,
      tenantStatus: membership?.tenant.tenantStatus ?? null,
      tokenVersion: platformUser.tokenVersion,
    };
    if (!membership) {
      const pending = await masterPrisma.tenantRegistration.findFirst({
        where: {
          platformUserId: platformUser.id,
          status: { in: ['PENDING_VERIFICATION', 'NEEDS_REVISION', 'REJECTED'] },
        },
        select: { id: true, status: true },
        orderBy: { createdAt: 'desc' },
      });
      if (pending) {
        identity.pendingRegistrationId = pending.id;
        identity.pendingRegistrationStatus = pending.status;
      } else {
        return null;
      }
    }
    return identity;
  }

  const dbUser = await prisma.user.findUnique({ where: { email } });
  if (!dbUser) {
    // (b) Pengguna baru: buat tenant via provisioning engine.
    const adminName = profile.name || email.split('@')[0];
    const companyName = profile.name || email.split('@')[0];
    const quota = await hitRateLimits([
      ['provisioning-global', 'global'],
      ['google-register-email', email],
    ]);
    if (!quota.allowed) return null;
    const created = await registerCompany({
      companyName,
      adminName,
      adminEmail: email,
      adminPassword: undefined,
    });
    await masterPrisma.platformUser
      .update({ where: { id: created.platformUserId }, data: { emailVerifiedAt: new Date() } })
      .catch(() => {});
    return {
      id: created.platformUserId,
      name: adminName,
      email,
      image: profile.image ?? null,
      organizationId: created.tenantId,
      organizationName: companyName,
      role: 'OWNER',
      isSuperAdmin: false,
      loginDoor: 'office',
      tenantCode: created.tenantCode,
      tenantId: created.tenantId,
      tenantStatus: null,
      tokenVersion: 0,
    };
  }
  // (c) Hanya ada di legacy — jalur lama.
  const membership = await prisma.membership.findFirst({
    where: { userId: dbUser.id, status: 'ACTIVE' },
    include: { organization: true, role: true },
    orderBy: { joinedAt: 'asc' },
  });
  if (!membership || dbUser.status !== 'ACTIVE') return null;
  if (!membership.organization.isActive) return null;
  if (await isLoginBlockedBySubscription(membership.organizationId, false)) return null;
  return {
    id: dbUser.id,
    name: dbUser.name,
    email: dbUser.email,
    image: dbUser.avatar ?? profile.image ?? null,
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    role: membership.role.name,
    isSuperAdmin: dbUser.isSuperAdmin,
    loginDoor: 'office',
    tokenVersion: dbUser.tokenVersion,
  };
}
