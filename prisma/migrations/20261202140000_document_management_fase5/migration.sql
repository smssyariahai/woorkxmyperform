-- PARITAS SKEMA (pola Fase 4): salinan migrasi tenant yang sama. BELUM diterapkan ke DB legacy staging — hanya agar skema legacy dan riwayat migrasinya konsisten (proxy `prisma` bertipe client legacy). Kolom baru nullable/default, tidak berbahaya bila diterapkan nanti.

-- Fase 5 (Company Management 2.1): Document Management.
-- (1) Metadata lengkap di CompanyDocument: checksum sha256 file akhir,
-- securityStatus (PENDING — tanpa scanner malware), documentVersion
-- (naik tiap upload ulang), compressionSavingsPct, originalMimeType +
-- finalMimeType. HANYA tambah kolom — jumlah tabel TIDAK berubah di sini.
-- (2) Status verifikasi perusahaan aktif di Organization.verificationStatus
-- (Q10 — tiru antrean Jalur B; terpisah dari profileStatus kelengkapan).
-- (3) Tabel baru CompanyDocumentReview: histori review verifikasi.
-- Menambah 1 tabel tenant: 141 -> 142 (lihat EXPECTED_TABLE_COUNT di
-- lib/tenant/provisioning.ts).

-- AlterTable
ALTER TABLE "CompanyDocument" ADD COLUMN "checksum" TEXT,
ADD COLUMN "securityStatus" TEXT DEFAULT 'PENDING',
ADD COLUMN "documentVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "compressionSavingsPct" DOUBLE PRECISION,
ADD COLUMN "originalMimeType" TEXT,
ADD COLUMN "finalMimeType" TEXT;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'BELUM_DIAJUKAN';

-- CreateTable
CREATE TABLE "CompanyDocumentReview" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT,
    "action" TEXT NOT NULL,
    "reviewerId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyDocumentReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyDocumentReview_organizationId_idx" ON "CompanyDocumentReview"("organizationId");
CREATE INDEX "CompanyDocumentReview_documentId_idx" ON "CompanyDocumentReview"("documentId");
CREATE INDEX "CompanyDocumentReview_organizationId_createdAt_idx" ON "CompanyDocumentReview"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "CompanyDocumentReview" ADD CONSTRAINT "CompanyDocumentReview_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "CompanyDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
