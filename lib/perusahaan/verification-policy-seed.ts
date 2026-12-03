// Seed kebijakan verifikasi perusahaan aktif — WOORK Company Management
// 2.1, Fase 8. Satu source of truth untuk scripts/seed-verification-policy.ts
// (idempotent, upsert per key).
//
// Nilai DEFAULT = aturan yang SAAT INI ditegakkan Fase 5
// (lib/perusahaan/company-verification.ts) — bukan aturan baru:
// - pengajuan mensyaratkan profil LENGKAP (computeCompleteness 100%);
// - ambang dokumen wajib 100% (dihitung lewat syarat profil lengkap);
// - approve sebagian diizinkan (status perusahaan TERVERIFIKASI hanya bila
//   tak ada lagi dokumen DIAJUKAN);
// - alasan revisi/tolak minimal 10 karakter (pola Jalur B).
// Wiring runtime (membaca kebijakan aktif) = Fase 9
// (lib/perusahaan/company-verification.ts → getVerificationRules()).
export const VERIFICATION_POLICIES_SEED = [
  {
    key: 'DEFAULT',
    name: 'Kebijakan Default',
    description:
      'Aturan verifikasi perusahaan aktif yang berlaku saat ini (Fase 5): pengajuan wajib profil lengkap, approve sebagian diizinkan, alasan revisi/tolak minimal 10 karakter.',
    requireCompleteProfile: true,
    minRequiredDocumentsPct: 100,
    allowPartialApproval: true,
    revisionNoteMinLength: 10,
    isDefault: true,
    isActive: true,
    sortOrder: 0,
  },
] as const;
