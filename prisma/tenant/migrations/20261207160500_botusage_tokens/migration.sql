-- Pencatatan token & estimasi biaya AI: kolom token di BotUsage
ALTER TABLE "BotUsage" ADD COLUMN "promptTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BotUsage" ADD COLUMN "completionTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BotUsage" ADD COLUMN "totalTokens" INTEGER NOT NULL DEFAULT 0;
