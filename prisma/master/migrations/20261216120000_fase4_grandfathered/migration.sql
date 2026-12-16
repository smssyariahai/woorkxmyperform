-- Fase 4 audit 2026-12-16 — K-29: flag grandfathered EKSPLISIT.
-- Sebelumnya moduleKeys kosong / baris master hilang / error baca
-- master semuanya berarti "semua modul aktif" (fail-open). Kini hanya
-- tenant yang ditandai grandfathered yang mempertahankan perilaku
-- lama; tenant lain fail-closed.
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "grandfathered" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: langganan yang SUDAH ADA saat migrasi ini dengan
-- moduleKeys kosong adalah tenant lama grandfathered (terverifikasi
-- staging 2026-12-16: tenant aktif nyata moduleKeys=[]). Langganan
-- baru sesudah migrasi default false — paket kosong berarti tertutup.
UPDATE "Subscription" SET "grandfathered" = true
WHERE "grandfathered" = false AND COALESCE(array_length("moduleKeys", 1), 0) = 0;
