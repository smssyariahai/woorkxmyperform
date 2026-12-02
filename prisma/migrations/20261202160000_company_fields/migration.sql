-- Fase 7 tambahan 2 (Company Management 2.1, 2026-12-02): paritas legacy
-- untuk Organization.brandName + socialLinks (cermin skema tenant).
-- website SUDAH ADA. Belum diterapkan ke DB legacy (pola Fase 5/7).
ALTER TABLE "Organization" ADD COLUMN "brandName" TEXT;
ALTER TABLE "Organization" ADD COLUMN "socialLinks" TEXT;
