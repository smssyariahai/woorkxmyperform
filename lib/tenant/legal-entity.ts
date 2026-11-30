// Jenis usaha tenant (Phase 2 Master Admin / Tenant / Sidebar).
//
// Dua kosakata yang dipakai di WOORK:
//  - Pendaftaran Jalur B memakai 7 nilai `legalEntityType`
//    (lib/tenant/tenant-registration.ts: PT, CV, Koperasi, Yayasan, Firma,
//    Perseorangan, Lainnya).
//  - Modul Manajemen Perusahaan memakai 2 nilai `businessType`
//    (lib/perusahaan/constants.ts: UMKM = "Usaha Perorangan / UMKM",
//    BADAN_USAHA = "Badan Usaha (PT, PT Perorangan, CV, dan sejenisnya)").
// Kedua nilai disalin ke model Tenant master saat tenant dibuat
// (approve Jalur B / registerCompany / createTenantRecord) agar filter
// Jenis Usaha di /admin/tenants bisa jalan tanpa join ke tiap DB tenant.

/** 7 nilai bentuk badan usaha dari pendaftaran (sumber kebenaran). */
export const LEGAL_ENTITY_TYPES = [
  'PT',
  'CV',
  'Koperasi',
  'Yayasan',
  'Firma',
  'Perseorangan',
  'Lainnya',
] as const;
export type LegalEntityType = (typeof LEGAL_ENTITY_TYPES)[number];

/** 2 nilai turunan UMKM vs Badan Usaha. */
export const BUSINESS_TYPES = ['UMKM', 'BADAN_USAHA'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/**
 * Turunkan businessType dari legalEntityType.
 * 'Perseorangan' -> 'UMKM' (usaha perorangan); semua nilai lain
 * (PT/CV/Koperasi/Yayasan/Firma/Lainnya) -> 'BADAN_USAHA'.
 * Nilai kosong / tidak dikenal -> null (kolom dibiarkan kosong, bukan
 * ditebak — filter "tanpa jenis usaha" tetap bisa menemukannya).
 */
export function deriveBusinessType(
  legalEntityType: string | null | undefined,
): BusinessType | null {
  if (!legalEntityType) return null;
  const v = legalEntityType.trim();
  if (!v) return null;
  if (v === 'Perseorangan') return 'UMKM';
  if ((LEGAL_ENTITY_TYPES as readonly string[]).includes(v)) return 'BADAN_USAHA';
  return null;
}

/** Normalisasi legalEntityType: hanya 7 nilai yang dikenal yang disimpan. */
export function normalizeLegalEntityType(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const v = value.trim();
  return (LEGAL_ENTITY_TYPES as readonly string[]).includes(v) ? v : null;
}
