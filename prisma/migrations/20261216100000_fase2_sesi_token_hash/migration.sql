-- Fase 2 audit 2026-12-16 (DB legacy woork_saas): K-4 tokenVersion +
-- K-12 hash token tersimpan (reset password, E-Sign, MEET guest).
-- Deploy PC: npm run db:deploy SEBELUM build/start kode Fase 2.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- Token reset lama: plaintext 64-hex tidak bisa dibedakan dari hash,
-- dan umurnya maks 1 jam — hapus yang belum terpakai (pengguna meminta
-- tautan baru). Baris terpakai dibiarkan sebagai jejak.
DELETE FROM "PasswordResetToken" WHERE "usedAt" IS NULL;

-- E-Sign / MEET: token lama berbentuk UUID -> hash di tempat, tautan
-- yang sudah terkirim tetap berlaku. Guard regex = idempoten.
UPDATE "EsignSigner"
SET "accessToken" = encode(sha256("accessToken"::bytea), 'hex')
WHERE "accessToken" ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

UPDATE "MeetingGuestToken"
SET "accessToken" = encode(sha256("accessToken"::bytea), 'hex')
WHERE "accessToken" ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
