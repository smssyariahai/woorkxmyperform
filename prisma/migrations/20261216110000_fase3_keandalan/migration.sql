-- Fase 3 audit 2026-12-16 — keandalan tenant (B-3/B-7/B-10).
-- B-3: klaim pengiriman campaign per penerima.
ALTER TABLE "CampaignRecipient" ADD COLUMN IF NOT EXISTS "claimedAt" TIMESTAMP(3);
ALTER TABLE "CampaignRecipient" ADD COLUMN IF NOT EXISTS "claimToken" TEXT;

-- B-7: dedupe pesan masuk Meta/WA per ID eksternal.
ALTER TABLE "ConversationMessage" ADD COLUMN IF NOT EXISTS "externalMessageId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "ConversationMessage_conversationId_externalMessageId_key"
  ON "ConversationMessage"("conversationId", "externalMessageId");
CREATE INDEX IF NOT EXISTS "ConversationMessage_externalMessageId_idx"
  ON "ConversationMessage"("externalMessageId");

-- B-10: satu tanda tangan per signer. Duplikat lama (artefak bug
-- double-sign) dibersihkan dulu: simpan yang paling awal per signer.
DELETE FROM "EsignSignature" a
USING "EsignSignature" b
WHERE a."signerId" = b."signerId"
  AND (a."createdAt" > b."createdAt" OR (a."createdAt" = b."createdAt" AND a."id" > b."id"));
CREATE UNIQUE INDEX IF NOT EXISTS "EsignSignature_signerId_key" ON "EsignSignature"("signerId");
DROP INDEX IF EXISTS "EsignSignature_signerId_idx";
