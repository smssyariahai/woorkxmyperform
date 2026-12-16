-- Fase 3 audit B-13: index trigram pencarian isi pesan inbox
-- (contains insensitive tidak lagi full scan ConversationMessage).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS "ConversationMessage_body_trgm_idx"
  ON "ConversationMessage" USING gin ("body" gin_trgm_ops);
