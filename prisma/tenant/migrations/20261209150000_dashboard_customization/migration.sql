-- Kustomisasi Dashboard v2 Fase 1 (2026-12-09): dua kolom JSONB nullable di
-- Membership (per pengguna per kantor), mengikuti pola
-- favoriteModuleKeys (20261205110000 / 20261205113000).
-- - dashboardLayout: layout seksi aktif { presetId, sections: [{id, visible}] }.
--   NULL = belum diatur = preset "Seimbang" (semua seksi tampil, urutan default).
-- - dashboardPresets: preset KUSTOM milik pengguna (Fase 2) — dicadangkan
--   di Fase 1, belum dipakai kode mana pun.
-- HANYA tambah kolom — jumlah tabel tidak berubah, tidak ada data yang hilang.
ALTER TABLE "Membership" ADD COLUMN "dashboardLayout" JSONB;
ALTER TABLE "Membership" ADD COLUMN "dashboardPresets" JSONB;
