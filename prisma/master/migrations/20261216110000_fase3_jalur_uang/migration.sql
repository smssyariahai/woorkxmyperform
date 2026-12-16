-- Fase 3 audit 2026-12-16 — jalur uang (B-1/B-4/B-5/B-8).
-- B-4: klaim pembuatan QRIS per invoice + catatan semua attempt SayaBayar.
ALTER TABLE "SubscriptionInvoice" ADD COLUMN IF NOT EXISTS "qrisClaimAt" TIMESTAMP(3);
ALTER TABLE "SubscriptionInvoice" ADD COLUMN IF NOT EXISTS "qrisClaimToken" TEXT;

CREATE TABLE IF NOT EXISTS "QrisPaymentAttempt" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sayaBayarInvoiceId" TEXT NOT NULL,
    "paymentUrl" TEXT,
    "status" TEXT,
    "amount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "QrisPaymentAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "QrisPaymentAttempt_sayaBayarInvoiceId_key" ON "QrisPaymentAttempt"("sayaBayarInvoiceId");
CREATE INDEX IF NOT EXISTS "QrisPaymentAttempt_invoiceId_idx" ON "QrisPaymentAttempt"("invoiceId");
CREATE INDEX IF NOT EXISTS "QrisPaymentAttempt_tenantId_idx" ON "QrisPaymentAttempt"("tenantId");

-- Backfill attempt dari kolom lama supaya QR yang sudah terbit tetap
-- bisa direkonsiliasi lewat tabel attempt.
INSERT INTO "QrisPaymentAttempt" ("id", "invoiceId", "tenantId", "sayaBayarInvoiceId", "paymentUrl", "status", "amount", "createdAt", "updatedAt")
SELECT 'qpa_' || md5("id" || "sayaBayarInvoiceId"), "id", "tenantId", "sayaBayarInvoiceId", "sayaBayarPaymentUrl", "sayaBayarStatus", "sayaBayarAmount", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "SubscriptionInvoice"
WHERE "sayaBayarInvoiceId" IS NOT NULL
ON CONFLICT ("sayaBayarInvoiceId") DO NOTHING;

-- B-5: job membuka modul pasca-pembayaran (retry + penanda monitoring).
CREATE TABLE IF NOT EXISTS "PaymentUnlockJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "kind" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextRetryAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentUnlockJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentUnlockJob_invoiceId_kind_key" ON "PaymentUnlockJob"("invoiceId", "kind");
CREATE INDEX IF NOT EXISTS "PaymentUnlockJob_status_nextRetryAt_idx" ON "PaymentUnlockJob"("status", "nextRetryAt");
CREATE INDEX IF NOT EXISTS "PaymentUnlockJob_tenantId_idx" ON "PaymentUnlockJob"("tenantId");

-- B-1: satu settlement manual per invoice.
CREATE UNIQUE INDEX IF NOT EXISTS "ManualSettlement_invoiceId_key" ON "ManualSettlement"("invoiceId");
DROP INDEX IF EXISTS "ManualSettlement_invoiceId_idx";

-- B-8: satu invoice RENEWAL aktif per periode + satu FIRST belum dibayar.
-- (Kedaluwarsa/Dibatalkan tidak menghalangi penerbitan ulang.)
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionInvoice_renewal_period_active_key"
  ON "SubscriptionInvoice"("subscriptionId", "periodEnd")
  WHERE "purpose" = 'RENEWAL' AND "status" IN ('Belum Dibayar', 'Lunas');
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionInvoice_first_unpaid_key"
  ON "SubscriptionInvoice"("subscriptionId")
  WHERE "purpose" = 'FIRST' AND "status" = 'Belum Dibayar';
CREATE INDEX IF NOT EXISTS "SubscriptionInvoice_subscriptionId_periodEnd_idx"
  ON "SubscriptionInvoice"("subscriptionId", "periodEnd");
