-- Company Management 2.1 — Fase 1 (Smart Autocomplete + Master Data):
-- tabel master industri (132), jenis usaha (2) & bentuk badan usaha (24).
-- Ditulis dari `prisma migrate diff --script` (from-migrations ->
-- to-schema-datamodel, shadow DB woork_master_shadow). Migrasi ini
-- TIDAK men-seed data (seed: scripts/seed-company-master-data.ts).
-- Catatan penamaan: skema master TIDAK memakai @@map (0 pemakaian di
-- skema master maupun tenant), jadi nama tabel fisik = nama model
-- PascalCase (MasterIndustry dst.), bukan master_industries (§45 spec).

-- CreateTable
CREATE TABLE "MasterIndustry" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "searchKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MasterIndustry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MasterBusinessType" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MasterBusinessType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MasterBusinessEntityType" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MasterBusinessEntityType_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MasterIndustry_code_key" ON "MasterIndustry"("code");

-- CreateIndex
CREATE UNIQUE INDEX "MasterIndustry_slug_key" ON "MasterIndustry"("slug");

-- CreateIndex
CREATE INDEX "MasterIndustry_isActive_idx" ON "MasterIndustry"("isActive");

-- CreateIndex
CREATE INDEX "MasterIndustry_sortOrder_idx" ON "MasterIndustry"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "MasterBusinessType_code_key" ON "MasterBusinessType"("code");

-- CreateIndex
CREATE INDEX "MasterBusinessType_sortOrder_idx" ON "MasterBusinessType"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "MasterBusinessEntityType_code_key" ON "MasterBusinessEntityType"("code");

-- CreateIndex
CREATE INDEX "MasterBusinessEntityType_sortOrder_idx" ON "MasterBusinessEntityType"("sortOrder");

