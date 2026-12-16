-- Fase 2 audit 2026-12-16: K-4 tokenVersion + K-5 verifikasi email +
-- K-12 hash statusToken pendaftaran.
-- Deploy PC: npm run db:deploy:master SEBELUM build/start kode Fase 2.
ALTER TABLE "PlatformUser" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PlatformUser" ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "PendingCompanyRegistration" (
    "id" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "adminName" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "emailStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PendingCompanyRegistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PendingCompanyRegistration_tokenHash_key" ON "PendingCompanyRegistration"("tokenHash");
CREATE INDEX IF NOT EXISTS "PendingCompanyRegistration_adminEmail_idx" ON "PendingCompanyRegistration"("adminEmail");
CREATE INDEX IF NOT EXISTS "PendingCompanyRegistration_expiresAt_idx" ON "PendingCompanyRegistration"("expiresAt");

-- K-12: statusToken lama (UUID plaintext) di-hash di tempat; tautan lama
-- tetap berlaku karena lookup kini membandingkan SHA-256(token).
-- Guard regex UUID membuat pernyataan ini idempoten (hash 64-hex tidak
-- cocok pola UUID, tidak ter-hash dua kali).
UPDATE "TenantRegistration"
SET "statusToken" = encode(sha256("statusToken"::bytea), 'hex')
WHERE "statusToken" ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
