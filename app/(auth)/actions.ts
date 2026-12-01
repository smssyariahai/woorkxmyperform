'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { sendPasswordResetEmail } from '@/lib/mailer';
import { hashPassword } from '@/lib/password';
import { audit } from '@/lib/audit';
import { verifyTurnstile } from '@/lib/system-settings';
import { registerCompany } from '@/lib/tenant/registration';
import {
  registerSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type RegisterInput,
} from '@/lib/validation';

export async function registerAction(input: RegisterInput, turnstileToken?: string) {
  if (!(await verifyTurnstile(turnstileToken))) {
    return { ok: false as const, message: 'Verifikasi keamanan gagal. Silakan coba lagi.' };
  }
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, errors: parsed.error.flatten().fieldErrors, message: 'Periksa kembali form Anda.' };
  }
  const { name, company, email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  // LAPISAN B: registrasi self-service kini lewat provisioning engine
  // (database-per-tenant). TIDAK ADA lagi tulis ke woork_saas di sini:
  // tidak ada Organization/Subscription/seedOrgDefaults/User/Membership
  // legacy. Slug dicek unik di Tenant.companySlug di dalam registerCompany
  // (uniqueSlug lama yang mengecek Organization woork_saas sudah dihapus —
  // ia hanya dipakai di sini, bukan di tempat lain).
  // CATATAN: `phone` dari form masih divalidasi schema, tapi tidak lagi
  // disimpan di mana pun — PlatformUser (master) tidak punya kolom phone.
  let result: { tenantId: string; tenantCode: string; platformUserId: string };
  try {
    result = await registerCompany({
      companyName: company,
      adminName: name.trim(),
      adminEmail: normalizedEmail,
      adminPassword: password,
    });
  } catch (e: any) {
    const msg = String(e?.message ?? '');
    if (msg.includes('slug sudah dipakai')) {
      return { ok: false as const, message: 'Nama perusahaan sudah dipakai. Silakan pilih nama lain.' };
    }
    if (msg.includes('email sudah terdaftar')) {
      return { ok: false as const, message: 'Email sudah terdaftar. Silakan masuk.' };
    }
    // Pesan validasi registerCompany sudah ramah — teruskan apa adanya.
    if (
      msg.startsWith('Nama perusahaan') ||
      msg.startsWith('Nama admin') ||
      msg.startsWith('format email') ||
      msg.startsWith('Password minimal') ||
      msg.startsWith('slug tidak valid') ||
      msg.startsWith('Terjadi bentrok kode tenant')
    ) {
      return { ok: false as const, message: msg };
    }
    console.error('[registerAction] registrasi gagal:', e);
    return { ok: false as const, message: 'Pendaftaran gagal. Silakan coba lagi.' };
  }

  // Sukses: provisioning database tenant sedang berjalan async.
  // BUKAN auto-login — arahkan ke halaman status provisioning; halaman itu
  // yang mengarahkan ke /login?tenant=<code> setelah database ACTIVE.
  // redirect() melempar NEXT_REDIRECT; server action yang dipanggil dari
  // client component akan menavigasi browser ke URL tersebut.
  redirect(`/provisioning?tenant=${result.tenantCode}`);
}

export async function forgotPasswordAction(email: string, turnstileToken?: string) {
  if (!(await verifyTurnstile(turnstileToken))) {
    return { ok: false as const, message: 'Verifikasi keamanan gagal. Silakan coba lagi.' };
  }
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    return { ok: false as const, message: 'Format email tidak valid.' };
  }
  const normalizedEmail = parsed.data.email.toLowerCase().trim();
  // Cari akun di kedua penyimpan identitas: User legacy (woork_saas) dan
  // PlatformUser (master). Akun Client Admin baru hanya ada sebagai
  // PlatformUser — alur lama yang hanya mencari User legacy diam-diam
  // tidak pernah membuat token untuk mereka.
  // Selalu balas sukses agar tidak membocorkan email terdaftar.
  const [user, platformUser] = await Promise.all([
    legacyPrisma.user.findUnique({ where: { email: normalizedEmail } }),
    masterPrisma.platformUser.findUnique({ where: { email: normalizedEmail } }),
  ]);
  if (user || platformUser) {
    if (user) {
      await legacyPrisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
    }
    if (platformUser) {
      await legacyPrisma.passwordResetToken.deleteMany({ where: { platformUserId: platformUser.id, usedAt: null } });
    }
    const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    await legacyPrisma.passwordResetToken.create({
      data: {
        userId: user?.id ?? null,
        platformUserId: platformUser?.id ?? null,
        token,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const link = `${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/reset-password?token=${token}`;
    // Kirim tautan lewat SMTP (bukan cuma dicatat di console seperti dulu).
    // Gagal kirim tidak dibocorkan ke pemanggil; tercatat di log server.
    const sent = await sendPasswordResetEmail(normalizedEmail, link);
    if (!sent.ok) {
      console.error(
        `[auth] reset email untuk ${normalizedEmail} gagal: ${sent.reason}${sent.error ? ` — ${sent.error}` : ''}`,
      );
    }
    if (process.env.NODE_ENV !== 'production') {
      return { ok: true as const, devLink: link };
    }
  }
  return { ok: true as const };
}

export async function resetPasswordAction(token: string, password: string, confirmPassword: string, turnstileToken?: string) {
  if (!(await verifyTurnstile(turnstileToken))) {
    return { ok: false as const, message: 'Verifikasi keamanan gagal. Silakan coba lagi.' };
  }
  const parsed = resetPasswordSchema.safeParse({ token, password, confirmPassword });
  if (!parsed.success) {
    return { ok: false as const, errors: parsed.error.flatten().fieldErrors, message: 'Periksa kembali form Anda.' };
  }
  const rec = await legacyPrisma.passwordResetToken.findUnique({
    where: { token: parsed.data.token },
  });
  if (!rec || rec.usedAt || rec.expiresAt < new Date()) {
    return { ok: false as const, message: 'Link reset tidak valid atau sudah kedaluwarsa.' };
  }
  const hashed = await hashPassword(parsed.data.password);
  // Token bisa menunjuk ke PlatformUser (master), User legacy, atau
  // keduanya (email yang sama di kedua penyimpan) — perbarui semuanya
  // agar password tetap sinkron.
  if (rec.platformUserId) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { id: rec.platformUserId },
      select: { id: true, email: true },
    });
    if (!pu) {
      return { ok: false as const, message: 'Link reset tidak valid atau sudah kedaluwarsa.' };
    }
    await masterPrisma.platformUser.update({
      where: { id: pu.id },
      data: { passwordHash: hashed },
    });
  }
  if (rec.userId) {
    const lu = await legacyPrisma.user.findUnique({
      where: { id: rec.userId },
      select: { id: true, email: true },
    });
    if (lu) {
      await legacyPrisma.user.update({
        where: { id: lu.id },
        data: { password: hashed },
      });
      const membership = await legacyPrisma.membership.findFirst({
        where: { userId: lu.id, status: 'ACTIVE' },
        orderBy: { joinedAt: 'asc' },
      });
      if (membership) {
        await audit({
          organizationId: membership.organizationId,
          userId: lu.id,
          action: 'PASSWORD_RESET',
          module: 'AUTH',
          description: `${lu.email} mereset password`,
        });
      }
    }
  }
  await legacyPrisma.passwordResetToken.update({ where: { id: rec.id }, data: { usedAt: new Date() } });
  return { ok: true as const };
}
