-- Fase 3 CRM (pengembangan CRM ala Twenty), 2026-12-11:
-- 1. Company + Customer.companyId; backfill dari teks Customer.company
--    dengan normalisasi konservatif (trim, rapatkan spasi, lowercase)
--    — nama sama persis setelah normalisasi digabung, nama mirip
--    ambigu TIDAK digabung. Teks asal dipertahankan (audit/kompat).
-- 2. CustomerCustomFieldDef + CustomerCustomValue (JSON bertipe).
-- 3. CustomerImportBatch (idempotensi impor CSV) + CustomerMergeLog.
-- 4. Identitas Meta keluar dari phone: phone 'meta:<id>' ->
--    channelIdentity=<id>, channelIdentityType dari source
--    (FACEBOOK/INSTAGRAM, selain itu FACEBOOK), phone=NULL.
-- 5. phoneNormalized/emailNormalized + indeks lookup terindeks.
--    Indeks UNIK parsial TIDAK di sini: dipasang apply script hanya
--    bila audit duplikat per tenant bersih (data produksi PC bisa
--    punya duplikat sah yang menunggu merge UI — migrasi tidak
--    boleh gagal / menghapus data user).
-- ADITIF terhadap server lama kecuali phone meta: menjadi NULL —
-- kode lama outbound membaca phone 'meta:'; deploy kode Fase 3
-- bersamaan dengan migrasi ini (outbound baru membaca
-- channelIdentity dengan fallback meta: untuk baris belum termigrasi).
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "industry" TEXT,
    "website" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Company_organizationId_normalizedName_key" ON "Company"("organizationId", "normalizedName");
CREATE INDEX "Company_organizationId_idx" ON "Company"("organizationId");

CREATE TABLE "CustomerCustomFieldDef" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "options" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerCustomFieldDef_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CustomerCustomFieldDef_organizationId_key_key" ON "CustomerCustomFieldDef"("organizationId", "key");
CREATE INDEX "CustomerCustomFieldDef_organizationId_isActive_sortOrder_idx" ON "CustomerCustomFieldDef"("organizationId", "isActive", "sortOrder");

CREATE TABLE "CustomerCustomValue" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fieldDefId" TEXT NOT NULL,
    "value" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerCustomValue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CustomerCustomValue_customerId_fieldDefId_key" ON "CustomerCustomValue"("customerId", "fieldDefId");
CREATE INDEX "CustomerCustomValue_organizationId_customerId_idx" ON "CustomerCustomValue"("organizationId", "customerId");
CREATE INDEX "CustomerCustomValue_fieldDefId_idx" ON "CustomerCustomValue"("fieldDefId");

CREATE TABLE "CustomerImportBatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerImportBatch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CustomerImportBatch_organizationId_idempotencyKey_key" ON "CustomerImportBatch"("organizationId", "idempotencyKey");
CREATE INDEX "CustomerImportBatch_organizationId_createdAt_idx" ON "CustomerImportBatch"("organizationId", "createdAt");

CREATE TABLE "CustomerMergeLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "survivorId" TEXT NOT NULL,
    "mergedCustomerId" TEXT NOT NULL,
    "mergedName" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMergeLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CustomerMergeLog_organizationId_createdAt_idx" ON "CustomerMergeLog"("organizationId", "createdAt");
CREATE INDEX "CustomerMergeLog_survivorId_idx" ON "CustomerMergeLog"("survivorId");

ALTER TABLE "Customer" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Customer" ADD COLUMN "channelIdentity" TEXT;
ALTER TABLE "Customer" ADD COLUMN "channelIdentityType" TEXT;
ALTER TABLE "Customer" ADD COLUMN "phoneNormalized" TEXT;
ALTER TABLE "Customer" ADD COLUMN "emailNormalized" TEXT;

ALTER TABLE "Customer" ADD CONSTRAINT "Customer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerCustomValue" ADD CONSTRAINT "CustomerCustomValue_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerCustomValue" ADD CONSTRAINT "CustomerCustomValue_fieldDefId_fkey" FOREIGN KEY ("fieldDefId") REFERENCES "CustomerCustomFieldDef"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Customer_companyId_idx" ON "Customer"("companyId");
CREATE INDEX "Customer_organizationId_phoneNormalized_idx" ON "Customer"("organizationId", "phoneNormalized");
CREATE INDEX "Customer_organizationId_emailNormalized_idx" ON "Customer"("organizationId", "emailNormalized");
CREATE INDEX "Customer_organizationId_channelIdentityType_channelIdentity_idx" ON "Customer"("organizationId", "channelIdentityType", "channelIdentity");
CREATE INDEX "Customer_organizationId_waLid_idx" ON "Customer"("organizationId", "waLid");

-- Backfill Company dari teks (id deterministik md5 org+normalized
-- agar migrasi ulang/idempotent aman; nama tampil = varian pertama
-- menurut createdAt).
INSERT INTO "Company" ("id", "organizationId", "name", "normalizedName", "createdAt", "updatedAt")
SELECT 'cmp_' || md5("organizationId" || ':' || norm), "organizationId",
       (array_agg(trimmed ORDER BY "createdAt", "id"))[1], norm, NOW(), NOW()
FROM (
  SELECT "organizationId", "id", "createdAt",
         regexp_replace(trim("company"), '\s+', ' ', 'g') AS trimmed,
         lower(regexp_replace(trim("company"), '\s+', ' ', 'g')) AS norm
  FROM "Customer"
  WHERE "company" IS NOT NULL AND trim("company") <> ''
) s
GROUP BY "organizationId", norm
ON CONFLICT ("organizationId", "normalizedName") DO NOTHING;

UPDATE "Customer" c SET "companyId" = co."id"
FROM "Company" co
WHERE co."organizationId" = c."organizationId"
  AND c."company" IS NOT NULL AND trim(c."company") <> ''
  AND co."normalizedName" = lower(regexp_replace(trim(c."company"), '\s+', ' ', 'g'))
  AND c."companyId" IS NULL;

-- Identitas Meta keluar dari phone.
UPDATE "Customer" SET
  "channelIdentity" = substr("phone", 6),
  "channelIdentityType" = CASE WHEN upper(coalesce("source", '')) = 'INSTAGRAM' THEN 'INSTAGRAM' ELSE 'FACEBOOK' END,
  "phone" = NULL
WHERE "phone" ILIKE 'meta:%' AND length("phone") > 5;

-- Kolom ternormalisasi (aturan sama lib/crm/duplicates.ts).
UPDATE "Customer" SET "phoneNormalized" =
  CASE
    WHEN "phone" IS NULL OR "phone" ILIKE 'meta:%' THEN NULL
    WHEN length(regexp_replace("phone", '\D', '', 'g')) < 9 THEN NULL
    WHEN regexp_replace("phone", '\D', '', 'g') LIKE '62%'
      THEN '0' || substr(regexp_replace("phone", '\D', '', 'g'), 3)
    WHEN regexp_replace("phone", '\D', '', 'g') LIKE '8%'
      THEN '0' || regexp_replace("phone", '\D', '', 'g')
    WHEN regexp_replace("phone", '\D', '', 'g') LIKE '0%'
         AND length(regexp_replace("phone", '\D', '', 'g')) BETWEEN 9 AND 15
      THEN regexp_replace("phone", '\D', '', 'g')
    ELSE NULL
  END
WHERE "phoneNormalized" IS NULL;

-- Normalisasi hasil konversi 62/8 juga harus 9-15 digit; di luar itu NULL.
UPDATE "Customer" SET "phoneNormalized" = NULL
WHERE "phoneNormalized" IS NOT NULL
  AND ("phoneNormalized" NOT LIKE '0%' OR length("phoneNormalized") NOT BETWEEN 9 AND 15);

UPDATE "Customer" SET "emailNormalized" = lower(trim("email"))
WHERE "email" IS NOT NULL AND position('@' IN "email") > 0 AND "emailNormalized" IS NULL;
