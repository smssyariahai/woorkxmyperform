-- Company Management 2.1 — Fase 5 (Document Management):
-- registry syarat dokumen + profil kompresi di MASTER DB.
-- Sumber TUNGGAL aturan dokumen perusahaan (menggantikan konstanta
-- DOC_TYPES_* di lib/perusahaan/constants.ts sebagai sumber utama;
-- konstanta tetap sebagai fallback + sumber seed).
-- Ditulis tangan mengikuti gaya `prisma migrate diff` (Fase 1);
-- TIDAK men-seed data (seed: scripts/seed-document-management.ts).
-- Catatan: unique index DocumentRequirement_businessType_entityTypeCode_docType_key
-- TIDAK mencegah duplikat saat entityTypeCode NULL (Postgres menganggap
-- NULL berbeda) — duplikat dicegah di lapisan seed (findFirst).

-- CreateTable
CREATE TABLE "DocumentRequirement" (
    "id" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "entityTypeCode" TEXT,
    "docType" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "maxBytes" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "multiple" BOOLEAN NOT NULL DEFAULT false,
    "allowedMime" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompressionProfile" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "targetSizeBytes" INTEGER NOT NULL,
    "maxInputBytes" INTEGER NOT NULL,
    "minQuality" DOUBLE PRECISION,
    "maxDimension" INTEGER,
    "engine" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompressionProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentRequirement_businessType_entityTypeCode_docType_key" ON "DocumentRequirement"("businessType", "entityTypeCode", "docType");

-- CreateIndex
CREATE INDEX "DocumentRequirement_businessType_isActive_idx" ON "DocumentRequirement"("businessType", "isActive");

-- CreateIndex
CREATE INDEX "DocumentRequirement_sortOrder_idx" ON "DocumentRequirement"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "CompressionProfile_code_key" ON "CompressionProfile"("code");

-- CreateIndex
CREATE INDEX "CompressionProfile_fileType_isActive_idx" ON "CompressionProfile"("fileType", "isActive");

-- CreateIndex
CREATE INDEX "CompressionProfile_sortOrder_idx" ON "CompressionProfile"("sortOrder");
