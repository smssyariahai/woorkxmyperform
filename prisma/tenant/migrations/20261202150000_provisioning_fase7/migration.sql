-- Company Management 2.1 — Fase 7 (Database Provisioning):
-- CompanyDocument.registrationDocumentId — id TenantRegistrationDocument
-- asal (master) bila dokumen ini berasal dari linking dokumen
-- pendaftaran saat provisioning (langkah LINKING_DOCS). @unique =
-- jangkar idempotency langkah itu: retry memakai kolom ini untuk
-- mendeteksi dokumen yang sudah terhubung, sehingga dokumen yang sama
-- tidak pernah terduplikasi walau provisioning di-retry. NULL =
-- diunggah langsung di /perusahaan (bukan dari pendaftaran).
-- HANYA tambah kolom — jumlah tabel tenant TIDAK berubah (tetap 142).
-- Ditulis tangan (tanpa migrate diff — lihat GOAL.md: JANGAN PERNAH
-- --shadow-database-url ke DB asli). Unique index Postgres mengizinkan
-- banyak NULL, jadi dokumen lama (NULL) tidak terganggu.

-- AlterTable
ALTER TABLE "CompanyDocument" ADD COLUMN "registrationDocumentId" TEXT;
CREATE UNIQUE INDEX "CompanyDocument_registrationDocumentId_key" ON "CompanyDocument"("registrationDocumentId");
