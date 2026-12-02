// Jenis usaha tenant (Phase 2 Master Admin / Tenant / Sidebar).
//
// Dua kosakata yang dipakai di WOORK:
//  - Pendaftaran Jalur B + modul Manajemen Perusahaan memakai 24 kode
//    bentuk badan usaha (Fase 2 Company Management 2.1, Q8 — sumber
//    kebenaran: lib/perusahaan/master-data-seed.ts
//    MASTER_BUSINESS_ENTITY_TYPES, cermin konstanta ENTITY_FORMS di
//    lib/perusahaan/constants.ts). Nilai 24 kode disimpan apa adanya di
//    TenantRegistration.legalEntityType + Tenant.legalEntityType.
//  - Modul Manajemen Perusahaan memakai 2 nilai `businessType`
//    (lib/perusahaan/constants.ts: UMKM = "Usaha Perorangan / UMKM",
//    BADAN_USAHA = "Badan Usaha (PT, PT Perorangan, CV, dan sejenisnya)").
// Kedua nilai disalin ke model Tenant master saat tenant dibuat
// (approve Jalur B / registerCompany / createTenantRecord) agar filter
// Jenis Usaha di /admin/tenants bisa jalan tanpa join ke tiap DB tenant.
//
// Kompatibilitas mundur: baris lama (sebelum Fase 2) menyimpan 7 nilai
// legacy (PT, CV, Koperasi, Yayasan, Firma, Perseorangan, Lainnya).
// normalizeLegalEntityType memetakan tiga di antaranya ke kode 24 yang
// setara (Koperasi -> KOPERASI, Yayasan -> YAYASAN, Firma -> FIRMA);
// 'Perseorangan' dan 'Lainnya' TIDAK punya padanan 24 yang setara
// (PT_PERORANGAN adalah badan hukum, bukan usaha perorangan) sehingga
// dipertahankan apa adanya — deriveBusinessType tetap memetakan
// 'Perseorangan' -> UMKM seperti sebelumnya.

import { ENTITY_FORMS } from '../perusahaan/constants';

/** 24 kode bentuk badan usaha (Q8, spec §8.4 — sumber kebenaran). */
export const LEGAL_ENTITY_TYPES = ENTITY_FORMS;
export type LegalEntityType = (typeof LEGAL_ENTITY_TYPES)[number];

/** Nilai legacy (sebelum Fase 2) yang masih boleh tersimpan di DB lama. */
export const LEGACY_LEGAL_ENTITY_TYPES = [
  'Perseorangan',
  'Lainnya',
] as const;

/** Alias legacy -> kode 24 (padanan semantik persis). */
const LEGACY_ALIASES: Record<string, string> = {
  Koperasi: 'KOPERASI',
  Yayasan: 'YAYASAN',
  Firma: 'FIRMA',
};

/** 2 nilai turunan UMKM vs Badan Usaha. */
export const BUSINESS_TYPES = ['UMKM', 'BADAN_USAHA'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/**
 * Turunkan businessType dari legalEntityType.
 * 'Perseorangan' -> 'UMKM' (usaha perorangan); semua kode 24 + 'Lainnya'
 * -> 'BADAN_USAHA'. Nilai kosong / tidak dikenal -> null (kolom dibiarkan
 * kosong, bukan ditebak — filter "tanpa jenis usaha" tetap bisa
 * menemukannya). Alias legacy dinormalisasi dulu (mis. 'Koperasi' ->
 * 'KOPERASI' -> BADAN_USAHA).
 */
export function deriveBusinessType(
  legalEntityType: string | null | undefined,
): BusinessType | null {
  const v = normalizeLegalEntityType(legalEntityType);
  if (!v) return null;
  if (v === 'Perseorangan') return 'UMKM';
  return 'BADAN_USAHA';
}

/**
 * Normalisasi legalEntityType: 24 kode disimpan apa adanya; alias legacy
 * dipetakan ke kode setaranya; 'Perseorangan'/'Lainnya' dipertahankan
 * (tidak ada padanan 24); nilai lain -> null (tidak ditebak).
 */
export function normalizeLegalEntityType(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  if ((LEGAL_ENTITY_TYPES as readonly string[]).includes(v)) return v;
  const alias = LEGACY_ALIASES[v];
  if (alias) return alias;
  if (v === 'Perseorangan' || v === 'Lainnya') return v;
  return null;
}

/** Gerbang dokumen Koperasi: benar hanya bila bentuknya Koperasi. */
export function isCooperativeEntity(
  legalEntityType: string | null | undefined,
): boolean {
  return normalizeLegalEntityType(legalEntityType) === 'KOPERASI';
}
