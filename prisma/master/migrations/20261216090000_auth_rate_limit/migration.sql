-- Fase 1 audit 2026-12-16 (K-3): rate-limit login/register/forgot/reset
-- DB-backed di master (tahan restart, berbagi antar proses).
-- bucketKey = "<scope>:<hmac-sha256(identifier)>" — email/IP mentah
-- tidak disimpan. Deploy PC: npm run db:deploy:master SEBELUM build/start
-- kode Fase 1 (kode fail-open + log keras bila tabel belum ada, tapi
-- rate-limit baru aktif setelah migrasi ini terpasang).
CREATE TABLE "AuthRateLimit" (
    "id" TEXT NOT NULL,
    "bucketKey" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthRateLimit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AuthRateLimit_bucketKey_key" ON "AuthRateLimit"("bucketKey");
CREATE INDEX "AuthRateLimit_blockedUntil_idx" ON "AuthRateLimit"("blockedUntil");
CREATE INDEX "AuthRateLimit_windowStart_idx" ON "AuthRateLimit"("windowStart");
