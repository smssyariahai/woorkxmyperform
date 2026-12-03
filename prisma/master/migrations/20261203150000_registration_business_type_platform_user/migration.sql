-- Jenis Usaha eksplisit + akun pendaftar untuk login-lihat-status (2026-12-03).
-- businessType NULL = pendaftaran lama (diturunkan dari legalEntityType bila perlu).
-- platformUserId NULL = pendaftaran lama / tanpa akun.
ALTER TABLE "TenantRegistration" ADD COLUMN "businessType" TEXT;
ALTER TABLE "TenantRegistration" ADD COLUMN "platformUserId" TEXT;
