-- Website Builder 2.0 (Fase 1, Langkah 2): model kanonis website tenant.
-- Ditulis dari `prisma migrate diff --script` (divalidasi: diff ulang
-- setelah migrasi ini = kosong).
-- DESAIN: WebsiteDocument.content menyimpan data Puck ({root, content,
-- zones}) — satu dokumen per halaman; TIDAK ada tabel WebsiteSection
-- terpisah karena section hidup di dalam array content Puck.
-- CreateTable
CREATE TABLE "WebsiteSite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "websiteTitle" TEXT,
    "websiteTheme" JSONB NOT NULL DEFAULT '{}',
    "customDomain" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "activePublicationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsitePage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isHomepage" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsitePage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteDocument" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteMedia" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "altText" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteRevision" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdBy" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsitePublication" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "publishedBy" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsitePublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenantWebsiteTemplate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT '',
    "definition" JSONB NOT NULL,
    "thumbnailUrl" TEXT,
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "sourceTemplateId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantWebsiteTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteTemplateQuota" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "quotaLimit" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteTemplateQuota_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteSite_organizationId_key" ON "WebsiteSite"("organizationId");

-- CreateIndex
CREATE INDEX "WebsitePage_siteId_idx" ON "WebsitePage"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "WebsitePage_siteId_slug_key" ON "WebsitePage"("siteId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteDocument_pageId_key" ON "WebsiteDocument"("pageId");

-- CreateIndex
CREATE INDEX "WebsiteMedia_organizationId_idx" ON "WebsiteMedia"("organizationId");

-- CreateIndex
CREATE INDEX "WebsiteRevision_pageId_idx" ON "WebsiteRevision"("pageId");

-- CreateIndex
CREATE INDEX "WebsitePublication_siteId_idx" ON "WebsitePublication"("siteId");

-- CreateIndex
CREATE INDEX "TenantWebsiteTemplate_organizationId_idx" ON "TenantWebsiteTemplate"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteTemplateQuota_organizationId_key" ON "WebsiteTemplateQuota"("organizationId");

