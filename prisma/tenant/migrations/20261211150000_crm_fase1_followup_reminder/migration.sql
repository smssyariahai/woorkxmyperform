-- Fase 1 CRM (pengembangan ala Twenty), milestone C, 2026-12-11:
-- FollowUp.remindedAt (klaim atomik pengingat jatuh tempo, anti-dobel)
-- + FollowUp.completedAt (waktu ditandai selesai). Keduanya nullable.
-- Status follow-up (PENDING/DONE/CANCELLED) dan kolom Deal
-- (value/expectedCloseAt/status) SUDAH ada — tidak ada kolom lain.
-- ADITIF: server lama yang masih berjalan tidak rusak.
ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "remindedAt" TIMESTAMP(3);
ALTER TABLE "FollowUp" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "FollowUp_status_scheduledAt_idx" ON "FollowUp"("status", "scheduledAt");
