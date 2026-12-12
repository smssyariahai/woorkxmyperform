-- Fase 1 CRM milestone C, 2026-12-11 (cermin migrasi tenant
-- 20261211150000_crm_fase1_followup_reminder untuk DB legacy):
-- FollowUp.remindedAt + completedAt, nullable/aditif.
ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "remindedAt" TIMESTAMP(3);
ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "FollowUp_status_scheduledAt_idx" ON "FollowUp"("status", "scheduledAt");
