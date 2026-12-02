-- Fase 7 tambahan 2 (Company Management 2.1, 2026-12-02): field baru
-- Bagian 2 "Informasi Perusahaan" di pendaftaran Jalur B.
-- brandName + website + socialLinksJson (JSON array [{platform, url}])
-- disimpan di TenantRegistration agar approveRegistration bisa menyalinnya
-- ke Organization tenant via CompanyProfileSeed.
ALTER TABLE "TenantRegistration" ADD COLUMN "brandName" TEXT;
ALTER TABLE "TenantRegistration" ADD COLUMN "website" TEXT;
ALTER TABLE "TenantRegistration" ADD COLUMN "socialLinksJson" TEXT;
