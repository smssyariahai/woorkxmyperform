// Konstanta murni status/aturan verifikasi perusahaan — TANPA import
// apa pun (client-safe).
//
// Dipisah dari `company-verification.ts` (2026-12-02, verifikasi Fase 9):
// file server itu mengimpor `lib/super/master-data-admin` (wiring kebijakan
// Fase 9, A2) yang berantai ke `lib/tenant/env.ts` (`fs`, Node-only).
// Tiga komponen client (`TenantsClient`, `CompanyVerificationClient`,
// `CompanyVerificationDetailClient`) hanya butuh LABEL/STATUSES — impor
// langsung ke sini supaya build client tidak menarik `fs`.
// `company-verification.ts` me-re-export semuanya, jadi importir server
// tidak perlu berubah.

/** Aturan verifikasi yang ditegakkan — dibaca dari kebijakan aktif. */
export interface VerificationRules {
  requireCompleteProfile: boolean;
  minRequiredDocumentsPct: number;
  allowPartialApproval: boolean;
  revisionNoteMinLength: number;
}

/**
 * Aturan Fase 5 (dipakai bila kebijakan belum ada / master DB tidak
 * terbaca) — nilai ini SAMA dengan perilaku yang ditegakkan Fase 5 sebelum
 * wiring, jadi wiring tidak mengubah perilaku saat kebijakan = DEFAULT.
 */
export const DEFAULT_VERIFICATION_RULES: VerificationRules = {
  requireCompleteProfile: true,
  minRequiredDocumentsPct: 100,
  allowPartialApproval: true,
  revisionNoteMinLength: 10,
};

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
