/**
 * Verifikasi email sebelum provisioning (Fase 2 audit 2026-12-16, K-5).
 *
 * Jalur pendaftaran yang dulu langsung memprovisioning database tenant:
 *   1. registerAction (form sederhana Jalur A) — kini hanya membuat
 *      PendingCompanyRegistration + mengirim tautan verifikasi.
 *      Database tenant baru dibuat sesudah tautan diklik (atau
 *      diverifikasi manual Administrator Pusat).
 *   2. Google pengguna baru — email terbukti dari klaim
 *      email_verified Google + kuota provisioning (lib/auth.ts).
 * Jalur B (wizard) tidak berubah: provisioning hanya sesudah Master
 * menyetujui dokumen + aturan bayar-dulu yang sudah ada.
 *
 * SMTP kosong/gagal BUKAN gagal diam-diam dan BUKAN jalan pintas
 * provisioning: pendaftaran tersimpan dengan emailStatus terlihat,
 * peringatan keras di log + audit platform, pengguna diberi tahu
 * jelas, dan Administrator Pusat bisa memverifikasi manual dari
 * /admin/verifikasi-pendaftaran (atau mengatur SMTP lalu pengguna
 * mendaftar ulang untuk tautan baru).
 *
 * Token hanya disimpan sebagai SHA-256 hash (K-12), berlaku 24 jam,
 * sekali pakai (baris dihapus saat verifikasi berhasil).
 */
import { randomUUID } from 'node:crypto';
import { masterPrisma } from './master';
import { registerCompany } from './registration';
import { hashToken } from '../token-hash';
import { hashPassword } from '../password';
import { slugify } from '../utils';
import { hitRateLimit } from '../auth-rate-limit';
import { sendEmailVerificationEmail } from '../mailer';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export type StartRegistrationResult =
  | { outcome: 'verification_sent' }
  | { outcome: 'smtp_not_configured' }
  | { outcome: 'send_failed' }
  | { outcome: 'email_taken' }
  | { outcome: 'slug_taken' };

function appBaseUrl(): string {
  return (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * Mulai pendaftaran Jalur A: simpan pending + kirim tautan verifikasi.
 * TIDAK membuat PlatformUser/Tenant/database apa pun.
 * Email yang sudah terdaftar -> 'email_taken' (pemanggil membalas
 * generik K-16 + pemberitahuan ke pemilik email).
 */
export async function startCompanyRegistration(input: {
  companyName: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}): Promise<StartRegistrationResult> {
  const adminEmail = input.adminEmail.trim().toLowerCase();
  const companyName = input.companyName.trim();
  const adminName = input.adminName.trim();

  const existingUser = await masterPrisma.platformUser.findUnique({
    where: { email: adminEmail },
    select: { id: true },
  });
  if (existingUser) return { outcome: 'email_taken' };

  const slug = slugify(companyName);
  const slugTaken = await masterPrisma.tenant.findUnique({
    where: { companySlug: slug },
    select: { id: true },
  });
  if (slugTaken) return { outcome: 'slug_taken' };

  const token = randomUUID() + randomUUID().replace(/-/g, '');
  const passwordHash = await hashPassword(input.adminPassword);
  // Satu pending per email: pendaftaran ulang mengganti tautan lama.
  await masterPrisma.pendingCompanyRegistration.deleteMany({
    where: { adminEmail },
  });
  const pending = await masterPrisma.pendingCompanyRegistration.create({
    data: {
      companyName,
      adminName,
      adminEmail,
      passwordHash,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
      emailStatus: 'PENDING',
    },
  });
  // Bersihkan pending kedaluwarsa sesekali (tanpa cron khusus).
  masterPrisma.pendingCompanyRegistration
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(() => {});

  const link = `${appBaseUrl()}/verify-email?token=${encodeURIComponent(token)}`;
  const sent = await sendEmailVerificationEmail({
    to: adminEmail,
    name: adminName,
    companyName,
    link,
  });
  if (sent.ok) {
    await masterPrisma.pendingCompanyRegistration.update({
      where: { id: pending.id },
      data: { emailStatus: 'SENT' },
    });
    return { outcome: 'verification_sent' };
  }
  const emailStatus =
    sent.reason === 'not_configured' ? 'SMTP_NOT_CONFIGURED' : 'SEND_FAILED';
  await masterPrisma.pendingCompanyRegistration.update({
    where: { id: pending.id },
    data: { emailStatus },
  });
  console.error(
    `[email-verification] PERINGATAN: email verifikasi untuk pendaftaran "${companyName}" ` +
      `tidak terkirim (${emailStatus}). Pendaftaran menunggu verifikasi manual Administrator ` +
      `Pusat di /admin/verifikasi-pendaftaran, atau atur SMTP di Pengaturan Sistem.`,
  );
  await masterPrisma.platformAuditLog
    .create({
      data: {
        action: 'EMAIL_VERIFICATION_NOT_SENT',
        metadata: JSON.stringify({
          pendingRegistrationId: pending.id,
          companyName,
          adminEmail,
          emailStatus,
        }),
      },
    })
    .catch(() => {});
  return {
    outcome: emailStatus === 'SMTP_NOT_CONFIGURED' ? 'smtp_not_configured' : 'send_failed',
  };
}

export type CompleteRegistrationResult =
  | { ok: true; tenantId: string; tenantCode: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'quota' | 'conflict'; message: string };

async function provisionFromPending(
  pending: {
    id: string;
    companyName: string;
    adminName: string;
    adminEmail: string;
    passwordHash: string;
  },
  verifiedBy: 'email-link' | 'admin-manual',
): Promise<CompleteRegistrationResult> {
  // Kuota global provisioning self-service (K-5). Verifikasi manual
  // admin tidak dibatasi kuota — itu keputusan manusia.
  if (verifiedBy === 'email-link') {
    const quota = await hitRateLimit('provisioning-global', 'global');
    if (!quota.allowed) {
      return {
        ok: false,
        reason: 'quota',
        message:
          'Pembuatan kantor sedang dibatasi sementara karena banyak pendaftaran. Coba lagi dalam 1 jam — tautan verifikasi Anda tetap berlaku.',
      };
    }
  }
  let created: { tenantId: string; tenantCode: string; platformUserId: string };
  try {
    created = await registerCompany({
      companyName: pending.companyName,
      adminName: pending.adminName,
      adminEmail: pending.adminEmail,
      adminPasswordHash: pending.passwordHash,
    });
  } catch (e: any) {
    const msg = String(e?.message ?? '');
    if (msg.includes('email sudah terdaftar') || msg.includes('slug sudah dipakai')) {
      // Email/slug keburu dipakai jalur lain selama menunggu verifikasi.
      await masterPrisma.pendingCompanyRegistration
        .delete({ where: { id: pending.id } })
        .catch(() => {});
      return {
        ok: false,
        reason: 'conflict',
        message:
          'Email atau nama perusahaan ini sudah terdaftar. Silakan masuk, atau daftar dengan nama lain.',
      };
    }
    throw e;
  }
  await masterPrisma.platformUser
    .update({
      where: { id: created.platformUserId },
      data: { emailVerifiedAt: new Date() },
    })
    .catch(() => {});
  await masterPrisma.pendingCompanyRegistration
    .delete({ where: { id: pending.id } })
    .catch(() => {});
  await masterPrisma.platformAuditLog
    .create({
      data: {
        action: 'EMAIL_VERIFIED_COMPANY_CREATED',
        tenantId: created.tenantId,
        metadata: JSON.stringify({
          companyName: pending.companyName,
          adminEmail: pending.adminEmail,
          verifiedBy,
        }),
      },
    })
    .catch(() => {});
  return { ok: true, tenantId: created.tenantId, tenantCode: created.tenantCode };
}

/** Selesaikan verifikasi dari tautan email (token plaintext dari URL). */
export async function completeCompanyRegistration(
  token: string,
): Promise<CompleteRegistrationResult> {
  if (!token) {
    return { ok: false, reason: 'invalid', message: 'Tautan verifikasi tidak valid.' };
  }
  const pending = await masterPrisma.pendingCompanyRegistration.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!pending) {
    return {
      ok: false,
      reason: 'invalid',
      message: 'Tautan verifikasi tidak valid atau sudah dipakai. Silakan daftar ulang.',
    };
  }
  if (pending.expiresAt.getTime() <= Date.now()) {
    await masterPrisma.pendingCompanyRegistration
      .delete({ where: { id: pending.id } })
      .catch(() => {});
    return {
      ok: false,
      reason: 'expired',
      message: 'Tautan verifikasi sudah kedaluwarsa (24 jam). Silakan daftar ulang.',
    };
  }
  return provisionFromPending(pending, 'email-link');
}

/** Verifikasi manual oleh Administrator Pusat (SMTP belum diatur). */
export async function approvePendingCompanyRegistration(
  pendingId: string,
): Promise<CompleteRegistrationResult> {
  const pending = await masterPrisma.pendingCompanyRegistration.findUnique({
    where: { id: pendingId },
  });
  if (!pending) {
    return { ok: false, reason: 'invalid', message: 'Pendaftaran menunggu verifikasi tidak ditemukan.' };
  }
  return provisionFromPending(pending, 'admin-manual');
}

export async function rejectPendingCompanyRegistration(
  pendingId: string,
): Promise<boolean> {
  const res = await masterPrisma.pendingCompanyRegistration.deleteMany({
    where: { id: pendingId },
  });
  return res.count > 0;
}
