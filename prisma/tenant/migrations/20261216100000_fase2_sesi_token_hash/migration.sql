-- Fase 2 audit 2026-12-16 (DB tenant): K-4 cermin tokenVersion +
-- K-12 hash token E-Sign / MEET guest yang tersimpan.
-- Terapkan ke semua tenant via scripts/apply-fase2-audit-migration.ts
-- (JANGAN db:deploy:tenant). Jumlah tabel TIDAK berubah.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;

UPDATE "EsignSigner"
SET "accessToken" = encode(sha256("accessToken"::bytea), 'hex')
WHERE "accessToken" ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

UPDATE "MeetingGuestToken"
SET "accessToken" = encode(sha256("accessToken"::bytea), 'hex')
WHERE "accessToken" ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
