// Workflow verifikasi perusahaan aktif — WOORK Company Management 2.1,
// Fase 5 (Q10: tiru antrean Jalur B, lib/tenant/registration-review.ts).
//
// Status perusahaan (Organization.verificationStatus, TERPISAH dari
// profileStatus kelengkapan):
//   BELUM_DIAJUKAN -> MENUNGGU_VERIFIKASI -> TERVERIFIKASI
//                                     \-> PERLU_PERBAIKAN -> (resubmit)
//                                     \-> DITOLAK -> (resubmit)
// Status dokumen (CompanyDocument.status) mengikuti keputusan Master;
// kolom verifiedById/verifiedAt/verifyNote — yang selama ini TIDAK PERNAH
// ditulis route mana pun (audit §2.9) — kini BENAR-BENAR ditulis di sini.
// Seluruh riwayat keputusan tersimpan di CompanyDocumentReview.
//
// Notifikasi in-app ke pemilik perusahaan (model Notification tenant)
// dikirim best-effort oleh fungsi review (bukan oleh route) supaya alur
// yang sama berlaku bagi pemanggil mana pun.

import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { computeCompleteness } from './completeness';
import { getActiveVerificationPolicy } from '@/lib/super/master-data-admin';
import { masterPrisma } from '@/lib/tenant/master';
import { OFFICE_DOMAIN } from '@/lib/office-domain';
import { sendCompanyVerificationEmail } from '@/lib/mailer';
import {
  COMPANY_VERIFICATION_LABEL,
  DEFAULT_VERIFICATION_RULES,
  type CompanyVerificationStatus,
  type VerificationRules,
} from './company-verification-constants';

// Re-export konstanta murni supaya importir server yang sudah memakai
// file ini tidak perlu berubah (lihat company-verification-constants.ts).
export {
  COMPANY_VERIFICATION_LABEL,
  COMPANY_VERIFICATION_STATUSES,
  DEFAULT_VERIFICATION_RULES,
  type CompanyVerificationStatus,
  type VerificationRules,
} from './company-verification-constants';

/**
 * Aturan verifikasi aktif (Fase 9 wiring): dibaca dari kebijakan DEFAULT
 * di master DB. Bila master DB tidak terbaca / belum ada kebijakan, pakai
 * aturan Fase 5 (fail-safe: verifikasi tidak boleh mati gara-gara master
 * data; perilaku saat itu = aturan yang berlaku saat ini).
 */
export async function getVerificationRules(): Promise<VerificationRules> {
  try {
    const p = await getActiveVerificationPolicy();
    if (!p) return DEFAULT_VERIFICATION_RULES;
    return {
      requireCompleteProfile: p.requireCompleteProfile,
      minRequiredDocumentsPct: Math.min(100, Math.max(0, p.minRequiredDocumentsPct)),
      allowPartialApproval: p.allowPartialApproval,
      revisionNoteMinLength: Math.max(1, p.revisionNoteMinLength),
    };
  } catch (e) {
    console.warn(
      '[company-verification] kebijakan verifikasi tidak terbaca, pakai aturan default Fase 5:',
      e,
    );
    return DEFAULT_VERIFICATION_RULES;
  }
}

export class CompanyVerificationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Pemilik perusahaan (OWNER) — penerima notifikasi in-app. */
async function getOwnerUserId(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<string | null> {
  const owner = await client.membership.findFirst({
    where: { organizationId, status: 'ACTIVE', role: { name: 'OWNER' } },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true },
  });
  if (owner) return owner.userId;
  const any = await client.membership.findFirst({
    where: { organizationId, status: 'ACTIVE' },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true },
  });
  return any?.userId ?? null;
}

/** Notifikasi in-app ke pemilik (best-effort — gagal kirim tidak menggagalkan review). */
export async function notifyCompanyOwner(
  client: TenantPrismaClient,
  organizationId: string,
  title: string,
  body: string,
): Promise<void> {
  try {
    const userId = await getOwnerUserId(client, organizationId);
    if (!userId) return;
    await client.notification.create({
      data: { organizationId, userId, type: 'PERUSAHAAN_VERIFIKASI', title, body },
    });
  } catch (e) {
    console.warn('[company-verification] notifikasi gagal:', e);
  }
}

/** Kontak email pemilik perusahaan (OWNER) — untuk email keputusan / kirim ulang. */
export async function getCompanyOwnerContact(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<{ email: string; name: string | null } | null> {
  const ownerId = await getOwnerUserId(client, organizationId);
  if (!ownerId) return null;
  const owner = await client.user.findUnique({
    where: { id: ownerId },
    select: { email: true, name: true },
  });
  if (!owner?.email) return null;
  return { email: owner.email, name: owner.name ?? null };
}

export interface SubmitResult {
  verificationStatus: CompanyVerificationStatus;
  resubmitted: boolean;
}

/**
 * Ajukan / ajukan ulang verifikasi perusahaan.
 * Syarat (dari kebijakan verifikasi aktif, Fase 9 — nilai DEFAULT =
 * aturan Fase 5): profil LENGKAP menurut computeCompleteness() bila
 * requireCompleteProfile=true; bila false, pengajuan lolos bila seluruh
 * field profil wajib terisi DAN persentase dokumen wajib terunggah >=
 * ambang minRequiredDocumentsPct. Dokumen yang sebelumnya
 * PERLU_PERBAIKAN/DITOLAK kembali ke DIAJUKAN (siap dinilai ulang).
 */
export async function submitCompanyVerification(
  client: TenantPrismaClient,
  organizationId: string,
  userId: string,
): Promise<SubmitResult> {
  const org = await client.organization.findUnique({
    where: { id: organizationId },
  });
  if (!org) throw new CompanyVerificationError('Perusahaan tidak ditemukan.', 404);
  const current = (org.verificationStatus ?? 'BELUM_DIAJUKAN') as CompanyVerificationStatus;
  if (current === 'MENUNGGU_VERIFIKASI') {
    throw new CompanyVerificationError('Verifikasi sudah diajukan dan sedang menunggu keputusan Master.', 409);
  }
  if (current === 'TERVERIFIKASI') {
    throw new CompanyVerificationError('Perusahaan sudah terverifikasi.', 409);
  }
  const docs = await client.companyDocument.findMany({
    where: { organizationId },
    select: { id: true, docType: true, status: true },
  });
  const rules = await getVerificationRules();
  const completeness = computeCompleteness(org, null, docs);
  if (rules.requireCompleteProfile) {
    if (completeness.status !== 'LENGKAP') {
      throw new CompanyVerificationError(
        `Profil belum lengkap (${completeness.percent}%) — lengkapi dulu: ${completeness.missing.join(', ')}.`,
        422,
      );
    }
  } else {
    const docsPct =
      completeness.requiredDocs === 0
        ? 100
        : Math.round((completeness.uploadedDocs / completeness.requiredDocs) * 100);
    if (
      completeness.filledFieldCount < completeness.requiredFieldCount ||
      docsPct < rules.minRequiredDocumentsPct
    ) {
      throw new CompanyVerificationError(
        `Profil belum memenuhi ambang kebijakan verifikasi (dokumen wajib ${docsPct}% < ${rules.minRequiredDocumentsPct}%) — lengkapi dulu: ${completeness.missing.join(', ')}.`,
        422,
      );
    }
  }
  const resubmitted = current === 'PERLU_PERBAIKAN' || current === 'DITOLAK';
  const needsReview = docs.filter(
    (d) => d.status === 'PERLU_PERBAIKAN' || d.status === 'DITOLAK',
  );
  await client.$transaction(async (tx) => {
    if (needsReview.length > 0) {
      await tx.companyDocument.updateMany({
        where: { id: { in: needsReview.map((d) => d.id) } },
        data: {
          status: 'DIAJUKAN',
          verifiedById: null,
          verifiedAt: null,
          verifyNote: null,
        },
      });
    }
    await tx.organization.update({
      where: { id: organizationId },
      data: { verificationStatus: 'MENUNGGU_VERIFIKASI' },
    });
    await tx.companyDocumentReview.create({
      data: {
        organizationId,
        documentId: null,
        action: resubmitted ? 'RESUBMIT' : 'SUBMIT',
        reviewerId: userId,
        note: null,
      },
    });
  });
  return { verificationStatus: 'MENUNGGU_VERIFIKASI', resubmitted };
}

export type ReviewAction = 'approve' | 'reject' | 'request-revision';

export type CompanyVerificationEmailStatus = 'sent' | 'not_configured' | 'failed' | 'skipped';

export interface ReviewResult {
  verificationStatus: CompanyVerificationStatus;
  reviewedDocumentIds: string[];
  remainingPending: number;
  /** Status pengiriman email keputusan ke pemilik perusahaan. */
  emailStatus: CompanyVerificationEmailStatus;
}

/**
 * Keputusan Master atas verifikasi perusahaan.
 * - approve: dokumen target (atau semua DIAJUKAN bila tanpa daftar)
 *   -> TERVERIFIKASI + verifiedBy/At/Note ditulis. Status perusahaan
 *   -> TERVERIFIKASI hanya bila TIDAK ADA lagi dokumen DIAJUKAN
 *   (persetujuan sebagian membiarkan status MENUNGGU_VERIFIKASI — bila
 *   kebijakan aktif melarangnya, approve sebagian ditolak 409).
 * - request-revision / reject: dokumen target -> PERLU_PERBAIKAN / DITOLAK
 *   + catatan wajib (panjang minimum dari kebijakan aktif, DEFAULT 10,
 *   pola Jalur B); status perusahaan ikut.
 */
export async function reviewCompanyVerification(
  client: TenantPrismaClient,
  organizationId: string,
  reviewerId: string,
  action: ReviewAction,
  note: string | null,
  documentIds?: string[],
): Promise<ReviewResult> {
  const org = await client.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, verificationStatus: true },
  });
  if (!org) throw new CompanyVerificationError('Perusahaan tidak ditemukan.', 404);
  // Master boleh menilai bila perusahaan MENUNGGU_VERIFIKASI, ATAU masih
  // BELUM_DIAJUKAN tapi sudah ada dokumen DIAJUKAN (perusahaan mengunggah
  // dokumen tanpa klik ajukan formal). Syarat ≥1 dokumen DIAJUKAN
  // ditegakkan oleh pemeriksaan `targets` di bawah (409 bila kosong).
  // Status lain (TERVERIFIKASI / PERLU_PERBAIKAN / DITOLAK) tetap ditolak.
  const currentStatus = (org.verificationStatus ??
    'BELUM_DIAJUKAN') as CompanyVerificationStatus;
  if (
    currentStatus !== 'MENUNGGU_VERIFIKASI' &&
    currentStatus !== 'BELUM_DIAJUKAN'
  ) {
    throw new CompanyVerificationError(
      'Perusahaan ini tidak sedang menunggu verifikasi (status saat ini: ' +
        COMPANY_VERIFICATION_LABEL[currentStatus] +
        ').',
      409,
    );
  }
  const cleanNote = (note ?? '').trim();
  // Panjang alasan minimum dari kebijakan verifikasi aktif (Fase 9 wiring;
  // DEFAULT = 10, sama dengan aturan Fase 5).
  const rules = await getVerificationRules();
  if (action !== 'approve' && cleanNote.length < rules.revisionNoteMinLength) {
    throw new CompanyVerificationError(
      `Alasan wajib diisi minimal ${rules.revisionNoteMinLength} karakter.`,
      400,
    );
  }
  const pending = await client.companyDocument.findMany({
    where: { organizationId, status: 'DIAJUKAN' },
    select: { id: true, docType: true, label: true },
  });
  let targets = pending;
  if (documentIds && documentIds.length > 0) {
    const wanted = new Set(documentIds);
    targets = pending.filter((d) => wanted.has(d.id));
    if (targets.length === 0) {
      throw new CompanyVerificationError(
        'Tidak ada dokumen DIAJUKAN yang cocok dengan daftar yang dipilih.',
        409,
      );
    }
    // Kebijakan aktif melarang persetujuan sebagian (Fase 9 wiring).
    if (action === 'approve' && !rules.allowPartialApproval && targets.length < pending.length) {
      throw new CompanyVerificationError(
        'Kebijakan verifikasi tidak mengizinkan persetujuan sebagian — setujui semua dokumen yang menunggu.',
        409,
      );
    }
  }
  if (targets.length === 0) {
    throw new CompanyVerificationError('Tidak ada dokumen yang menunggu penilaian.', 409);
  }

  const now = new Date();
  const docStatus =
    action === 'approve' ? 'TERVERIFIKASI' : action === 'reject' ? 'DITOLAK' : 'PERLU_PERBAIKAN';
  const reviewAction =
    action === 'approve' ? 'APPROVE' : action === 'reject' ? 'REJECT' : 'REQUEST_REVISION';
  const targetIds = targets.map((d) => d.id);

  const result = await client.$transaction(async (tx) => {
    await tx.companyDocument.updateMany({
      where: { id: { in: targetIds } },
      data: {
        status: docStatus,
        verifiedById: reviewerId,
        verifiedAt: now,
        verifyNote: cleanNote || null,
      },
    });
    await tx.companyDocumentReview.createMany({
      data: targetIds.map((id) => ({
        organizationId,
        documentId: id,
        action: reviewAction,
        reviewerId,
        note: cleanNote || null,
      })),
    });
    const remaining = await tx.companyDocument.count({
      where: { organizationId, status: 'DIAJUKAN' },
    });
    let verificationStatus: CompanyVerificationStatus;
    if (action === 'approve') {
      verificationStatus = remaining === 0 ? 'TERVERIFIKASI' : 'MENUNGGU_VERIFIKASI';
    } else if (action === 'reject') {
      verificationStatus = 'DITOLAK';
    } else {
      verificationStatus = 'PERLU_PERBAIKAN';
    }
    await tx.organization.update({
      where: { id: organizationId },
      data: { verificationStatus },
    });
    return { verificationStatus, remainingPending: remaining };
  });

  // Notifikasi ke pemilik (best-effort, di luar transaksi).
  const title =
    action === 'approve'
      ? `Verifikasi perusahaan ${result.verificationStatus === 'TERVERIFIKASI' ? 'disetujui' : 'sebagian disetujui'}`
      : action === 'reject'
        ? 'Verifikasi perusahaan ditolak'
        : 'Verifikasi perusahaan perlu perbaikan';
  const body =
    action === 'approve'
      ? result.verificationStatus === 'TERVERIFIKASI'
        ? `Seluruh dokumen ${org.name} telah terverifikasi oleh Master.`
        : `${targets.length} dokumen disetujui; ${result.remainingPending} dokumen masih menunggu penilaian.`
      : `${org.name}: ${cleanNote}`;
  await notifyCompanyOwner(client, organizationId, title, body);

  // Email keputusan ke pemilik perusahaan — best-effort SETELAH commit
  // (pola yang sama seperti keputusan registrasi Jalur B: kegagalan email
  // TIDAK PERNAH me-rollback keputusan; status dicatat di emailStatus).
  let emailStatus: CompanyVerificationEmailStatus = 'skipped';
  try {
    const ownerId = await getOwnerUserId(client, organizationId);
    const owner = ownerId
      ? await client.user.findUnique({
          where: { id: ownerId },
          select: { email: true, name: true },
        })
      : null;
    if (owner?.email) {
      const tenant = await masterPrisma.tenant.findUnique({
        where: { id: organizationId },
        select: { companySlug: true },
      });
      const verificationUrl = tenant?.companySlug
        ? `https://${tenant.companySlug}.${OFFICE_DOMAIN}/perusahaan`
        : `https://${OFFICE_DOMAIN}/perusahaan`;
      const sent = await sendCompanyVerificationEmail({
        to: owner.email,
        ownerName: owner.name ?? undefined,
        companyName: org.name,
        action,
        verificationStatus: result.verificationStatus,
        reviewedLabels: targets.map((d) => d.label ?? d.docType),
        remainingPending: result.remainingPending,
        note: cleanNote || null,
        decidedAt: now,
        verificationUrl,
      });
      emailStatus = sent.ok ? 'sent' : sent.reason === 'not_configured' ? 'not_configured' : 'failed';
      if (!sent.ok) {
        console.error(
          '[company-verification] email keputusan gagal:',
          sent.reason,
          (sent as { error?: string }).error ?? '',
        );
      }
    } else {
      console.warn(
        '[company-verification] email keputusan dilewati: pemilik tidak ditemukan / tidak punya email.',
      );
    }
  } catch (e) {
    emailStatus = 'failed';
    console.error('[company-verification] email keputusan gagal:', e);
  }

  return {
    verificationStatus: result.verificationStatus,
    reviewedDocumentIds: targetIds,
    remainingPending: result.remainingPending,
    emailStatus,
  };
}

export interface ResendVerificationEmailResult {
  emailStatus: CompanyVerificationEmailStatus;
  action: ReviewAction;
  documentCount: number;
  sentTo: string | null;
  decidedAt: string;
}

const DECISION_REVIEW_ACTIONS = ['APPROVE', 'REJECT', 'REQUEST_REVISION'];

/**
 * Kirim ulang email keputusan verifikasi TERAKHIR ke pemilik perusahaan.
 * MURNI pengiriman email: TIDAK membuat baris CompanyDocumentReview baru,
 * TIDAK mengubah status dokumen / organisasi, TIDAK membuat notifikasi
 * in-app. Dipakai bila keputusan dibuat sebelum fitur email ada (mis.
 * keputusan 2026-12-04 15:42 yang tidak terkirim) atau bila email pertama
 * gagal terkirim.
 *
 * Keputusan terakhir = kelompok baris review keputusan dengan createdAt
 * terbaru. Satu keputusan ditulis createMany dalam satu transaksi sehingga
 * seluruh barisnya berbagi createdAt yang sama (now() transaksi); sebagai
 * pengaman, kelompok diambil dalam jendela 10 detik sebelum maksimum.
 * Isi email direkonstruksi dari keputusan itu + kondisi SAAT INI: catatan
 * Master dari baris review, label dokumen dari CompanyDocument, sisa
 * dokumen DIAJUKAN saat ini, dan status organisasi saat ini (untuk
 * approve, status saat ini == status hasil keputusan selama tenant belum
 * mengajukan ulang — bila sudah mengajukan ulang, email memakai angka
 * saat ini, itu rekonstruksi yang jujur).
 */
export async function resendCompanyVerificationEmail(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<ResendVerificationEmailResult> {
  const org = await client.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, verificationStatus: true },
  });
  if (!org) throw new CompanyVerificationError('Perusahaan tidak ditemukan.', 404);

  const latest = await client.companyDocumentReview.findFirst({
    where: {
      organizationId,
      action: { in: DECISION_REVIEW_ACTIONS },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, action: true },
  });
  if (!latest) {
    throw new CompanyVerificationError(
      'Belum ada keputusan verifikasi untuk dikirim ulang.',
      409,
    );
  }
  const windowStart = new Date(latest.createdAt.getTime() - 10_000);
  const group = await client.companyDocumentReview.findMany({
    where: {
      organizationId,
      action: latest.action,
      createdAt: { gte: windowStart, lte: latest.createdAt },
    },
    orderBy: { createdAt: 'desc' },
  });
  const action: ReviewAction =
    latest.action === 'APPROVE'
      ? 'approve'
      : latest.action === 'REJECT'
        ? 'reject'
        : 'request-revision';
  const note = group[0]?.note ?? null;
  const docIds = [
    ...new Set(group.map((r) => r.documentId).filter((x): x is string => !!x)),
  ];
  const docs =
    docIds.length > 0
      ? await client.companyDocument.findMany({
          where: { id: { in: docIds } },
          select: { id: true, docType: true, label: true },
        })
      : [];
  const reviewedLabels = docs.map((d) => d.label ?? d.docType);
  const remainingPending = await client.companyDocument.count({
    where: { organizationId, status: 'DIAJUKAN' },
  });

  let emailStatus: CompanyVerificationEmailStatus = 'skipped';
  let sentTo: string | null = null;
  try {
    const owner = await getCompanyOwnerContact(client, organizationId);
    if (owner) {
      sentTo = owner.email;
      const tenant = await masterPrisma.tenant.findUnique({
        where: { id: organizationId },
        select: { companySlug: true },
      });
      const verificationUrl = tenant?.companySlug
        ? `https://${tenant.companySlug}.${OFFICE_DOMAIN}/perusahaan`
        : `https://${OFFICE_DOMAIN}/perusahaan`;
      const sent = await sendCompanyVerificationEmail({
        to: owner.email,
        ownerName: owner.name ?? undefined,
        companyName: org.name,
        action,
        verificationStatus: org.verificationStatus ?? 'BELUM_DIAJUKAN',
        reviewedLabels,
        remainingPending,
        note,
        decidedAt: latest.createdAt,
        verificationUrl,
      });
      emailStatus = sent.ok
        ? 'sent'
        : sent.reason === 'not_configured'
          ? 'not_configured'
          : 'failed';
      if (!sent.ok) {
        console.error(
          '[company-verification] kirim ulang email keputusan gagal:',
          sent.reason,
          (sent as { error?: string }).error ?? '',
        );
      }
    } else {
      console.warn(
        '[company-verification] kirim ulang email dilewati: pemilik tidak ditemukan / tidak punya email.',
      );
    }
  } catch (e) {
    emailStatus = 'failed';
    console.error('[company-verification] kirim ulang email keputusan gagal:', e);
  }

  return {
    emailStatus,
    action,
    documentCount: group.length,
    sentTo,
    decidedAt: latest.createdAt.toISOString(),
  };
}

export interface CompanyVerificationView {
  status: CompanyVerificationStatus;
  reviews: {
    id: string;
    documentId: string | null;
    docType: string | null;
    action: string;
    reviewerId: string | null;
    note: string | null;
    createdAt: string;
  }[];
}

/** Status verifikasi + riwayat review perusahaan (untuk tenant + Master). */
export async function getCompanyVerification(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<CompanyVerificationView | null> {
  const org = await client.organization.findUnique({
    where: { id: organizationId },
    select: { verificationStatus: true },
  });
  if (!org) return null;
  const rows = await client.companyDocumentReview.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const docIds = [...new Set(rows.map((r) => r.documentId).filter((x): x is string => !!x))];
  const docs =
    docIds.length > 0
      ? await client.companyDocument.findMany({
          where: { id: { in: docIds } },
          select: { id: true, docType: true },
        })
      : [];
  const docTypeById = new Map(docs.map((d) => [d.id, d.docType]));
  return {
    status: (org.verificationStatus ?? 'BELUM_DIAJUKAN') as CompanyVerificationStatus,
    reviews: rows.map((r) => ({
      id: r.id,
      documentId: r.documentId,
      docType: r.documentId ? (docTypeById.get(r.documentId) ?? null) : null,
      action: r.action,
      reviewerId: r.reviewerId,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
