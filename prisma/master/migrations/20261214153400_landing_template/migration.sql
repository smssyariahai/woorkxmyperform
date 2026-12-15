-- Template landing page woork.id (2026-12-14).
-- BillingSettings.landingTemplate menyimpan key registry
-- lib/marketing/landing-templates.ts. Default "klasik" agar landing
-- sebelumnya tetap tampil sampai Master menggantinya di /admin/pengaturan.
ALTER TABLE "BillingSettings" ADD COLUMN "landingTemplate" TEXT NOT NULL DEFAULT 'klasik';
