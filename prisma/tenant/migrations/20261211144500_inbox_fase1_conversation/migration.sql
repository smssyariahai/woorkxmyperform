-- Fase 1 Inbox (porting fitur Chatwoot), milestone B, 2026-12-11:
-- 1. Conversation.priority (LOW|NORMAL|HIGH|URGENT, default NORMAL) +
--    Conversation.snoozedUntil (NULL = tidak ditunda; snooze query-based).
-- 2. Tabel join ConversationTag memakai katalog Tag yang sama dengan
--    label pelanggan.
-- 3. Indeks filter/pencarian: prioritas, snooze, urutan daftar, pesan
--    terakhir per percakapan. (pg_trgm TIDAK terpasang di tenant dan
--    tidak dipasang baru — pencarian isi pesan contains-insensitive.)
-- 4. Backfill status non-kanonis lama ke NEW/IN_PROGRESS/RESOLVED:
--    OPEN yang sudah dipegang tim/agen -> IN_PROGRESS, OPEN lain -> NEW;
--    WAITING -> NEW; CLOSED -> RESOLVED.
-- ADITIF: server lama yang masih berjalan tidak rusak (kolom baru
-- ber-default/nullable, tabel baru tidak disentuh kode lama).
ALTER TABLE "Conversation" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'NORMAL';
ALTER TABLE "Conversation" ADD COLUMN "snoozedUntil" TIMESTAMP(3);

CREATE TABLE "ConversationTag" (
    "conversationId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    CONSTRAINT "ConversationTag_pkey" PRIMARY KEY ("conversationId","tagId")
);

CREATE INDEX "ConversationTag_tagId_idx" ON "ConversationTag"("tagId");
CREATE INDEX "Conversation_organizationId_priority_idx" ON "Conversation"("organizationId", "priority");
CREATE INDEX "Conversation_organizationId_snoozedUntil_idx" ON "Conversation"("organizationId", "snoozedUntil");
CREATE INDEX "Conversation_organizationId_lastMessageAt_idx" ON "Conversation"("organizationId", "lastMessageAt");
CREATE INDEX "ConversationMessage_conversationId_createdAt_idx" ON "ConversationMessage"("conversationId", "createdAt");

ALTER TABLE "ConversationTag" ADD CONSTRAINT "ConversationTag_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationTag" ADD CONSTRAINT "ConversationTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "Conversation"
SET "status" = CASE
    WHEN "status" = 'OPEN' AND ("assigneeId" IS NOT NULL OR "assignedTo" = 'TEAM') THEN 'IN_PROGRESS'
    WHEN "status" IN ('OPEN', 'WAITING') THEN 'NEW'
    WHEN "status" = 'CLOSED' THEN 'RESOLVED'
    ELSE "status"
END
WHERE "status" IN ('OPEN', 'WAITING', 'CLOSED');
