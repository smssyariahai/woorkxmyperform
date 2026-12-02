-- Company Management 2.1 — Fase 7 (Database Provisioning): paritas legacy
-- untuk migrasi tenant 20261202150000_provisioning_fase7 (pola Fase 5).
-- HANYA cermin kolom CompanyDocument.registrationDocumentId; belum
-- diterapkan ke DB legacy (kolom nullable; akan diterapkan saat
-- `migrate deploy` legacy berikutnya).

-- AlterTable
ALTER TABLE "CompanyDocument" ADD COLUMN "registrationDocumentId" TEXT;
CREATE UNIQUE INDEX "CompanyDocument_registrationDocumentId_key" ON "CompanyDocument"("registrationDocumentId");
