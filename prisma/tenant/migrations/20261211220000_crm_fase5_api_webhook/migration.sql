-- CRM Fase 5 (2026-12-11): API publik + webhook keluar.
-- ADITIF: 5 tabel baru; default MATI (tanpa API key = tanpa akses,
-- tanpa subscription = tanpa webhook). Key hanya SHA-256, secret
-- webhook hanya AES-256-GCM — plaintext tidak pernah disimpan.

CREATE TABLE "CrmApiKey" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "scopes" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "lastUsedIpHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CrmApiKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CrmApiKey_keyPrefix_key" ON "CrmApiKey"("keyPrefix");
CREATE INDEX "CrmApiKey_organizationId_createdAt_idx" ON "CrmApiKey"("organizationId", "createdAt");

CREATE TABLE "CrmApiAccessLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "apiKeyId" TEXT,
    "ipHash" TEXT,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "scope" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmApiAccessLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmApiAccessLog_organizationId_createdAt_idx" ON "CrmApiAccessLog"("organizationId", "createdAt");
CREATE INDEX "CrmApiAccessLog_apiKeyId_createdAt_idx" ON "CrmApiAccessLog"("apiKeyId", "createdAt");

CREATE TABLE "CrmApiIdempotency" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseStatus" INTEGER NOT NULL,
    "responseBody" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmApiIdempotency_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CrmApiIdempotency_apiKeyId_idempotencyKey_key" ON "CrmApiIdempotency"("apiKeyId", "idempotencyKey");
CREATE INDEX "CrmApiIdempotency_organizationId_createdAt_idx" ON "CrmApiIdempotency"("organizationId", "createdAt");
CREATE INDEX "CrmApiIdempotency_expiresAt_idx" ON "CrmApiIdempotency"("expiresAt");

CREATE TABLE "CrmWebhookSubscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "events" JSONB NOT NULL DEFAULT '[]',
    "secretEncrypted" TEXT NOT NULL,
    "secretPrefix" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "disabledAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CrmWebhookSubscription_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CrmWebhookSubscription_organizationId_isActive_idx" ON "CrmWebhookSubscription"("organizationId", "isActive");

CREATE TABLE "CrmWebhookDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastStatusCode" INTEGER,
    "lastError" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CrmWebhookDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CrmWebhookDelivery_subscriptionId_eventId_key" ON "CrmWebhookDelivery"("subscriptionId", "eventId");
CREATE INDEX "CrmWebhookDelivery_organizationId_createdAt_idx" ON "CrmWebhookDelivery"("organizationId", "createdAt");
CREATE INDEX "CrmWebhookDelivery_status_nextAttemptAt_idx" ON "CrmWebhookDelivery"("status", "nextAttemptAt");
