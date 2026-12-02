-- Company Management 2.1 — Fase 7 (Database Provisioning):
-- (1) TenantRegistration.idempotencyKey — kunci idempotency submit
-- pendaftaran Jalur B. Dikirim client (satu kunci per pengisian form)
-- atau diturunkan server dari data pendaftaran bila client tidak
-- mengirim. Submit kedua dengan kunci yang sama mengembalikan
-- pendaftaran yang sudah ada (bukan membuat pendaftaran/tenant kedua).
-- (2) ProvisioningJob.idempotencyKey — kunci idempotency provisioning:
-- satu kunci per PERMINTAAN buat tenant. registerCompany /
-- createTenantRecord memeriksa kunci ini dulu; balapan dua submit
-- bersamaan ditangkap unique constraint (P2002) lalu dibaca ulang.
-- (3) TenantRegistrationDocument.linkedCompanyDocumentId — id
-- CompanyDocument tenant hasil linking dokumen pendaftaran (langkah
-- LINKING_DOCS). NULL = belum dihubungkan.
-- Ditulis tangan (tanpa migrate diff — lihat GOAL.md: JANGAN PERNAH
-- --shadow-database-url ke DB asli). Unique index Postgres mengizinkan
-- banyak NULL, jadi baris lama (NULL) tidak terganggu.

-- AlterTable
ALTER TABLE "TenantRegistration" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "TenantRegistration_idempotencyKey_key" ON "TenantRegistration"("idempotencyKey");

-- AlterTable
ALTER TABLE "ProvisioningJob" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "ProvisioningJob_idempotencyKey_key" ON "ProvisioningJob"("idempotencyKey");

-- AlterTable
ALTER TABLE "TenantRegistrationDocument" ADD COLUMN "linkedCompanyDocumentId" TEXT;
