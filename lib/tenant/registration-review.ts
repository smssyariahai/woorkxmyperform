// lib/tenant/registration-review.ts — Verifikasi Master atas pendaftaran
// Jalur B (Fase 3, Bab 7.1). Server-only.
//
// Setujui memakai ulang registerCompany (JANGAN ubah isinya): admin pertama
// = kontak Q4 self assessment. Fase 6 (Q9): bila pendaftaran membawa
// adminPasswordHash (kata sandi dibuat di wizard publik), hash itu
// diteruskan ke registerCompany menjadi PlatformUser.passwordHash — admin
// bisa langsung masuk setelah disetujui. Tanpa hash, tetap jalur OAuth
// (admin mengatur password lewat /forgot-password).
// Email keputusan (disetujui / perlu perbaikan / ditolak) DIKIRIM ke
// picEmail pendaftar via lib/mailer.ts — best-effort SETELAH transaksi
// keputusan commit, tidak pernah menggagalkan keputusan (bila SMTP belum
// diatur, hasilnya { ok:false, reason:'not_configured' } dan Master
// diberitahu lewat respons API supaya bisa memberi tahu PIC manual).
// Subscription bawaan registerCompany (FREE, trial 14 hari, kuota 10)
// ditimpa sesudahnya dengan paket pendaftaran (satu transaksi master).
import { rm } from 'fs/promises';
import { join } from 'path';
import { OFFICE_DOMAIN } from '../office-domain';
import { masterPrisma } from '@/lib/tenant/master';
import { registerCompany } from '@/lib/tenant/registration';
import {
  buildPackageSnapshot,
  RegistrationError,
  saveValidatedDocs,
  validateRegistrationDocs,
  validateRegistrationFields,
  validateRegistrationPackage,
  rotateRegistrationStatusToken,
  verifyRegistrationToken,
  type CreateRegistrationInput,
  type RegistrationFiles,
  type SelfAssessmentInput,
} from '@/lib/tenant/tenant-registration';
import { slugify } from '@/lib/utils';
import { syncPackageModulesToTenant } from './package-sync';
import { issueFirstInvoice } from './subscription-automation';
import { ensureOfficeDns } from '@/lib/cloudflare';
import {
  sendRegistrationApprovedEmail,
  sendRegistrationRejectedEmail,
  sendRegistrationRevisionEmail,
  type MailSendResult,
} from '@/lib/mailer';

/** Hasil pengiriman email keputusan (best-effort, tidak pernah melempar). */
export type RegistrationDecisionEmailResult =
  | { ok: true; to: string; messageId?: string }
  | { ok: false; to?: string; reason: 'not_configured' | 'send_failed'; error?: string };

function toDecisionEmailResult(
  to: string,
  r: MailSendResult & { messageId?: string },
): RegistrationDecisionEmailResult {
  if (r.ok) return { ok: true, to, messageId: r.messageId };
  return { ok: false, to, reason: r.reason, error: r.error };
}

/** URL dasar aplikasi publik (dipakai tautan di email keputusan). */
function appUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || 'https://woork.id';
  return raw.replace(/\/+$/, '');
}

function registrationPublicLinks(registrationId: string, statusToken: string) {
  const base = appUrl();
  const ref = encodeURIComponent(registrationId);
  const token = encodeURIComponent(statusToken);
  return {
    statusUrl: `${base}/register/status?ref=${ref}&token=${token}`,
    resubmitUrl: `${base}/register/resubmit?ref=${ref}&token=${token}`,
    registerUrl: `${base}/register`,
    loginUrl: `${base}/login`,
    forgotPasswordUrl: `${base}/forgot-password`,
  };
}
import {
  deriveBusinessType,
  normalizeLegalEntityType,
} from './legal-entity';
import { getTenantClientForCode } from './resolver';
import { linkRegistrationDocumentsToTenant } from './registration-documents-link';
import { applyCompanyProfileSeed } from './seed-tenant';

export interface ApproveRegistrationResult {
  tenantId: string;
  tenantCode: string;
  adminEmail: string;
  startChoice: string;
  /** Bila sinkronisasi modul paket ke DB tenant gagal (mis. provisioning
   *  belum selesai) — persetujuan TETAP berhasil; jalankan ulang via
   *  scripts/sync-package-modules.ts. */
  packageSyncWarning?: string;
  /** Bila pembuatan DNS subdomain kantor gagal — persetujuan TETAP berhasil;
   *  situs kantor <slug>.woork.id belum bisa dibuka sampai DNS dibuat
   *  (tombol/endpoint subdomain di halaman tenant, atau manual di dashboard
   *  Cloudflare). Tanpa kredensial Cloudflare di server, DNS selalu gagal di sini. */
  dnsWarning?: string;
  /** true bila kata sandi yang dibuat pendaftar di wizard benar-benar
   *  dipakai sebagai kata sandi akun admin baru (Fase 6 Q9). false bila
   *  pendaftaran tanpa password, tenant sudah ada sebelumnya (adopsi), atau
   *  admin sudah punya akun platform — pada ketiga kasus itu hash TIDAK
   *  diterapkan ke akun yang sudah ada. */
  passwordReady: boolean;
  /** Fase 7: bila dokumen pendaftaran gagal dihubungkan ke CompanyDocument
   *  tenant yang diadopsi (sudah ACTIVE dari sebelum Fase 7) — persetujuan
   *  TETAP berhasil; hubungkan ulang manual / laporkan. */
  documentLinkWarning?: string;
  /** Bayar-dulu (2026-12-03): invoice pertama yang diterbitkan saat
   *  approve pendaftaran PAID (null bila TRIAL / tidak diterbitkan). */
  firstInvoice?: {
    id: string;
    number: string;
    total: number;
    validUntil: Date;
  } | null;
  /** Bayar-dulu (2026-12-03): bila invoice pertama GAGAL diterbitkan
   *  (mis. paket harga khusus) — persetujuan TETAP berhasil; Master harus
   *  menerbitkan invoice manual sebelum tenant bisa membayar. */
  firstInvoiceWarning?: string;
  /** Hasil pengiriman email persetujuan ke picEmail (best-effort). */
  email?: RegistrationDecisionEmailResult;
}

function parseSelfAssessment(raw: string): SelfAssessmentInput {
  try {
    const v = JSON.parse(raw) as SelfAssessmentInput;
    if (!v || typeof v.adminName !== 'string' || typeof v.adminEmail !== 'string') {
      throw new Error('bad self assessment');
    }
    return v;
  } catch {
    throw new RegistrationError(
      'Data self assessment pendaftaran ini rusak dan tidak bisa diproses.',
      400,
    );
  }
}

function parsePackageSnapshot(raw: string): Record<string, any> | null {
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch {
    return null;
  }
}

/**
 * Jaring pengaman idempotensi: bila registerCompany gagal karena slug/email
 * sudah dipakai, periksa apakah tenant itu sebenarnya sudah dibuat pada
 * percobaan persetujuan sebelumnya (yang gagal sebelum penanda APPROVED
 * tersimpan). Adopsi hanya bila OWNER tenant itu adalah admin Q4 yang sama
 * dan belum ada pendaftaran lain yang mengklaim tenant tersebut.
 */
async function findOrphanTenant(
  companyName: string,
  adminEmailLower: string,
  registrationId: string,
): Promise<{ tenantId: string; tenantCode: string } | null> {
  const slug = slugify(companyName);
  const tenant = await masterPrisma.tenant.findUnique({
    where: { companySlug: slug },
    select: { id: true, tenantCode: true },
  });
  if (!tenant) return null;
  const claimed = await masterPrisma.tenantRegistration.findFirst({
    where: { tenantId: tenant.id, NOT: { id: registrationId } },
    select: { id: true },
  });
  if (claimed) return null;
  const owner = await masterPrisma.tenantMembership.findFirst({
    where: { tenantId: tenant.id, roleReference: 'OWNER' },
    select: { userId: true },
  });
  if (!owner) return null;
  const user = await masterPrisma.platformUser.findUnique({
    where: { id: owner.userId },
    select: { email: true },
  });
  if (!user || user.email.toLowerCase() !== adminEmailLower) return null;
  return { tenantId: tenant.id, tenantCode: tenant.tenantCode };
}

/**
 * Setujui pendaftaran: buat tenant via registerCompany (atau lanjutkan bila
 * tenantId sudah terisi), timpa Subscription dengan paket pendaftaran,
 * tandai APPROVED, audit. Aman diulang bila tenantId sudah terisi.
 */
export async function approveRegistration(
  registrationId: string,
  decidedByUserId: string,
): Promise<ApproveRegistrationResult> {
  const reg = await masterPrisma.tenantRegistration.findUnique({
    where: { id: registrationId },
  });
  if (!reg) {
    throw new RegistrationError('Pendaftaran tidak ditemukan.', 404);
  }
  if (reg.status === 'APPROVED') {
    throw new RegistrationError('Pendaftaran ini sudah disetujui.', 409);
  }
  if (reg.status !== 'PENDING_VERIFICATION') {
    throw new RegistrationError(
      'Pendaftaran ini sudah diputuskan dan tidak bisa disetujui.',
      409,
    );
  }

  const sa = parseSelfAssessment(reg.selfAssessmentJson);
  const adminEmail = sa.adminEmail.trim().toLowerCase();

  let tenantId = reg.tenantId;
  let tenantCode: string | null = null;
  // Fase 6 (Q9): kata sandi pendaftaran hanya benar-benar dipakai bila
  // registerCompany dipanggil untuk akun baru — bukan bila tenant sudah ada
  // (adopsi orphan) atau admin sudah punya akun platform (hash tidak
  // diterapkan ke akun yang sudah ada, kata sandi lama tetap).
  // Login-lihat-status (2026-12-03): akun pendaftar SUDAH dibuat saat
  // submit — bila akun itu sudah punya kata sandi (dibuat saat submit /
  // disinkronkan saat resubmit), passwordReady TETAP true: email
  // persetujuan harus menyuruh masuk dengan kata sandi yang dibuat saat
  // mendaftar, bukan lewat lupa-password.
  const hadTenant = !!tenantId;
  const existing = !tenantId
    ? await masterPrisma.platformUser.findUnique({
        where: { email: adminEmail },
        select: { id: true, passwordHash: true },
      })
    : null;
  const passwordReady =
    !!reg.adminPasswordHash &&
    !hadTenant &&
    (!existing || !!existing.passwordHash);
  let adopted = false;
  // Fase 7 tambahan 2: brand + website + medsos pendaftaran diteruskan
  // sebagai companyProfile — provisioning (SEEDING) menulisnya ke
  // Organization tenant (satu mekanisme dengan Jalur A). Hanya bila ada
  // yang terisi; kosong = tidak dikirim (Organization lahir tanpa ketiganya).
  const hasCompanyFields = !!(reg.brandName || reg.website || reg.socialLinksJson);
  const companyProfile = hasCompanyFields
    ? {
        brandName: reg.brandName,
        website: reg.website,
        socialLinks: reg.socialLinksJson,
      }
    : undefined;
  if (!tenantId) {
    try {
      const res = await registerCompany({
        companyName: reg.companyName,
        adminName: sa.adminName,
        adminEmail: sa.adminEmail,
        // Phase 2: salin jenis usaha pendaftaran ke Tenant baru.
        legalEntityType: reg.legalEntityType,
        // Fase 6 (Q9): teruskan hash kata sandi pendaftar (bila ada) —
        // registerCompany memakainya apa adanya (tidak di-hash ulang).
        // Bila admin sudah punya akun platform (platformUserId), hash
        // TIDAK diterapkan ke akun yang sudah ada (kata sandi lama tetap).
        ...(reg.adminPasswordHash
          ? { adminPasswordHash: reg.adminPasswordHash }
          : {}),
        ...(existing ? { platformUserId: existing.id } : {}),
        // Fase 7: kunci idempotency pendaftaran + id pendaftaran —
        // registerCompany mengembalikan tenant yang sudah ada bila kunci
        // ini sudah pernah dipakai; provisioning menghubungkan dokumen
        // pendaftaran di langkah LINKING_DOCS.
        ...(reg.idempotencyKey ? { idempotencyKey: reg.idempotencyKey } : {}),
        registrationId: reg.id,
        // §10 (Fase 9): teruskan startChoice supaya Subscription master
        // lahir dengan keadaan yang benar (PAID -> AKTIF, trialEndsAt
        // NULL) — bukan TRIAL sesaat yang baru dikoreksi transaksi di
        // bawah. Tanpa ini provisioning async (SEEDING) yang membaca
        // master bisa berlomba dengan koreksi transaksi tersebut.
        startChoice: reg.startChoice === 'PAID' ? 'PAID' : 'TRIAL',
        // Fase 7 tambahan 2: brand + website + medsos -> Organization.
        ...(companyProfile ? { companyProfile } : {}),
      });
      tenantId = res.tenantId;
      tenantCode = res.tenantCode;
    } catch (e) {
      const adoptedTenant = await findOrphanTenant(
        reg.companyName,
        adminEmail,
        reg.id,
      );
      if (!adoptedTenant) {
        if (e instanceof Error) {
          throw new RegistrationError(e.message, 409);
        }
        throw e;
      }
      adopted = true;
      tenantId = adoptedTenant.tenantId;
      tenantCode = adoptedTenant.tenantCode;
    }
  }
  if (!tenantCode) {
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: tenantId },
      select: { tenantCode: true },
    });
    if (!tenant) {
      throw new RegistrationError(
        'Tenant pendaftaran ini tidak ditemukan.',
        409,
      );
    }
    tenantCode = tenant.tenantCode;
  }

  // Satu transaksi master: timpa Subscription + tandai APPROVED + audit.
  const snapshot = parsePackageSnapshot(reg.packageSnapshotJson);
  const isTrial = reg.startChoice === 'TRIAL';
  const userQuota = isTrial
    ? 5
    : (snapshot?.userTier?.maxUsers as number | null | undefined) ?? 10;
  const trialEndsAt = isTrial
    ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    : null;
  // Bayar-dulu (2026-12-03): langganan berbayar TIDAK langsung AKTIF —
  // periode belum mulai (currentPeriodEndsAt null) sampai pembayaran
  // pertama divalidasi (applyPayment). lifecycle MENUNGGAK + tenggang
  // 14 hari sebagai backstop auto-suspend §7.7. Trial tidak berubah.
  const approveNow = new Date();
  const graceEndsAt = isTrial
    ? null
    : new Date(approveNow.getTime() + 14 * 24 * 60 * 60 * 1000);
  await masterPrisma.$transaction(async (tx) => {
    await tx.subscription.update({
      where: { tenantId },
      data: {
        userTierId: reg.userTierId,
        storageTierId: reg.storageTierId,
        moduleKeys: reg.moduleKeys,
        packageSnapshotJson: reg.packageSnapshotJson,
        billingCycle: reg.billingCycle,
        // Fase 4: siklus hidup mengikuti pilihan mulai pendaftaran.
        // Bayar-dulu (2026-12-03): PAID -> MENUNGGAK (bukan AKTIF).
        lifecycleStatus: isTrial ? 'TRIAL' : 'MENUNGGAK',
        ...(isTrial
          ? {}
          : {
              lifecycleReason:
                'Menunggu pembayaran pertama — invoice pertama diterbitkan saat persetujuan.',
              lifecycleChangedAt: approveNow,
            }),
        currentPeriodEndsAt: null,
        graceEndsAt,
        trialEndsAt,
        userQuota,
      },
    });
    // Phase 2: pastikan jenis usaha tersalin ke Tenant — mencakup juga
    // tenant yang sudah ada sebelum approve ini (adopsi orphan dari
    // percobaan approve sebelumnya, atau tenantId sudah terisi).
    // Jenis Usaha eksplisit yang dipilih pendaftar diutamakan; pendaftaran
    // lama (businessType null) tetap diturunkan dari legalEntityType.
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        legalEntityType: normalizeLegalEntityType(reg.legalEntityType),
        businessType:
          reg.businessType ??
          deriveBusinessType(normalizeLegalEntityType(reg.legalEntityType)),
      },
    });
    await tx.tenantRegistration.update({
      where: { id: reg.id },
      data: {
        status: 'APPROVED',
        decidedByUserId,
        decidedAt: new Date(),
        decisionReason: null,
        tenantId,
      },
    });
    await tx.platformAuditLog.create({
      data: {
        actorUserId: decidedByUserId,
        action: 'REGISTRATION_APPROVED',
        tenantId,
        metadata: JSON.stringify({
          registrationId: reg.id,
          tenantId,
          tenantCode,
          adminEmail,
          startChoice: reg.startChoice,
          packageSnapshot: snapshot,
        }),
      },
    });
  });

  // Bayar-dulu (2026-12-03): terbitkan invoice pertama untuk pendaftaran
  // PAID (best-effort — persetujuan TETAP berhasil bila gagal, mis. paket
  // harga khusus; Master menerbitkan manual dan peringatan tampil di UI).
  // Email invoice dikirim best-effort di dalam issueFirstInvoice setelah
  // invoice commit.
  let firstInvoice: ApproveRegistrationResult['firstInvoice'] = null;
  let firstInvoiceWarning: string | undefined;
  if (!isTrial) {
    try {
      const sub = await masterPrisma.subscription.findUnique({
        where: { tenantId },
      });
      if (!sub) {
        throw new Error('Langganan tenant tidak ditemukan setelah persetujuan.');
      }
      const issued = await issueFirstInvoice(sub, {
        actorType: 'MASTER',
        actorUserId: decidedByUserId,
      });
      firstInvoice = {
        id: issued.invoice.id,
        number: issued.invoice.number,
        total:
          issued.invoice.baseAmount +
          issued.invoice.ppnAmount +
          issued.invoice.uniqueCode,
        validUntil: issued.invoice.validUntil,
      };
      if (!issued.created) {
        firstInvoiceWarning =
          'Invoice pertama sudah pernah diterbitkan sebelumnya — dipakai invoice yang sudah ada.';
      }
    } catch (e) {
      firstInvoiceWarning = (e as Error)?.message ?? String(e);
      console.error('[approveRegistration] penerbitan invoice pertama gagal:', firstInvoiceWarning);
    }
  }

  // Fase 7 (Bab 8 G1): sinkronkan paket -> baris SubscriptionModule di DB
  // tenant (menegakkan modul berbayar). Pilihan modul pendaftaran diteruskan
  // eksplisit: trial tanpa modul berarti TIDAK ADA modul berbayar yang aktif
  // (bukan semua aktif). Gagal di sini TIDAK menggagalkan
  // persetujuan — provisioning bisa saja belum selesai; skrip
  // scripts/sync-package-modules.ts bisa mengulang.
  // Bayar-dulu (2026-12-03): pendaftaran PAID disinkronkan dengan modul
  // KOSONG + status tenant PENDING_PAYMENT — modul paket terkunci sampai
  // pembayaran pertama divalidasi (applyPayment membuka lagi).
  let packageSyncWarning: string | undefined;
  try {
    await syncPackageModulesToTenant(
      tenantId,
      isTrial
        ? { moduleKeys: reg.moduleKeys }
        : { moduleKeys: [], subscriptionStatus: 'PENDING_PAYMENT' },
    );
  } catch (e) {
    packageSyncWarning = (e as Error)?.message ?? String(e);
    console.error('[approveRegistration] sinkronisasi modul paket gagal:', packageSyncWarning);
  }

  // Buatkan DNS subdomain kantor otomatis (sama seperti Jalur A): tanpa ini
  // <slug>.woork.id tidak mengarah ke server dan situs kantor 404.
  // Gagal di sini TIDAK menggagalkan persetujuan — DNS bisa dibuat ulang
  // dari halaman tenant; situs kantor tetap bisa dibuka via /o/<slug>.
  let dnsWarning: string | undefined;
  try {
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: tenantId },
      select: { companySlug: true },
    });
    if (!tenant?.companySlug) {
      dnsWarning = 'Slug perusahaan tidak ditemukan — DNS subdomain kantor tidak dibuat.';
    } else {
      const dns = await ensureOfficeDns(tenant.companySlug);
      if (!dns.ok) {
        dnsWarning = `DNS subdomain kantor (${tenant.companySlug}.${OFFICE_DOMAIN}) gagal dibuat: ${dns.error ?? 'tidak diketahui'}.`;
        console.error('[approveRegistration] pembuatan DNS kantor gagal:', dnsWarning);
      }
    }
  } catch (e) {
    dnsWarning = `DNS subdomain kantor gagal dibuat: ${(e as Error)?.message ?? String(e)}.`;
    console.error('[approveRegistration] pembuatan DNS kantor gagal:', dnsWarning);
  }

  // Fase 7: bila tenant DIADOPSI dalam keadaan sudah ACTIVE (dibuat
  // sebelum Fase 7 — langkah LINKING_DOCS belum ada saat provisioning-nya
  // jalan), hubungkan dokumen pendaftaran best-effort di sini. Jalur
  // segar TIDAK masuk sini: provisioning async-nya yang akan
  // menghubungkan (tenant masih PENDING_PROVISIONING saat ini).
  // Persetujuan TETAP berhasil bila linking gagal — hanya peringatan.
  let documentLinkWarning: string | undefined;
  if ((hadTenant || adopted) && tenantId && tenantCode) {
    try {
      const t = await masterPrisma.tenant.findUnique({
        where: { id: tenantId },
        select: { tenantStatus: true },
      });
      if (t?.tenantStatus === 'ACTIVE') {
        const owner = await masterPrisma.tenantMembership.findFirst({
          where: { tenantId, roleReference: 'OWNER' },
          select: { userId: true },
        });
        if (owner) {
          const client = await getTenantClientForCode(tenantCode);
          const linkResult = await linkRegistrationDocumentsToTenant(client, {
            tenantId,
            registrationId: reg.id,
            uploadedById: owner.userId,
          });
          console.log(
            `[approveRegistration] dokumen pendaftaran dihubungkan ke tenant adopsi: ${linkResult.linked} baru, ${linkResult.skipped} sudah ada`,
          );
          // Fase 7 tambahan 2: tenant adopsi tidak melewati SEEDING
          // (provisioning-nya sudah jalan sebelum approve ini) — tulis
          // brand + website + medsos best-effort ke Organization.
          if (hasCompanyFields && companyProfile) {
            await applyCompanyProfileSeed(client, tenantId, companyProfile);
          }
        }
      }
    } catch (e) {
      documentLinkWarning = (e as Error)?.message ?? String(e);
      console.error('[approveRegistration] linking dokumen pendaftaran gagal:', documentLinkWarning);
    }
  }

  // Email persetujuan ke PIC — best-effort SETELAH semua langkah di atas
  // (keputusan sudah commit; email yang sudah terkirim tidak bisa
  // dibatalkan, dan kegagalannya tidak boleh menggagalkan persetujuan).
  let email: RegistrationDecisionEmailResult | undefined;
  try {
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: tenantId },
      select: { companySlug: true },
    });
    // K-12: token tersimpan sebagai hash — rotasi untuk tautan email ini.
    const links = registrationPublicLinks(reg.id, await rotateRegistrationStatusToken(reg.id));
    const officeUrl = tenant?.companySlug
      ? `https://${tenant.companySlug}.${OFFICE_DOMAIN}`
      : links.statusUrl;
    const sent = await sendRegistrationApprovedEmail({
      to: reg.picEmail,
      picName: reg.picName,
      companyName: reg.companyName,
      adminEmail,
      officeUrl,
      loginUrl: links.loginUrl,
      forgotPasswordUrl: links.forgotPasswordUrl,
      statusUrl: links.statusUrl,
      passwordReady,
      startChoice: reg.startChoice,
      trialEndsAt: isTrial ? trialEndsAt : null,
      // Bayar-dulu (2026-12-03): sertakan rincian invoice pertama agar
      // email persetujuan memberi tahu PIC untuk membayar dulu.
      firstInvoice: firstInvoice ?? undefined,
    });
    email = toDecisionEmailResult(reg.picEmail, sent);
    if (!email.ok) {
      console.error('[approveRegistration] email persetujuan gagal:', email.reason, email.error ?? '');
    }
  } catch (e) {
    email = { ok: false, to: reg.picEmail, reason: 'send_failed', error: (e as Error)?.message ?? String(e) };
    console.error('[approveRegistration] email persetujuan gagal:', email.error);
  }

  return { tenantId, tenantCode, adminEmail, startChoice: reg.startChoice, packageSyncWarning, dnsWarning, passwordReady, documentLinkWarning, firstInvoice, firstInvoiceWarning, email };
}

async function decideRegistration(
  registrationId: string,
  decidedByUserId: string,
  reason: string,
  status: 'NEEDS_REVISION' | 'REJECTED',
  auditAction: 'REGISTRATION_REVISION_REQUESTED' | 'REGISTRATION_REJECTED',
): Promise<RegistrationDecisionEmailResult> {
  if (!reason || reason.trim().length < 10) {
    throw new RegistrationError(
      'Alasan wajib diisi minimal 10 karakter.',
    );
  }
  const reg = await masterPrisma.tenantRegistration.findUnique({
    where: { id: registrationId },
    select: { id: true, status: true, picName: true, picEmail: true, companyName: true, statusToken: true },
  });
  if (!reg) {
    throw new RegistrationError('Pendaftaran tidak ditemukan.', 404);
  }
  if (reg.status !== 'PENDING_VERIFICATION') {
    throw new RegistrationError('Pendaftaran ini sudah diputuskan.', 409);
  }
  const cleanReason = reason.trim();
  await masterPrisma.$transaction(async (tx) => {
    await tx.tenantRegistration.update({
      where: { id: reg.id },
      data: {
        status,
        decidedByUserId,
        decidedAt: new Date(),
        decisionReason: cleanReason,
      },
    });
    await tx.platformAuditLog.create({
      data: {
        actorUserId: decidedByUserId,
        action: auditAction,
        tenantId: null,
        metadata: JSON.stringify({
          registrationId: reg.id,
          reason: cleanReason,
        }),
      },
    });
  });

  // Email keputusan ke PIC — best-effort SETELAH transaksi commit
  // (email yang sudah terkirim tidak bisa dibatalkan, dan kegagalannya
  // tidak boleh menggagalkan keputusan).
  const links = registrationPublicLinks(reg.id, await rotateRegistrationStatusToken(reg.id));
  try {
    const sent =
      status === 'NEEDS_REVISION'
        ? await sendRegistrationRevisionEmail({
            to: reg.picEmail,
            picName: reg.picName,
            companyName: reg.companyName,
            reason: cleanReason,
            resubmitUrl: links.resubmitUrl,
            statusUrl: links.statusUrl,
          })
        : await sendRegistrationRejectedEmail({
            to: reg.picEmail,
            picName: reg.picName,
            companyName: reg.companyName,
            reason: cleanReason,
            statusUrl: links.statusUrl,
            registerUrl: links.registerUrl,
          });
    const result = toDecisionEmailResult(reg.picEmail, sent);
    if (!result.ok) {
      console.error('[decideRegistration] email keputusan gagal:', result.reason, result.error ?? '');
    }
    return result;
  } catch (e) {
    const result: RegistrationDecisionEmailResult = {
      ok: false,
      to: reg.picEmail,
      reason: 'send_failed',
      error: (e as Error)?.message ?? String(e),
    };
    console.error('[decideRegistration] email keputusan gagal:', result.error);
    return result;
  }
}

/** Minta Perbaikan: status → NEEDS_REVISION + alasan (≥10 karakter). */
export async function requestRegistrationRevision(
  registrationId: string,
  decidedByUserId: string,
  reason: string,
): Promise<RegistrationDecisionEmailResult> {
  return decideRegistration(
    registrationId,
    decidedByUserId,
    reason,
    'NEEDS_REVISION',
    'REGISTRATION_REVISION_REQUESTED',
  );
}

/** Tolak pendaftaran: status → REJECTED + alasan (≥10 karakter). Terminal. */
export async function rejectRegistration(
  registrationId: string,
  decidedByUserId: string,
  reason: string,
): Promise<RegistrationDecisionEmailResult> {
  return decideRegistration(
    registrationId,
    decidedByUserId,
    reason,
    'REJECTED',
    'REGISTRATION_REJECTED',
  );
}

export interface RegistrationEditData {
  id: string;
  companyName: string;
  /** Jenis Usaha ('UMKM' | 'BADAN_USAHA'); null = pendaftaran lama. */
  businessType: string | null;
  legalEntityType: string;
  businessField: string;
  companyAddress: string;
  city: string;
  companyPhone: string;
  picName: string;
  picPosition: string;
  picEmail: string;
  picPhone: string;
  nib: string | null;
  // Fase 7 tambahan 2: brand + website + medsos (JSON string).
  brandName: string | null;
  website: string | null;
  socialLinksJson: string | null;
  userTierId: string | null;
  storageTierId: string | null;
  moduleKeys: string[];
  billingCycle: string;
  startChoice: string;
  npwpStatus: string;
  npwpStatement: string | null;
  identityDocType: string | null;
  cooperativeDocType: string | null;
  selfAssessment: SelfAssessmentInput | null;
  documents: {
    id: string;
    docType: string;
    docSubtype: string | null;
    fileName: string;
    fileSize: number;
  }[];
  decisionReason: string | null;
}

/**
 * Data lengkap untuk prefill form kirim ulang. Hanya bila status
 * NEEDS_REVISION + token cocok; selain itu null (jangan bocorkan alasan).
 */
export async function getRegistrationEditData(
  id: string,
  token: string | null | undefined,
): Promise<RegistrationEditData | null> {
  if (!id || !token) return null;
  const reg = await masterPrisma.tenantRegistration.findUnique({
    where: { id },
    include: { documents: { orderBy: { createdAt: 'asc' } } },
  });
  if (
    !reg ||
    reg.status !== 'NEEDS_REVISION' ||
    !verifyRegistrationToken(reg.statusToken, token)
  ) {
    return null;
  }
  let sa: SelfAssessmentInput | null = null;
  try {
    sa = JSON.parse(reg.selfAssessmentJson) as SelfAssessmentInput;
  } catch {
    sa = null;
  }
  const identity = reg.documents.find(
    (d) => d.docType === 'COMPANY_IDENTITY',
  );
  const coop = reg.documents.find((d) => d.docType === 'COOPERATIVE');
  return {
    id: reg.id,
    companyName: reg.companyName,
    businessType: reg.businessType,
    legalEntityType: reg.legalEntityType,
    businessField: reg.businessField,
    companyAddress: reg.companyAddress,
    city: reg.city,
    companyPhone: reg.companyPhone,
    picName: reg.picName,
    picPosition: reg.picPosition,
    picEmail: reg.picEmail,
    picPhone: reg.picPhone,
    nib: reg.nib,
    // Fase 7 tambahan 2: brand + website + medsos (prefill resubmit).
    brandName: reg.brandName,
    website: reg.website,
    socialLinksJson: reg.socialLinksJson,
    userTierId: reg.userTierId,
    storageTierId: reg.storageTierId,
    moduleKeys: reg.moduleKeys,
    billingCycle: reg.billingCycle,
    startChoice: reg.startChoice,
    npwpStatus: reg.npwpStatus,
    npwpStatement: reg.npwpStatement,
    identityDocType: identity?.docSubtype ?? null,
    cooperativeDocType: coop?.docSubtype ?? null,
    selfAssessment: sa,
    documents: reg.documents.map((d) => ({
      id: d.id,
      docType: d.docType,
      docSubtype: d.docSubtype,
      fileName: d.fileName,
      fileSize: d.fileSize,
    })),
    decisionReason: reg.decisionReason,
  };
}

/**
 * Kirim ulang oleh pemohon (tanpa login, pakai statusToken yang sama).
 * Token harus cocok + status NEEDS_REVISION. Validasi ulang memakai
 * validator YANG SAMA dengan create Fase 2 (tanpa Turnstile, tanpa cek
 * Trial 1x per NIB — ini pendaftaran yang sama, bukan pendaftaran baru).
 * Dokumen lama dihapus (row + file), dokumen baru disimpan, status kembali
 * PENDING_VERIFICATION, keputusan sebelumnya dibersihkan.
 */
export async function resubmitRegistration(
  registrationId: string,
  token: string | null | undefined,
  input: CreateRegistrationInput,
  files: RegistrationFiles,
): Promise<{ id: string; status: string }> {
  const reg = await masterPrisma.tenantRegistration.findUnique({
    where: { id: registrationId },
  });
  if (!reg || !verifyRegistrationToken(reg.statusToken, token)) {
    throw new RegistrationError('Pendaftaran tidak ditemukan.', 404);
  }
  if (reg.status !== 'NEEDS_REVISION') {
    throw new RegistrationError(
      'Pendaftaran ini tidak sedang menunggu perbaikan.',
      409,
    );
  }

  // Validasi SEMUA dulu (sebelum ada tulis apa pun).
  const fields = await validateRegistrationFields(input);
  const { moduleKeys } = await validateRegistrationPackage(input);
  const docs = await validateRegistrationDocs(fields, files);
  const packageSnapshotJson = await buildPackageSnapshot(fields, moduleKeys);

  // Update field + status; dokumen lama diganti dokumen baru.
  await masterPrisma.tenantRegistration.update({
    where: { id: reg.id },
    data: {
      companyName: fields.companyName,
      businessType: fields.businessType,
      legalEntityType: fields.legalEntityType,
      businessField: fields.businessField,
      companyAddress: fields.companyAddress,
      city: fields.city,
      companyPhone: fields.companyPhone,
      picName: fields.picName,
      picPosition: fields.picPosition,
      picEmail: fields.picEmail,
      picPhone: fields.picPhone,
      nib: fields.nib,
      // Fase 7 tambahan 2: brand + website + medsos ikut diperbarui.
      brandName: fields.brandName,
      website: fields.website,
      socialLinksJson: fields.socialLinksJson,
      userTierId: fields.userTierId,
      storageTierId: fields.storageTierId,
      moduleKeys,
      billingCycle: fields.billingCycle,
      startChoice: fields.startChoice,
      packageSnapshotJson,
      selfAssessmentJson: fields.selfAssessmentJson,
      npwpStatus: fields.npwpStatus,
      npwpStatement: fields.npwpStatement,
      status: 'PENDING_VERIFICATION',
      decidedByUserId: null,
      decidedAt: null,
      decisionReason: null,
      // Fase 6: persetujuan terpisah diperbarui; hash kata sandi hanya
      // diganti bila pendaftar mengisi kata sandi baru (undefined = tetap).
      consentJson: fields.consentJson,
      adminPasswordHash: fields.adminPasswordHash,
    },
  });
  const oldDocs = await masterPrisma.tenantRegistrationDocument.findMany({
    where: { registrationId: reg.id },
    select: { id: true, storedPath: true },
  });
  await saveValidatedDocs(reg.id, docs);
  await masterPrisma.tenantRegistrationDocument.deleteMany({
    where: { registrationId: reg.id, id: { in: oldDocs.map((d) => d.id) } },
  });
  for (const d of oldDocs) {
    if (d.storedPath) {
      await rm(join(process.cwd(), d.storedPath), { force: true }).catch(
        () => undefined,
      );
    }
  }
  // Login-lihat-status: bila pendaftar mengisi kata sandi BARU saat kirim
  // ulang DAN akunnya sudah ada (platformUserId tertaut saat submit),
  // samakan kata sandi akun itu — kalau tidak, akun tetap memakai kata
  // sandi lama padahal pendaftaran menyimpan hash baru. Best-effort.
  if (fields.adminPasswordHash && reg.platformUserId) {
    await masterPrisma.platformUser
      .update({
        where: { id: reg.platformUserId },
        data: { passwordHash: fields.adminPasswordHash },
      })
      .catch((e) => {
        console.error(
          '[resubmitRegistration] sinkronisasi kata sandi akun pendaftar gagal (best-effort):',
          e,
        );
      });
  }
  await masterPrisma.platformAuditLog.create({
    data: {
      actorUserId: null,
      action: 'REGISTRATION_RESUBMITTED',
      tenantId: null,
      metadata: JSON.stringify({
        registrationId: reg.id,
        companyName: fields.companyName,
      }),
    },
  });
  return { id: reg.id, status: 'PENDING_VERIFICATION' };
}

/** Catat setiap akses unduh KTP (hanya Master Administrator yang boleh). */
export async function logRegistrationKtpAccess(
  registrationId: string,
  docId: string,
  viewerUserId: string,
): Promise<void> {
  await masterPrisma.platformAuditLog.create({
    data: {
      actorUserId: viewerUserId,
      action: 'REGISTRATION_KTP_VIEWED',
      tenantId: null,
      metadata: JSON.stringify({ registrationId, docId }),
    },
  });
}
