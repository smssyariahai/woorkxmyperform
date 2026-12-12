-- Fase 2 CRM (pengembangan CRM ala Twenty), 2026-12-11:
-- 1. CustomerAttachment: lampiran file per pelanggan. File di
--    uploads/crm/<organizationId>/<uuid>.<ext>; storagePath relatif
--    dan tidak pernah dikirim ke klien. uploads/ tidak ikut dump SQL.
-- 2. RecordFavorite: favorit record pribadi per user (fase ini hanya
--    recordType CUSTOMER yang diaktifkan), unik per user+record.
-- ADITIF: dua tabel baru — server lama tidak rusak.
CREATE TABLE "CustomerAttachment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerAttachment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomerAttachment_organizationId_customerId_idx" ON "CustomerAttachment"("organizationId", "customerId");
CREATE INDEX "CustomerAttachment_customerId_createdAt_idx" ON "CustomerAttachment"("customerId", "createdAt");

ALTER TABLE "CustomerAttachment" ADD CONSTRAINT "CustomerAttachment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RecordFavorite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordFavorite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RecordFavorite_organizationId_userId_recordType_recordId_key" ON "RecordFavorite"("organizationId", "userId", "recordType", "recordId");
CREATE INDEX "RecordFavorite_organizationId_userId_recordType_idx" ON "RecordFavorite"("organizationId", "userId", "recordType");
