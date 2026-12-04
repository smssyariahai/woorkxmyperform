// Edit profil perusahaan tenant oleh Master (Jenis Usaha + Bentuk Badan
// Usaha + Industri) — logika tulis untuk PUT /api/super/tenants/[id]/profile.
//
// Data ditulis ke Organization di DATABASE TENANT (bukan master) — sumber
// kebenaran yang sama dengan form /perusahaan tenant. Validasi dicerminkan
// dari PUT profil tenant (app/api/perusahaan/profil/route.ts): businessType
// enum UMKM/BADAN_USAHA; BADAN_USAHA wajib entityForm yang ada di
// ENTITY_FORMS; industry wajib (INDUSTRY_KEYS atau 'LAINNYA'); LAINNYA
// wajib customIndustryName. Aturan null sama: bukan BADAN_USAHA ->
// entityForm null; bukan LAINNYA -> customIndustryName null.
//
// Efek samping (dicerminkan dari PUT tenant): kelengkapan dihitung ulang
// (computeCompleteness) dan Organization.profileStatus (+profileCompletedAt
// saat pertama kali LENGKAP) disimpan — bila tidak, filter "Profil belum
// lengkap" di daftar tenant tetap basi. Cermin master Tenant.businessType /
// legalEntityType ikut disinkronkan karena daftar tenant membaca
// businessType dari master. verificationStatus TIDAK disentuh (terpisah
// dari kelengkapan); field Organization lain TIDAK diubah.
//
// Diletakkan di lib (bukan di file route): Next.js menolak export
// non-route dari file route saat build.
import { z } from 'zod';
import { apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { computeCompleteness } from '@/lib/perusahaan/completeness';
import {
  BUSINESS_TYPES,
  ENTITY_FORMS,
  INDUSTRY_KEYS,
} from '@/lib/perusahaan/constants';

/** Validasi body — subset dari skema PUT profil tenant (bidang yang sama). */
export const profileUpdateSchema = z
  .object({
    businessType: z.enum(BUSINESS_TYPES as unknown as [string, ...string[]], {
      errorMap: () => ({ message: 'Jenis usaha wajib dipilih.' }),
    }),
    entityForm: z.string().trim().nullable().optional(),
    industry: z
      .string()
      .refine((v) => INDUSTRY_KEYS.includes(v) || v === 'LAINNYA', 'Industri wajib dipilih.'),
    customIndustryName: z.string().trim().max(200, 'Nama industri maksimal 200 karakter.').nullable().optional(),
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

export type TenantProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

export interface TenantProfileUpdateResult {
  organization: {
    businessType: string | null;
    entityForm: string | null;
    industry: string | null;
    customIndustryName: string | null;
    profileStatus: string;
  };
  profileStatus: string;
  completeness: ReturnType<typeof computeCompleteness>;
}

/**
 * Inti penulisan (dipakai route PUT). Melempar Response apiErr untuk 404.
 */
export async function updateTenantOrganizationProfile(
  tenantId: string,
  input: TenantProfileUpdateInput,
  actorId: string,
): Promise<TenantProfileUpdateResult> {
  const tenant = await masterPrisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw apiErr('Tenant tidak ditemukan.', 404);
  const client = await getTenantClientForCode(tenant.tenantCode);
  const org = await client.organization.findUnique({ where: { id: tenantId } });
  if (!org) throw apiErr('Organisasi tidak ditemukan di database tenant.', 404);

  const isBadanUsaha = input.businessType === 'BADAN_USAHA';
  const entityForm = isBadanUsaha ? input.entityForm! : null;
  const customIndustryName =
    input.industry === 'LAINNYA' ? input.customIndustryName || null : null;

  const updated = await client.organization.update({
    where: { id: tenantId },
    data: {
      businessType: input.businessType,
      entityForm,
      industry: input.industry,
      customIndustryName,
    },
  });

  // Hitung ulang kelengkapan dari data terbaru + dokumen yang ada
  // (cermin PUT profil tenant — tanpa ini profileStatus basi).
  const docs = await client.companyDocument.findMany({
    where: { organizationId: tenantId },
    select: { docType: true },
  });
  const completeness = computeCompleteness(updated, null, docs);
  let profileStatus = updated.profileStatus;
  let profileCompletedAt = updated.profileCompletedAt ?? null;
  if (completeness.status === 'LENGKAP' && !profileCompletedAt) {
    profileCompletedAt = new Date();
  }
  if (profileStatus !== completeness.status || profileCompletedAt !== updated.profileCompletedAt) {
    profileStatus = completeness.status;
    await client.organization.update({
      where: { id: tenantId },
      data: { profileStatus, profileCompletedAt },
    });
  }

  // Sinkronkan cermin master (daftar tenant membaca businessType dari
  // master; legalEntityType cermin dari pendaftaran).
  await masterPrisma.tenant.update({
    where: { id: tenantId },
    data: {
      businessType: input.businessType,
      legalEntityType: isBadanUsaha ? input.entityForm! : 'Perseorangan',
    },
  });

  await masterPrisma.platformAuditLog.create({
    data: {
      actorUserId: actorId,
      action: 'TENANT_PROFILE_UPDATED',
      tenantId,
      metadata: JSON.stringify({
        businessType: input.businessType,
        entityForm,
        industry: input.industry,
        customIndustryName,
        profileStatus,
      }),
    },
  });

  return {
    organization: {
      businessType: input.businessType,
      entityForm,
      industry: input.industry,
      customIndustryName,
      profileStatus,
    },
    profileStatus,
    completeness,
  };
}
