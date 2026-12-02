-- Fase 1 Company Management 2.1: custom industry per-tenant (cermin
-- migrasi tenant 20261202120000_add_custom_industry_name — skema utama
-- hanya dipakai sebagai TIPE statis proxy `prisma`; kolom ini hidup di
-- database tenant, bukan di database legacy. File migrasi ini dibuat
-- agar skema utama tetap konsisten; JANGAN deploy ke database legacy
-- tanpa keputusan terpisah.
-- Menambah SATU KOLOM nullable di Organization. Tidak ada tabel baru.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "customIndustryName" TEXT;
