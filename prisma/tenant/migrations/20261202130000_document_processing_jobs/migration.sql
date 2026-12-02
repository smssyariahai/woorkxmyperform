-- Fase 4 (Company Management 2.1): antrean kompresi PDF server-side.
-- Tabel baru DocumentProcessingJob + 2 kolom status di CompanyDocument.
-- Menambah 1 tabel tenant: 140 -> 141 (lihat EXPECTED_TABLE_COUNT di
-- lib/tenant/provisioning.ts).

-- AlterTable
ALTER TABLE "CompanyDocument" ADD COLUMN "compressionMethod" TEXT,
ADD COLUMN "compressionStatus" TEXT;

-- CreateTable
CREATE TABLE "DocumentProcessingJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT,
    "fileName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "engine" TEXT,
    "profile" TEXT,
    "originalSize" INTEGER NOT NULL,
    "finalSize" INTEGER,
    "savingsPct" DOUBLE PRECISION,
    "method" TEXT,
    "engineVersion" TEXT,
    "durationMs" INTEGER,
    "checksum" TEXT,
    "errorMessage" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentProcessingJob_organizationId_idx" ON "DocumentProcessingJob"("organizationId");
CREATE INDEX "DocumentProcessingJob_documentId_idx" ON "DocumentProcessingJob"("documentId");
CREATE INDEX "DocumentProcessingJob_status_idx" ON "DocumentProcessingJob"("status");
CREATE INDEX "DocumentProcessingJob_organizationId_status_idx" ON "DocumentProcessingJob"("organizationId", "status");

-- AddForeignKey
ALTER TABLE "DocumentProcessingJob" ADD CONSTRAINT "DocumentProcessingJob_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "CompanyDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Idempotency: satu job aktif per dokumen. Partial unique index — TIDAK
-- bisa dinyatakan di schema Prisma, jadi dibuat langsung di SQL ini.
-- (Prisma migrate diff akan menampilkannya sebagai drift; itu disengaja.)
CREATE UNIQUE INDEX "DocumentProcessingJob_one_active_per_document_idx" ON "DocumentProcessingJob"("documentId") WHERE "status" IN ('QUEUED', 'VALIDATING', 'SCANNING', 'COMPRESSING', 'VERIFYING');
