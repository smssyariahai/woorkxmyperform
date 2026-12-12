-- Fase 2 Inbox (porting fitur Chatwoot), 2026-12-11 — outbound Facebook
-- + lampiran WhatsApp dua arah:
-- 1. Conversation.channelAccountId: akun channel asal percakapan (mis.
--    Halaman Facebook tertentu). PSID pelanggan terikat per Halaman,
--    jadi balasan keluar memakai token Page yang sama. NULL = data
--    lama/WA (outbound jatuh ke akun CONNECTED terakhir tipe itu).
-- 2. ConversationMessage.attachment{Name,Mime,Size,Path}: lampiran
--    gambar/dokumen WA masuk & keluar. File di uploads/inbox/<orgId>/,
--    path relatif dari uploads/inbox, nama file dibuat server.
-- ADITIF: semua kolom nullable — server lama yang berjalan tidak rusak.
ALTER TABLE "Conversation" ADD COLUMN "channelAccountId" TEXT;

ALTER TABLE "ConversationMessage" ADD COLUMN "attachmentName" TEXT;
ALTER TABLE "ConversationMessage" ADD COLUMN "attachmentMime" TEXT;
ALTER TABLE "ConversationMessage" ADD COLUMN "attachmentSize" INTEGER;
ALTER TABLE "ConversationMessage" ADD COLUMN "attachmentPath" TEXT;

CREATE INDEX "Conversation_channelAccountId_idx" ON "Conversation"("channelAccountId");
