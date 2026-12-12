-- Fase 2 Inbox (porting fitur Chatwoot), 2026-12-11 — jam kerja +
-- auto-responder + SavedView:
-- 1. Tabel SavedView BERSAMA Inbox (sekarang) + CRM (Fase 2 nanti):
--    module INBOX|CRM, ownerId user mirror, definition JSON filter
--    tervalidasi server. Unik per (kantor, pemilik, module, nama).
-- 2. Tabel InboxSettings per kantor: toggle, timezone Indonesia,
--    jadwal per hari (JSON), pesan sambutan + di luar jam, cooldown.
--    Baris belum ada = fitur mati (default aman).
-- 3. Conversation.lastAutoReplyAt/Kind: anti-spam auto-responder
--    persisten (cooldown per percakapan, tahan restart).
-- ADITIF: tabel baru + kolom nullable — server lama tidak rusak.
CREATE TABLE "SavedView" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedView_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SavedView_organizationId_ownerId_module_name_key" ON "SavedView"("organizationId", "ownerId", "module", "name");
CREATE INDEX "SavedView_organizationId_ownerId_module_idx" ON "SavedView"("organizationId", "ownerId", "module");

CREATE TABLE "InboxSettings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    "schedule" JSONB NOT NULL,
    "welcomeEnabled" BOOLEAN NOT NULL DEFAULT true,
    "welcomeMessage" TEXT,
    "awayEnabled" BOOLEAN NOT NULL DEFAULT true,
    "awayMessage" TEXT,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 720,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxSettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InboxSettings_organizationId_key" ON "InboxSettings"("organizationId");

ALTER TABLE "Conversation" ADD COLUMN "lastAutoReplyAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "lastAutoReplyKind" TEXT;
