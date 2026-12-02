-- Fase 7 tambahan 2 (Company Management 2.1, 2026-12-02): field baru
-- Bagian 2 "Informasi Perusahaan" di Organization tenant.
-- website SUDAH ADA (dipakai sekarang); brandName + socialLinks (JSON
-- array [{platform, url}]) baru. Jumlah tabel TIDAK berubah.
ALTER TABLE "Organization" ADD COLUMN "brandName" TEXT;
ALTER TABLE "Organization" ADD COLUMN "socialLinks" TEXT;
