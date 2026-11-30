-- Tambah jenis usaha ke Tenant (Phase 2 Master Admin / Tenant / Sidebar).
-- legalEntityType = bentuk badan usaha dari pendaftaran Jalur B
-- (PT / CV / Koperasi / Yayasan / Firma / Perseorangan / Lainnya).
-- businessType = turunan UMKM vs BADAN_USAHA ('Perseorangan' -> UMKM,
-- nilai lain -> BADAN_USAHA). Dipakai filter Jenis Usaha di /admin/tenants.
ALTER TABLE "Tenant" ADD COLUMN "legalEntityType" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "businessType" TEXT;
