-- Fase 4 gabungan Inbox+CRM (2026-12-11): fondasi laporan + CSAT +
-- segmen broadcast (opt-out) + otomasi CRM + riwayat stage.
-- ADITIF: semua kolom baru nullable/default aman; CSAT default MATI.
-- Backfill HANYA dari bukti:
-- 1. Conversation.firstResponseAt dari pesan AGENT/WOO pertama setelah
--    pesan CUSTOMER pertama (SYSTEM tidak dihitung; pesan CSAT belum ada
--    di data lama). resolvedAt TIDAK di-backfill — tidak ada bukti waktu
--    transisi lama, laporan menampilkannya tidak tersedia.
-- 2. CrmStageEvent dari Activity LEAD_STAGE_CHANGED yang deskripsinya
--    berbentuk "Nama: A → B" (ditulis route lead Fase 1). Aktivitas
--    yang tidak cocok pola dilewati, tidak ditebak.
ALTER TABLE "Customer" ADD COLUMN "waOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Conversation" ADD COLUMN "firstResponseAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "resolvedAt" TIMESTAMP(3);
ALTER TABLE "InboxSettings" ADD COLUMN "csatEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InboxSettings" ADD COLUMN "csatQuestion" TEXT;
ALTER TABLE "InboxSettings" ADD COLUMN "csatCooldownDays" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "InboxSettings" ADD COLUMN "csatWindowHours" INTEGER NOT NULL DEFAULT 72;

CREATE TABLE "ConversationStatusEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "actorId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConversationStatusEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ConversationStatusEvent_organizationId_createdAt_idx" ON "ConversationStatusEvent"("organizationId", "createdAt");
CREATE INDEX "ConversationStatusEvent_conversationId_createdAt_idx" ON "ConversationStatusEvent"("conversationId", "createdAt");
CREATE INDEX "ConversationStatusEvent_organizationId_toStatus_createdAt_idx" ON "ConversationStatusEvent"("organizationId", "toStatus", "createdAt");
ALTER TABLE "ConversationStatusEvent" ADD CONSTRAINT "ConversationStatusEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CsatSurvey" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "agentId" TEXT,
    "channelType" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "score" INTEGER,
    "comment" TEXT,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CsatSurvey_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CsatSurvey_organizationId_createdAt_idx" ON "CsatSurvey"("organizationId", "createdAt");
CREATE INDEX "CsatSurvey_organizationId_customerId_sentAt_idx" ON "CsatSurvey"("organizationId", "customerId", "sentAt");
CREATE INDEX "CsatSurvey_conversationId_status_idx" ON "CsatSurvey"("conversationId", "status");
CREATE INDEX "CsatSurvey_organizationId_status_expiresAt_idx" ON "CsatSurvey"("organizationId", "status", "expiresAt");
ALTER TABLE "CsatSurvey" ADD CONSTRAINT "CsatSurvey_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CrmStageEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "fromStage" TEXT,
    "toStage" TEXT NOT NULL,
    "actorId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmStageEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmStageEvent_organizationId_createdAt_idx" ON "CrmStageEvent"("organizationId", "createdAt");
CREATE INDEX "CrmStageEvent_organizationId_entityType_toStage_createdAt_idx" ON "CrmStageEvent"("organizationId", "entityType", "toStage", "createdAt");
CREATE INDEX "CrmStageEvent_customerId_createdAt_idx" ON "CrmStageEvent"("customerId", "createdAt");

CREATE TABLE "CrmAutomationRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "triggerType" TEXT NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "actions" JSONB NOT NULL,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 1440,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmAutomationRule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmAutomationRule_organizationId_isActive_priority_idx" ON "CrmAutomationRule"("organizationId", "isActive", "priority");

CREATE TABLE "CrmAutomationLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ruleId" TEXT,
    "customerId" TEXT,
    "triggerType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "eventKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmAutomationLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmAutomationLog_organizationId_createdAt_idx" ON "CrmAutomationLog"("organizationId", "createdAt");
CREATE INDEX "CrmAutomationLog_ruleId_eventKey_idx" ON "CrmAutomationLog"("ruleId", "eventKey");
CREATE INDEX "CrmAutomationLog_organizationId_customerId_createdAt_idx" ON "CrmAutomationLog"("organizationId", "customerId", "createdAt");

-- Backfill firstResponseAt dari bukti pesan.
UPDATE "Conversation" c
SET "firstResponseAt" = sub.first_at
FROM (
  SELECT m."conversationId" AS cid, MIN(m."createdAt") AS first_at
  FROM "ConversationMessage" m
  WHERE m."senderType" IN ('AGENT', 'WOO')
    AND m."createdAt" > (
      SELECT MIN(cm."createdAt") FROM "ConversationMessage" cm
      WHERE cm."conversationId" = m."conversationId" AND cm."senderType" = 'CUSTOMER'
    )
  GROUP BY m."conversationId"
) sub
WHERE c."id" = sub.cid AND c."firstResponseAt" IS NULL;

-- Backfill riwayat stage lead dari Activity yang terbukti polanya.
INSERT INTO "CrmStageEvent" ("id", "organizationId", "customerId", "entityType", "entityId", "fromStage", "toStage", "actorId", "source", "createdAt")
SELECT
  'bf-' || a."id",
  a."organizationId",
  a."customerId",
  'LEAD',
  (SELECT l."id" FROM "Lead" l WHERE l."customerId" = a."customerId" LIMIT 1),
  trim(split_part(split_part(a."description", ': ', 2), ' → ', 1)),
  trim(split_part(split_part(a."description", ': ', 2), ' → ', 2)),
  a."actorId",
  'BACKFILL_ACTIVITY',
  a."createdAt"
FROM "Activity" a
WHERE a."type" = 'LEAD_STAGE_CHANGED'
  AND a."customerId" IS NOT NULL
  AND a."description" LIKE '%: % → %'
  AND trim(split_part(split_part(a."description", ': ', 2), ' → ', 1)) <> ''
  AND trim(split_part(split_part(a."description", ': ', 2), ' → ', 2)) <> '';
