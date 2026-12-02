// Field profil perusahaan dari database tenant — WOORK Company Management
// 2.1, Fase 8. Dipakai filter daftar tenant (/api/super/tenants) untuk
// field yang HANYA ada di DB tenant (bukan master): industri,
// status verifikasi, kelengkapan profil.
//
// Pola: best-effort per tenant (DB tidak bisa dibaca → null, tenant tetap
// tampil di daftar tanpa filter org; bila filter org AKTIF, tenant yang
// org-nya tidak terbaca TIDAK cocok — tidak ada tebakan status).
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { COMPANY_VERIFICATION_STATUSES } from '@/lib/perusahaan/company-verification';

export interface TenantOrgFields {
  industry: string | null;
  customIndustryName: string | null;
  entityForm: string | null;
  verificationStatus: string | null;
  profileStatus: string | null;
}

export const PROFILE_STATUSES = ['BELUM_LENGKAP', 'LENGKAP'] as const;

export function isValidVerificationStatus(v: string): boolean {
  return (COMPANY_VERIFICATION_STATUSES as readonly string[]).includes(v);
}

export function isValidProfileStatus(v: string): boolean {
  return (PROFILE_STATUSES as readonly string[]).includes(v);
}

/** Baca field org satu tenant (best-effort; null bila DB tidak terbaca). */
export async function getTenantOrgFields(
  tenantCode: string,
  tenantId: string,
): Promise<TenantOrgFields | null> {
  try {
    const client = await getTenantClientForCode(tenantCode);
    const org = await client.organization.findUnique({
      where: { id: tenantId },
      select: {
        industry: true,
        customIndustryName: true,
        entityForm: true,
        verificationStatus: true,
        profileStatus: true,
      },
    });
    if (!org) return null;
    return {
      industry: org.industry,
      customIndustryName: org.customIndustryName,
      entityForm: org.entityForm,
      verificationStatus: org.verificationStatus ?? 'BELUM_DIAJUKAN',
      profileStatus: org.profileStatus ?? 'BELUM_LENGKAP',
    };
  } catch {
    return null;
  }
}

export interface OrgFilter {
  industry?: string;
  verificationStatus?: string;
  profileStatus?: string;
}

export function hasOrgFilter(f: OrgFilter): boolean {
  return !!(f.industry || f.verificationStatus || f.profileStatus);
}

/** True bila field org cocok dengan filter yang aktif. */
export function matchesOrgFilter(
  org: TenantOrgFields | null,
  f: OrgFilter,
): boolean {
  if (!org) return false;
  if (f.industry && org.industry !== f.industry) return false;
  if (f.verificationStatus && org.verificationStatus !== f.verificationStatus) {
    return false;
  }
  if (f.profileStatus && org.profileStatus !== f.profileStatus) return false;
  return true;
}
