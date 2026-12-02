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

export const COMPANY_VERIFICATION_STATUSES = [
  'BELUM_DIAJUKAN',
  'MENUNGGU_VERIFIKASI',
  'TERVERIFIKASI',
  'PERLU_PERBAIKAN',
  'DITOLAK',
] as const;

export type CompanyVerificationStatus =
  (typeof COMPANY_VERIFICATION_STATUSES)[number];

export const COMPANY_VERIFICATION_LABEL: Record<string, string> = {
  BELUM_DIAJUKAN: 'Belum diajukan',
  MENUNGGU_VERIFIKASI: 'Menunggu verifikasi Master',
  TERVERIFIKASI: 'Terverifikasi',
  PERLU_PERBAIKAN: 'Perlu perbaikan',
  DITOLAK: 'Ditolak',
};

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

export interface SubmitResult {
  verificationStatus: CompanyVerificationStatus;
  resubmitted: boolean;
}

/**
 * Ajukan / ajukan ulang verifikasi perusahaan.
 * Syarat: profil LENGKAP menurut computeCompleteness() (field wajib +
 * dokumen wajib terunggah) — Master tidak bisa menilai profil yang belum
 * lengkap. Dokumen yang sebelumnya PERLU_PERBAIKAN/DITOLAK kembali ke
 * DIAJUKAN (siap dinilai ulang).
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
  const completeness = computeCompleteness(org, null, docs);
  if (completeness.status !== 'LENGKAP') {
    throw new CompanyVerificationError(
      `Profil belum lengkap (${completeness.percent}%) — lengkapi dulu: ${completeness.missing.join(', ')}.`,
      422,
    );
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

export interface ReviewResult {
  verificationStatus: CompanyVerificationStatus;
  reviewedDocumentIds: string[];
  remainingPending: number;
}

/**
 * Keputusan Master atas verifikasi perusahaan.
 * - approve: dokumen target (atau semua DIAJUKAN bila tanpa daftar)
 *   -> TERVERIFIKASI + verifiedBy/At/Note ditulis. Status perusahaan
 *   -> TERVERIFIKASI hanya bila TIDAK ADA lagi dokumen DIAJUKAN
 *   (persetujuan sebagian membiarkan status MENUNGGU_VERIFIKASI).
 * - request-revision / reject: dokumen target -> PERLU_PERBAIKAN / DITOLAK
 *   + catatan wajib (>= 10 karakter, pola Jalur B); status perusahaan ikut.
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
  if ((org.verificationStatus ?? 'BELUM_DIAJUKAN') !== 'MENUNGGU_VERIFIKASI') {
    throw new CompanyVerificationError(
      'Perusahaan ini tidak sedang menunggu verifikasi (status saat ini: ' +
        COMPANY_VERIFICATION_LABEL[org.verificationStatus ?? 'BELUM_DIAJUKAN'] +
        ').',
      409,
    );
  }
  const cleanNote = (note ?? '').trim();
  if (action !== 'approve' && cleanNote.length < 10) {
    throw new CompanyVerificationError('Alasan wajib diisi minimal 10 karakter.', 400);
  }
  const pending = await client.companyDocument.findMany({
    where: { organizationId, status: 'DIAJUKAN' },
    select: { id: true, docType: true },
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

  return {
    verificationStatus: result.verificationStatus,
    reviewedDocumentIds: targetIds,
    remainingPending: result.remainingPending,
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
