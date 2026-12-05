-- Modul Favorit Sidebar (2026-12-05): array terurut kunci modul favorit
-- per Membership (pengguna + kantor). JSONB, default [] = belum diatur
-- (sidebar menampilkan semua modul yang diizinkan dalam urutan default).
-- HANYA tambah kolom — jumlah tabel tidak berubah, tidak ada data yang hilang.
ALTER TABLE "Membership" ADD COLUMN "favoriteModuleKeys" JSONB NOT NULL DEFAULT '[]';
