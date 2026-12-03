-- Company Management 2.1 — Fase 9 (lanjutan keputusan 9 Fase 8):
-- penegakan duplikat DocumentRequirement di level DB.
--
-- `@@unique (businessType, entityTypeCode, docType)` di schema Prisma
-- TIDAK menangkap duplikat bila entityTypeCode NULL (Postgres menganggap
-- NULL berbeda satu sama lain). Indeks ini memakai NULLS NOT DISTINCT
-- sehingga (UMKM, NULL, KTP) hanya boleh ada satu baris.
--
-- Prisma TIDAK mendukung NULLS NOT DISTINCT secara deklaratif, jadi indeks
-- ini dibuat sebagai indeks TAMBAHAN (nama berbeda dari indeks unik
-- Prisma `DocumentRequirement_businessType_entityTypeCode_docType_key`,
-- yang DIBIARKAN apa adanya) — jangan hapus indeks ini lewat
-- `migrate diff` tanpa menggantinya; drift yang disengaja ini dicatat
-- di komentar schema (model DocumentRequirement).
CREATE UNIQUE INDEX "DocumentRequirement_businessType_entityTypeCode_docType_nulls_not_distinct"
  ON "DocumentRequirement" ("businessType", "entityTypeCode", "docType") NULLS NOT DISTINCT;
