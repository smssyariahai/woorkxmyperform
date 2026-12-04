-- Pembayaran QRIS via SayaBayar (2026-12-04).
-- BillingSettings: toggle qrisEnabled (default OFF) + API key SayaBayar
-- (nullable; diisi Master lewat /admin/pengaturan, tidak pernah
-- dikembalikan ke client).
-- SubscriptionInvoice: tautan invoice SayaBayar (id, payment_url, status
-- mentah, nominal yang dikembalikan SayaBayar bila ada).
ALTER TABLE "BillingSettings" ADD COLUMN "qrisEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BillingSettings" ADD COLUMN "sayaBayarApiKey" TEXT;
ALTER TABLE "SubscriptionInvoice" ADD COLUMN "sayaBayarInvoiceId" TEXT;
ALTER TABLE "SubscriptionInvoice" ADD COLUMN "sayaBayarPaymentUrl" TEXT;
ALTER TABLE "SubscriptionInvoice" ADD COLUMN "sayaBayarStatus" TEXT;
ALTER TABLE "SubscriptionInvoice" ADD COLUMN "sayaBayarAmount" INTEGER;
