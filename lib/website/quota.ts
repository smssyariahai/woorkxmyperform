// Website Builder 2.0 (Fase 1, Langkah 2) — kuota template custom tenant.
//
// Aturan: tiap tenant (organizationId) maksimal 5 template custom yang
// belum dihapus (TenantWebsiteTemplate.deletedAt IS NULL). Soft delete
// membebaskan slot. Penegakan HARUS lewat fungsi di file ini — JANGAN
// membuat TenantWebsiteTemplate langsung dari route/service lain, supaya
// hitung kuota + serialisasi konkurensi tidak bisa dilewati.
//
// Serialisasi: di dalam satu transaksi, kunci advisory per-organization
// (pg_advisory_xact_lock, dilepas otomatis saat transaksi selesai) lalu
// kunci baris kuota FOR UPDATE. Dua create paralel untuk org yang sama
// jadi berurutan: yang kedua menghitung SETELAH yang pertama commit,
// sehingga tidak pernah lolos 2 create ke dalam 1 slot tersisa.
import {
  Prisma,
  type PrismaClient as TenantPrismaClient,
  type TenantWebsiteTemplate,
} from '@prisma/tenant-client';

/** Batas default template custom per tenant (bila belum ada baris kuota). */
export const DEFAULT_TEMPLATE_QUOTA = 5;

export interface CreateTenantTemplateInput {
  name: string;
  description?: string;
  category?: string;
  /** Definisi template (struktur Puck / JSON bebas — disimpan apa adanya). */
  definition: Prisma.InputJsonValue;
  thumbnailUrl?: string;
  versionNumber?: number;
  sourceTemplateId?: string;
  createdById?: string;
}

export interface TemplateQuotaUsage {
  organizationId: string;
  /** Batas yang berlaku (dari baris kuota, atau default 5). */
  limit: number;
  /** Template tenant yang belum dihapus. */
  used: number;
  /** Slot tersisa (tidak pernah negatif). */
  remaining: number;
}

type TenantTx = Omit<
  TenantPrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

function quotaError(limit: number): Error {
  return new Error(`Anda telah mencapai batas maksimal ${limit} template`);
}

/**
 * Buat template custom tenant dengan penegakan kuota, dalam SATU transaksi.
 * - Kunci advisory + baris kuota FOR UPDATE (serialisasi antar create paralel).
 * - Hitung template yang belum dihapus (deletedAt null); tolak bila >= batas.
 * - Buat baris kuota (limit default 5) bila belum ada.
 * @throws Error "Anda telah mencapai batas maksimal 5 template" bila penuh.
 */
export async function createTenantTemplate(
  client: TenantPrismaClient,
  organizationId: string,
  data: CreateTenantTemplateInput,
): Promise<TenantWebsiteTemplate> {
  return client.$transaction(async (tx: TenantTx) => {
    // Serialisasi per-organization: create paralel untuk org yang sama
    // antre di kunci ini sampai transaksi pertama selesai (commit/rollback).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
    let quota = await tx.websiteTemplateQuota.findUnique({
      where: { organizationId },
    });
    if (!quota) {
      quota = await tx.websiteTemplateQuota.create({
        data: { organizationId, quotaLimit: DEFAULT_TEMPLATE_QUOTA },
      });
    }
    // Kunci baris kuota supaya hitung + insert tidak bisa disalip
    // transaksi lain yang tidak memakai advisory lock.
    await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "WebsiteTemplateQuota" WHERE "organizationId" = ${organizationId} FOR UPDATE`;
    const used = await tx.tenantWebsiteTemplate.count({
      where: { organizationId, deletedAt: null },
    });
    if (used >= quota.quotaLimit) throw quotaError(quota.quotaLimit);
    return tx.tenantWebsiteTemplate.create({
      data: {
        organizationId,
        name: data.name,
        description: data.description ?? '',
        category: data.category ?? '',
        definition: data.definition,
        thumbnailUrl: data.thumbnailUrl ?? null,
        versionNumber: data.versionNumber ?? 1,
        sourceTemplateId: data.sourceTemplateId ?? null,
        createdById: data.createdById ?? null,
      },
    });
  });
}

/**
 * Soft delete template (isi deletedAt) — membebaskan satu slot kuota.
 * Mengembalikan template yang dihapus, atau null bila tidak ditemukan /
 * sudah terhapus / bukan milik organizationId ini.
 */
export async function deleteTenantTemplate(
  client: TenantPrismaClient,
  organizationId: string,
  templateId: string,
): Promise<TenantWebsiteTemplate | null> {
  const existing = await client.tenantWebsiteTemplate.findFirst({
    where: { id: templateId, organizationId, deletedAt: null },
  });
  if (!existing) return null;
  return client.tenantWebsiteTemplate.update({
    where: { id: templateId },
    data: { deletedAt: new Date() },
  });
}

/** Pemakaian kuota template tenant: batas, terpakai, dan sisa slot. */
export async function getTemplateQuotaUsage(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<TemplateQuotaUsage> {
  const [quota, used] = await Promise.all([
    client.websiteTemplateQuota.findUnique({ where: { organizationId } }),
    client.tenantWebsiteTemplate.count({
      where: { organizationId, deletedAt: null },
    }),
  ]);
  const limit = quota?.quotaLimit ?? DEFAULT_TEMPLATE_QUOTA;
  return {
    organizationId,
    limit,
    used,
    remaining: Math.max(0, limit - used),
  };
}
