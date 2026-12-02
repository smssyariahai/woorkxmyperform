// GET /api/perusahaan/profil — profil perusahaan + akun master + pajak +
// dokumen ringkas + kelengkapan. PUT — simpan informasi perusahaan.
//
// Otorisasi: orgId selalu dari sesi (requirePermission), bukan dari request.
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import {
  BUSINESS_TYPES,
  ENTITY_FORMS,
  INDUSTRY_KEYS,
  isValidPhone,
} from '@/lib/perusahaan/constants';
import {
  MAX_BRAND_NAME_LENGTH,
  normalizeSocialLinks,
  normalizeWebsite,
} from '@/lib/perusahaan/company-fields';
import { computeCompleteness } from '@/lib/perusahaan/completeness';
import { getOrgOwner, getOrgProfile } from '@/lib/perusahaan/server';
import { getCatalogForRegistration } from '@/lib/pricing-catalog';

export const dynamic = 'force-dynamic';

const profileSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama perusahaan minimal 2 karakter.').max(200),
    // Fase 7 tambahan 2: brand + website + medsos — semua opsional;
    // website + tiap URL medsos divalidasi bila diisi.
    brandName: z.string().trim().max(MAX_BRAND_NAME_LENGTH).nullable().optional(),
    website: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .refine(
        (v) => {
          if (!v) return true;
          try {
            normalizeWebsite(v);
            return true;
          } catch {
            return false;
          }
        },
        'Alamat website tidak valid. Contoh yang benar: https://perusahaan.com',
      ),
    socialLinks: z
      .array(
        z.object({
          platform: z.string().trim().min(1).max(50),
          url: z.string().trim().max(500),
        }),
      )
      .max(10)
      .nullable()
      .optional()
      .refine(
        (v) => {
          if (!v) return true;
          try {
            normalizeSocialLinks(v);
            return true;
          } catch {
            return false;
          }
        },
        'Daftar media sosial tidak valid — tiap akun wajib punya nama platform dan URL yang benar.',
      ),
    // Fase 2 Company Management 2.1: telepon perusahaan OPSIONAL (spec) —
    // kosong/null sah; bila diisi harus nomor yang valid.
    phone: z
      .string()
      .trim()
      .nullable()
      .optional()
      .refine((v) => !v || isValidPhone(v), 'Nomor telepon perusahaan tidak valid.'),
    businessType: z.enum(BUSINESS_TYPES as unknown as [string, ...string[]], {
      errorMap: () => ({ message: 'Jenis usaha wajib dipilih.' }),
    }),
    entityForm: z.string().trim().nullable().optional(),
    industry: z
      .string()
      .refine(
        (v) => INDUSTRY_KEYS.includes(v) || v === 'LAINNYA',
        'Industri wajib dipilih.',
      ),
    // Fase 1 Company Management 2.1: industri custom per-tenant — code
    // LAINNYA hanya sah bila customIndustryName terisi; selain itu
    // customIndustryName diabaikan (disimpan null).
    customIndustryName: z.string().trim().max(200).nullable().optional(),
    email: z
      .string()
      .trim()
      .nullable()
      .optional()
      .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Format email perusahaan tidak valid.'),
    address: z.string().trim().max(500).nullable().optional(),
    country: z.string().trim().max(100).nullable().optional(),
    province: z.string().trim().max(100).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    district: z.string().trim().max(100).nullable().optional(),
    village: z.string().trim().max(100).nullable().optional(),
    postalCode: z
      .string()
      .trim()
      .nullable()
      .optional()
      .refine((v) => !v || /^[0-9]{3,10}$/.test(v), 'Kode pos hanya boleh berisi angka.'),
    latitude: z.number().min(-90, 'Latitude harus -90 s.d. 90.').max(90).nullable().optional(),
    longitude: z.number().min(-180, 'Longitude harus -180 s.d. 180.').max(180).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.businessType === 'BADAN_USAHA') {
      if (!data.entityForm || !(ENTITY_FORMS as readonly string[]).includes(data.entityForm)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entityForm'],
          message: 'Bentuk badan usaha wajib dipilih untuk jenis usaha Badan Usaha.',
        });
      }
    }
    if (data.industry === 'LAINNYA' && !data.customIndustryName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customIndustryName'],
        message: 'Nama industri wajib diisi bila memilih Lainnya.',
      });
    }
  });

function mapProfile(org: NonNullable<Awaited<ReturnType<typeof getOrgProfile>>>) {
  return {
    organization: {
      id: org.id,
      name: org.name,
      // Fase 7 tambahan 2: brand + website + medsos.
      brandName: org.brandName,
      website: org.website,
      socialLinks: org.socialLinks,
      phone: org.phone,
      email: org.email,
      address: org.address,
      businessType: org.businessType,
      entityForm: org.entityForm,
      industry: org.industry,
      customIndustryName: org.customIndustryName ?? null,
      country: org.country,
      province: org.province,
      city: org.city,
      district: org.district,
      village: org.village,
      postalCode: org.postalCode,
      latitude: org.latitude,
      longitude: org.longitude,
      logoPath: org.logoPath,
      profileStatus: org.profileStatus,
      // Fase 5: status verifikasi perusahaan aktif (Q10) — terpisah dari
      // `verification` (status verifikasi PENDAFTARAN dari master).
      verificationStatus: org.verificationStatus,
      profileCompletedAt: org.profileCompletedAt ? org.profileCompletedAt.toISOString() : null,
      createdAt: org.createdAt ? org.createdAt.toISOString() : null,
      updatedAt: org.updatedAt ? org.updatedAt.toISOString() : null,
    },
    tax: org.companyTax
      ? {
          npwp15: org.companyTax.npwp15,
          npwp16: org.companyTax.npwp16,
          taxDate: org.companyTax.taxDate ? org.companyTax.taxDate.toISOString().slice(0, 10) : null,
          taxpayerName: org.companyTax.taxpayerName,
          isTaxpayer: org.companyTax.isTaxpayer,
          taxIdNumber: org.companyTax.taxIdNumber,
        }
      : null,
    documents: org.companyDocuments.map((d) => ({
      id: d.id,
      docType: d.docType,
      label: d.label,
      originalName: d.originalName,
      mimeType: d.mimeType,
      originalSize: d.originalSize,
      compressedSize: d.compressedSize,
      status: d.status,
      // Fase 5: metadata lengkap dokumen.
      documentVersion: d.documentVersion,
      checksum: d.checksum,
      securityStatus: d.securityStatus,
      compressionSavingsPct: d.compressionSavingsPct,
      originalMimeType: d.originalMimeType,
      finalMimeType: d.finalMimeType,
      uploadedByName: d.uploadedBy?.name ?? 'Pengguna',
      uploadedAt: d.uploadedAt.toISOString(),
    })),
  };
}

export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    const org = await getOrgProfile(ctx.organizationId);
    if (!org) return apiErr('Perusahaan tidak ditemukan.', 404);
    const owner = await getOrgOwner(ctx.organizationId);
    const completeness = computeCompleteness(org, org.companyTax, org.companyDocuments);
    const meta = await getTenantMeta(ctx.organizationId);
    return apiOk({
      ...mapProfile(org),
      masterAccount: owner
        ? {
            id: owner.userId,
            name: owner.name,
            email: owner.email,
            phone: owner.phone,
            jobTitle: owner.jobTitle,
          }
        : null,
      completeness,
      tenant: meta.tenant,
      subscription: meta.subscription,
      verification: meta.verification,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat profil perusahaan.', 500);
  }
}

/**
 * Data header/paket dari master DB (Fase 2): Tenant (kode + status +
 * tgl dibuat), Subscription (tier + modul + siklus + masa berlaku),
 * dan status verifikasi pendaftaran terakhir. Semua opsional — bila
 * master tidak bisa dibaca, profil tetap dimuat dengan nilai null
 * (client menampilkan "data belum tersedia").
 */
async function getTenantMeta(tenantId: string) {
  try {
    const [tenant, subscription, registration] = await Promise.all([
      masterPrisma.tenant.findUnique({
        where: { id: tenantId },
        select: { tenantCode: true, tenantStatus: true, createdAt: true },
      }),
      masterPrisma.subscription.findUnique({
        where: { tenantId },
        select: {
          lifecycleStatus: true,
          billingCycle: true,
          userTierId: true,
          storageTierId: true,
          moduleKeys: true,
          userQuota: true,
          trialEndsAt: true,
          currentPeriodEndsAt: true,
        },
      }),
      masterPrisma.tenantRegistration.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { status: true, decidedAt: true },
      }),
    ]);
    let userTierName: string | null = null;
    let storageTierName: string | null = null;
    let moduleNames: string[] = [];
    if (subscription) {
      const catalog = await getCatalogForRegistration();
      userTierName =
        catalog.userTiers.find((t) => t.id === subscription.userTierId)?.name ?? null;
      storageTierName =
        catalog.storageTiers.find((t) => t.id === subscription.storageTierId)?.name ?? null;
      moduleNames = (subscription.moduleKeys ?? []).map(
        (k) => catalog.modules.find((m) => m.moduleKey === k)?.name ?? k,
      );
    }
    return {
      tenant: tenant
        ? {
            tenantCode: tenant.tenantCode,
            tenantStatus: tenant.tenantStatus,
            createdAt: tenant.createdAt.toISOString(),
          }
        : null,
      subscription: subscription
        ? {
            lifecycleStatus: subscription.lifecycleStatus,
            billingCycle: subscription.billingCycle,
            userTierName,
            storageTierName,
            moduleNames,
            userQuota: subscription.userQuota,
            trialEndsAt: subscription.trialEndsAt
              ? subscription.trialEndsAt.toISOString()
              : null,
            currentPeriodEndsAt: subscription.currentPeriodEndsAt
              ? subscription.currentPeriodEndsAt.toISOString()
              : null,
          }
        : null,
      verification: registration
        ? {
            status: registration.status,
            decidedAt: registration.decidedAt
              ? registration.decidedAt.toISOString()
              : null,
          }
        : null,
    };
  } catch {
    return { tenant: null, subscription: null, verification: null };
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_MANAGE', req);
    const body = (await req.json().catch(() => null)) as unknown;
    if (!body || typeof body !== 'object') return apiErr('Data tidak valid.', 400);
    const parsed = profileSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return apiErr(first?.message || 'Data tidak valid.', 400, parsed.error.issues);
    }
    const d = parsed.data;
    const isBadanUsaha = d.businessType === 'BADAN_USAHA';

    const updated = await prisma.organization.update({
      where: { id: ctx.organizationId },
      data: {
        name: d.name,
        // Fase 7 tambahan 2: website dinormalisasi (https:// bila tanpa
        // skema); medsos disimpan sebagai JSON (null bila kosong).
        brandName: d.brandName?.trim() || null,
        website: normalizeWebsite(d.website ?? null),
        socialLinks: d.socialLinks
          ? JSON.stringify(normalizeSocialLinks(d.socialLinks))
          : null,
        phone: d.phone || null,
        businessType: d.businessType,
        // Bila jenis usaha berubah ke UMKM, bentuk badan usaha dikosongkan
        // (dokumen yang sudah diunggah TIDAK dihapus — hanya tidak lagi
        // masuk daftar wajib).
        entityForm: isBadanUsaha ? d.entityForm! : null,
        industry: d.industry,
        customIndustryName: d.industry === 'LAINNYA' ? d.customIndustryName || null : null,
        email: d.email || null,
        address: d.address || null,
        country: d.country || 'Indonesia',
        province: d.province || null,
        city: d.city || null,
        district: d.district || null,
        village: d.village || null,
        postalCode: d.postalCode || null,
        latitude: d.latitude ?? null,
        longitude: d.longitude ?? null,
      },
    });

    // Hitung ulang kelengkapan dari data terbaru + dokumen yang ada.
    const docs = await prisma.companyDocument.findMany({
      where: { organizationId: ctx.organizationId },
      select: { docType: true },
    });
    const completeness = computeCompleteness(updated, null, docs);
    const statusUpdate: { profileStatus: string; profileCompletedAt?: Date } = {
      profileStatus: completeness.status,
    };
    if (completeness.status === 'LENGKAP' && !updated.profileCompletedAt) {
      statusUpdate.profileCompletedAt = new Date();
    }
    if (updated.profileStatus !== completeness.status || statusUpdate.profileCompletedAt) {
      await prisma.organization.update({
        where: { id: ctx.organizationId },
        data: statusUpdate,
      });
    }

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'PERUSAHAAN_UPDATE_PROFIL',
      module: 'PERUSAHAAN',
      description: `${ctx.name} memperbarui profil perusahaan "${updated.name}" (kelengkapan ${completeness.percent}%, ${completeness.status})`,
      ipAddress: getClientIp(req),
    });
    const fresh = await getOrgProfile(ctx.organizationId);
    const owner = await getOrgOwner(ctx.organizationId);
    return apiOk({
      ...mapProfile(fresh!),
      masterAccount: owner
        ? {
            id: owner.userId,
            name: owner.name,
            email: owner.email,
            phone: owner.phone,
            jobTitle: owner.jobTitle,
          }
        : null,
      completeness,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan profil perusahaan.', 500);
  }
}
