-- Company Management 2.1 — Fase 6 (Package & Review):
-- (1) TenantRegistration.adminPasswordHash — hash bcrypt kata sandi Akun
-- Master yang dibuat pendaftar di wizard publik baru (Q9). HANYA hash yang
-- disimpan, tidak pernah plaintext. NULL = pendaftaran lama / tanpa kata
-- sandi (jalur OAuth — admin mengatur kata sandi lewat lupa-password).
-- Saat Master menyetujui, hash ini diteruskan apa adanya ke registerCompany
-- (tidak di-hash ulang) menjadi PlatformUser.passwordHash admin pertama.
-- (2) TenantRegistration.consentJson — tiga persetujuan terpisah (terms,
-- privacy, package) sebagai JSON {terms, privacy, package, at}. Wajib
-- ketiganya true saat create/resubmit (divalidasi server).
-- (3) PackageChangeRequest — permintaan ganti paket dari tenant ke Master.
-- Tenant HANYA meminta; perubahan paket tetap dilakukan Master lewat jalur
-- yang sudah ada (POST /api/super/tenants/[id]/subscription/change-package,
-- validasi validatePackageSelection). Status: PENDING | APPLIED | REJECTED.
-- Ditulis tangan (tanpa migrate diff — lihat GOAL.md: JANGAN PERNAH
-- --shadow-database-url ke DB asli).

-- AlterTable
ALTER TABLE "TenantRegistration" ADD COLUMN "adminPasswordHash" TEXT;
ALTER TABLE "TenantRegistration" ADD COLUMN "consentJson" TEXT NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "PackageChangeRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "userTierId" TEXT NOT NULL,
    "storageTierId" TEXT NOT NULL,
    "moduleKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "billingCycle" TEXT NOT NULL DEFAULT 'MONTHLY',
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedByUserId" TEXT,
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PackageChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PackageChangeRequest_tenantId_status_idx" ON "PackageChangeRequest"("tenantId", "status");
CREATE INDEX "PackageChangeRequest_status_createdAt_idx" ON "PackageChangeRequest"("status", "createdAt");
