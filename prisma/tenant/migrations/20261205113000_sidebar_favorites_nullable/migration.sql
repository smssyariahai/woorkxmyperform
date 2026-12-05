-- Modul Favorit Sidebar (koreksi, 2026-12-05): bedakan "belum pernah diatur"
-- (NULL -> sidebar menampilkan semua modul yang diizinkan, urutan default)
-- dari "sengaja dikosongkan" ([] -> modal mengingat pilihan kosong user).
-- Kolom dibuat nullable tanpa default; baris yang sudah ada tetap '[]'
-- (dibuat sebelum koreksi ini) — '[]' tetap valid: sidebar tampil default.
ALTER TABLE "Membership" ALTER COLUMN "favoriteModuleKeys" DROP NOT NULL;
ALTER TABLE "Membership" ALTER COLUMN "favoriteModuleKeys" DROP DEFAULT;
