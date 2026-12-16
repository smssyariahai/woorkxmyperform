'use server';

import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { clientIpFromHeaders } from '@/lib/client-ip';
import { hitRateLimits } from '@/lib/auth-rate-limit';
import { legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { sendPasswordResetEmail, sendRegistrationNoticeEmail } from '@/lib/mailer';
import { hashPassword } from '@/lib/password';
import { audit } from '@/lib/audit';
import { verifyTurnstile } from '@/lib/system-settings';
import { startCompanyRegistration } from '@/lib/tenant/email-verification';
import { hashToken } from '@/lib/token-hash';
import { revokeAllSessions } from '@/lib/session-revocation';
import {
  registerSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type RegisterInput,
} from '@/lib/validation';

export async function registerAction(input: RegisterInput, turnstileToken?: string) {
  // K-3: registrasi memprovisioning database tenant — batasi per IP+email.
  const ip = clientIpFromHeaders((n) => headers().get(n));
  const rl = await hitRateLimits([
    ['register-ip', ip],
    ['register-email', String(input?.email ?? '').toLowerCase().trim()],
  ]);
  if (!rl.allowed) {
    return {
      ok: false as const,
      message: `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${Math.ceil(rl.retryAfterSec / 60)} menit.`,
    };
  }
  if (!(await verifyTurnstile(turnstileToken))) {
    return { ok: false as const, message: 'Verifikasi keamanan gagal. Silakan coba lagi.' };
  }
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, errors: parsed.error.flatten().fieldErrors, message: 'Periksa kembali form Anda.' };
  }
  const { name, company, email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  // K-5 (Fase 2 audit): registrasi form sederhana TIDAK lagi langsung
  // memprovisioning database tenant. Yang dibuat hanya pendaftaran
  // menunggu verifikasi email; tenant dibuat sesudah tautan di email
  // diklik (lib/tenant/email-verification.ts). SMTP belum diatur =
  // pendaftaran tersimpan untuk verifikasi manual Administrator Pusat,
  // dengan pesan jelas ke pendaftar — bukan gagal diam-diam.
  let result;
  try {
    result = await startCompanyRegistration({
      companyName: company,
      adminName: name.trim(),
      adminEmail: normalizedEmail,
      adminPassword: password,
    });
  } catch (e: any) {
    console.error('[registerAction] registrasi gagal:', e);
    return { ok: false as const, message: 'Pendaftaran gagal. Silakan coba lagi.' };
  }
  if (result.outcome === 'slug_taken') {
    return { ok: false as const, message: 'Nama perusahaan sudah dipakai. Silakan pilih nama lain.' };
  }
  if (result.outcome === 'email_taken') {
    // K-16: jangan bocorkan email sudah terdaftar. Balasan sama persis
    // dengan pendaftaran yang menunggu verifikasi; pemilik email diberi
    // tahu lewat email (tanpa token) agar sadar ada percobaan ini.
    void sendRegistrationNoticeEmail({ to: normalizedEmail, companyName: company }).catch(
      () => {},
    );
    return {
      ok: true as const,
      message:
        'Pendaftaran diterima. Periksa email Anda untuk tautan verifikasi — kantor Anda dibuat sesudah email terverifikasi.',
    };
  }
  if (result.outcome === 'smtp_not_configured' || result.outcome === 'send_failed') {
    return {
      ok: true as const,
      message:
        'Pendaftaran Anda tersimpan, tetapi email verifikasi belum bisa dikirim (pengaturan email server belum lengkap). Administrator WOORK akan memverifikasi pendaftaran Anda secara manual — kantor belum dibuat sampai verifikasi selesai.',
    };
  }
  return {
    ok: true as const,
    message:
      'Pendaftaran diterima. Periksa email Anda untuk tautan verifikasi — kantor Anda dibuat sesudah email terverifikasi.',
  };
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
  // K-3/K-15: batasi per email+IP. Bila dibatasi, balas sukses generik
  // TANPA membuat/menghapus token dan tanpa mengirim email — tidak
  // membocorkan status akun, tidak membatalkan token korban.
  const ip = clientIpFromHeaders((n) => headers().get(n));
  const rl = await hitRateLimits([
    ['forgot-email', normalizedEmail],
    ['forgot-ip', ip],
  ]);
  if (!rl.allowed) return { ok: true as const };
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
    // K-15: token yang masih segar (<10 menit, belum terpakai) TIDAK
    // dihapus/diganti dan email TIDAK dikirim ulang — permintaan
    // berulang tidak bisa membatalkan tautan korban atau membanjiri
    // kotak masuknya. Balasan tetap sukses generik.
    const recent = await legacyPrisma.passwordResetToken.findFirst({
      where: {
        OR: [
          ...(user ? [{ userId: user.id }] : []),
          ...(platformUser ? [{ platformUserId: platformUser.id }] : []),
        ],
        usedAt: null,
        expiresAt: { gt: new Date(Date.now() + 50 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (!recent) {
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
          // K-12: hanya hash yang disimpan.
          token: hashToken(token),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const link = `${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/reset-password?token=${token}`;
      // Kirim async: waktu respons tidak membocorkan apakah email
      // terdaftar (SMTP lambat hanya di jalur akun ada). Gagal kirim
      // tercatat di log, tidak dibocorkan ke pemanggil.
      void sendPasswordResetEmail(normalizedEmail, link).then((sent) => {
        if (!sent.ok) {
          console.error(
            `[auth] reset email untuk ${normalizedEmail} gagal: ${sent.reason}${sent.error ? ` — ${sent.error}` : ''}`,
          );
        }
      });
      if (process.env.NODE_ENV !== 'production') {
        return { ok: true as const, devLink: link };
      }
    }
  } else {
    // K-15/K-16: samakan kerja jalur email tak dikenal (hash token
    // dummy) agar timing tidak menjadi oracle enumerasi.
    hashToken(randomUUID() + randomUUID());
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
  // K-3: rem kasar percobaan reset per IP + per token.
  const ip = clientIpFromHeaders((n) => headers().get(n));
  const rl = await hitRateLimits([
    ['reset-ip', ip],
    ['reset-token', parsed.data.token],
  ]);
  if (!rl.allowed) {
    return { ok: false as const, message: 'Terlalu banyak percobaan. Coba lagi nanti.' };
  }
  const rec = await legacyPrisma.passwordResetToken.findUnique({
    // K-12: lookup berdasarkan hash token.
    where: { token: hashToken(parsed.data.token) },
  });
  if (!rec || rec.usedAt || rec.expiresAt < new Date()) {
    return { ok: false as const, message: 'Link reset tidak valid atau sudah kedaluwarsa.' };
  }
  // Klaim token secara atomik (sekali pakai): dua submit bersamaan,
  // hanya satu yang menang.
  const claimed = await legacyPrisma.passwordResetToken.updateMany({
    where: { id: rec.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) {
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
  // K-4: reset password mencabut semua sesi lama di kedua penyimpan.
  const resetEmails = new Set<string>();
  if (rec.platformUserId) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { id: rec.platformUserId },
      select: { email: true },
    });
    if (pu) resetEmails.add(pu.email);
  }
  if (rec.userId) {
    const lu = await legacyPrisma.user.findUnique({
      where: { id: rec.userId },
      select: { email: true },
    });
    if (lu) resetEmails.add(lu.email);
  }
  for (const email of resetEmails) {
    await revokeAllSessions({ email });
  }
  return { ok: true as const };
}
