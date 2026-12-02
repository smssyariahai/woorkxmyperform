-- Fase 1 Company Management 2.1: custom industry per-tenant.
-- Menambah SATU KOLOM nullable di Organization (industry = 'LAINNYA'
-- menyimpan nama ketikan user di customIndustryName). Tidak ada tabel
-- baru — jumlah tabel tenant tetap 140, EXPECTED_TABLE_COUNT tidak berubah.
-- Ditulis manual dari model di schema.prisma (divalidasi: `prisma
-- migrate diff` dari migrasi ini ke datamodel = kosong).

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "customIndustryName" TEXT;
