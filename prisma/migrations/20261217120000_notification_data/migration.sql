-- Fase 0 aplikasi native (2026-12-17): payload deep-link notifikasi.
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "data" JSONB;
