// Kuota storage agregat per tenant — WOORK Company Management 2.1, Fase 5
// (Q11: tegakkan kuota dari tier storage paket).
//
// Sumber kuota: Subscription.storageTierId -> PackageStorageTier.capacityGb
// (master DB); fallback: packageSnapshotJson.storageTier.capacityGb.
// capacityGb null = tier tanpa batas (unlimited) — lihat
// lib/pricing-catalog.ts (tier tanpa batas kapasitas).
//
// Pemakaian (byte AKHIR, bukan byte awal):
//   CompanyDocument.compressedSize + ArchiveDocument.fileSize (ACTIVE)
//   + WebsiteMedia.fileSize.
// Pola penegakan meniru lib/website/media.ts (cap agregat 500 MB website
// media — cap itu TIDAK diubah di sini, MASIH TERBUKA per keputusan user).
// Bila kuota tidak diketahui (tanpa tier / master DB tidak bisa dibaca),
// upload DIIZINKAN (fail-open + peringatan log) — memblokir semua upload
// karena data katalog hilang akan lebih merusak daripada kelebihan kuota.

import { masterPrisma } from '@/lib/tenant/master';
import { formatBytes } from './constants';

/** Klien minimal untuk agregasi pemakaian (tenant client ATAU proxy `prisma`).
 *  WebsiteMedia TIDAK ADA di skema legacy — pemanggil yang memakai proxy
 *  `prisma` harus cast (`as unknown as StorageUsageClient`); saat runtime
 *  proxy mendelegasikan ke tenant client yang MEMILIKI model ini. */
export interface StorageUsageClient {
  companyDocument: {
    aggregate: (args: {
      where: { organizationId: string };
      _sum: { compressedSize: true };
    }) => Promise<{ _sum: { compressedSize: number | null } }>;
  };
  archiveDocument: {
    aggregate: (args: {
      where: { organizationId: string; status: string };
      _sum: { fileSize: true };
    }) => Promise<{ _sum: { fileSize: number | null } }>;
  };
  websiteMedia: {
    aggregate: (args: {
      where: { organizationId: string };
      _sum: { fileSize: true };
    }) => Promise<{ _sum: { fileSize: number | null } }>;
  };
}

export interface StorageQuotaResult {
  /** null = tanpa batas (tier unlimited / kuota tidak diketahui). */
  quotaBytes: number | null;
  /** Nama tier storage (untuk pesan ke pengguna), null bila tidak diketahui. */
  tierName: string | null;
  /** true bila kuota dibaca dari snapshot (tier katalog tidak ditemukan). */
  fromSnapshot: boolean;
}

function snapshotCapacityGb(raw: string): number | null {
  try {
    const snap = JSON.parse(raw) as {
      storageTier?: { capacityGb?: number | null } | null;
    };
    const v = snap?.storageTier?.capacityGb;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** Kuota storage tenant (byte) dari tier paketnya. */
export async function getTenantStorageQuota(
  tenantCode: string,
): Promise<StorageQuotaResult> {
  try {
    const sub = await masterPrisma.subscription.findFirst({
      where: { tenant: { tenantCode } },
      select: {
        storageTierId: true,
        packageSnapshotJson: true,
      },
    });
    if (!sub) return { quotaBytes: null, tierName: null, fromSnapshot: false };
    if (sub.storageTierId) {
      const tier = await masterPrisma.packageStorageTier.findUnique({
        where: { id: sub.storageTierId },
        select: { name: true, capacityGb: true },
      });
      if (tier) {
        return {
          quotaBytes:
            tier.capacityGb == null ? null : tier.capacityGb * 1024 * 1024 * 1024,
          tierName: tier.name,
          fromSnapshot: false,
        };
      }
    }
    const capGb = snapshotCapacityGb(sub.packageSnapshotJson);
    return {
      quotaBytes: capGb == null ? null : capGb * 1024 * 1024 * 1024,
      tierName: null,
      fromSnapshot: true,
    };
  } catch (e) {
    console.warn('[storage-quota] gagal membaca kuota tenant', tenantCode, e);
    return { quotaBytes: null, tierName: null, fromSnapshot: false };
  }
}

/** Total byte akhir yang dipakai satu organisasi (dokumen + arsip + media web). */
export async function getCompanyStorageUsage(
  client: StorageUsageClient,
  organizationId: string,
): Promise<{ usedBytes: number; documentsBytes: number; archiveBytes: number; mediaBytes: number }> {
  const [docs, arch, media] = await Promise.all([
    client.companyDocument.aggregate({
      where: { organizationId },
      _sum: { compressedSize: true },
    }),
    client.archiveDocument.aggregate({
      where: { organizationId, status: 'ACTIVE' },
      _sum: { fileSize: true },
    }),
    client.websiteMedia.aggregate({
      where: { organizationId },
      _sum: { fileSize: true },
    }),
  ]);
  const documentsBytes = docs._sum.compressedSize ?? 0;
  const archiveBytes = arch._sum.fileSize ?? 0;
  const mediaBytes = media._sum.fileSize ?? 0;
  return {
    usedBytes: documentsBytes + archiveBytes + mediaBytes,
    documentsBytes,
    archiveBytes,
    mediaBytes,
  };
}

export interface QuotaCheck {
  allowed: boolean;
  usedBytes: number;
  quotaBytes: number | null;
  tierName: string | null;
  /** Pesan penolakan (bila tidak diizinkan), null bila diizinkan. */
  message: string | null;
}

/**
 * Cek apakah satu file baru masih muat dalam kuota tenant.
 * Dipakai route upload SEBELUM file disimpan ke disk.
 */
export async function checkStorageQuotaForUpload(
  client: StorageUsageClient,
  tenantCode: string,
  organizationId: string,
  newFileBytes: number,
): Promise<QuotaCheck> {
  const [quota, usage] = await Promise.all([
    getTenantStorageQuota(tenantCode),
    getCompanyStorageUsage(client, organizationId),
  ]);
  if (quota.quotaBytes == null) {
    return {
      allowed: true,
      usedBytes: usage.usedBytes,
      quotaBytes: null,
      tierName: quota.tierName,
      message: null,
    };
  }
  if (usage.usedBytes + newFileBytes > quota.quotaBytes) {
    return {
      allowed: false,
      usedBytes: usage.usedBytes,
      quotaBytes: quota.quotaBytes,
      tierName: quota.tierName,
      message:
        `Kuota penyimpanan perusahaan penuh (${formatBytes(usage.usedBytes)} dari ` +
        `${formatBytes(quota.quotaBytes)}${quota.tierName ? ` — paket ${quota.tierName}` : ''}). ` +
        `File ini (${formatBytes(newFileBytes)}) melebihi sisa kuota ` +
        `(${formatBytes(Math.max(0, quota.quotaBytes - usage.usedBytes))}). ` +
        `Hapus dokumen/arsip lama atau naikkan paket storage.`,
    };
  }
  return {
    allowed: true,
    usedBytes: usage.usedBytes,
    quotaBytes: quota.quotaBytes,
    tierName: quota.tierName,
    message: null,
  };
}
