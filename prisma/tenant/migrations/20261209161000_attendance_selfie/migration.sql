-- Absensi selfie Fase 1 (2026-12-09): fondasi + toggle, TANPA enforcement.
-- - AttendanceSetting.requireSelfie BOOLEAN NOT NULL DEFAULT false:
--   wajibkan foto selfie saat check in/out via website (WA tidak terpengaruh).
-- - AttendanceRecord.checkInPhotoPath / checkOutPhotoPath TEXT nullable:
--   path RELATIF foto selfie (absensi/<file>), bukan URL.
-- HANYA tambah kolom — jumlah tabel tidak berubah, tidak ada data yang hilang.
ALTER TABLE "AttendanceSetting" ADD COLUMN "requireSelfie" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceRecord" ADD COLUMN "checkInPhotoPath" TEXT;
ALTER TABLE "AttendanceRecord" ADD COLUMN "checkOutPhotoPath" TEXT;
