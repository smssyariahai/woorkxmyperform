-- Company Management 2.1 — Fase 8 (Admin & Monitoring):
-- tabel master CompanyVerificationPolicy (kebijakan verifikasi perusahaan
-- aktif). TIDAK ada tabel tenant baru di fase ini.
--
-- Kebijakan ini MENCATAT aturan yang saat ini ditegakkan Fase 5
-- (lib/perusahaan/company-verification.ts): pengajuan mensyaratkan profil
-- LENGKAP, alasan revisi/tolak minimal 10 karakter, approve sebagian
-- diizinkan. Wiring runtime (membaca kebijakan aktif saat submit/review)
-- = lanjutan Fase 9 — alur verifikasi TIDAK diubah di Fase 8.
-- Satu kebijakan default aktif pada satu waktu (ditegakkan di lib
-- lib/super/master-data-admin.ts saat isDefault diaktifkan, bukan di
-- constraint — agar kebijakan lama tetap bisa diaktifkan kembali).

-- CreateTable
CREATE TABLE "CompanyVerificationPolicy" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "requireCompleteProfile" BOOLEAN NOT NULL DEFAULT true,
    "minRequiredDocumentsPct" INTEGER NOT NULL DEFAULT 100,
    "allowPartialApproval" BOOLEAN NOT NULL DEFAULT true,
    "revisionNoteMinLength" INTEGER NOT NULL DEFAULT 10,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyVerificationPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyVerificationPolicy_key_key" ON "CompanyVerificationPolicy"("key");

-- CreateIndex
CREATE INDEX "CompanyVerificationPolicy_isActive_idx" ON "CompanyVerificationPolicy"("isActive");

-- CreateIndex
CREATE INDEX "CompanyVerificationPolicy_sortOrder_idx" ON "CompanyVerificationPolicy"("sortOrder");
