-- Inbox Fase 5 (2026-12-11): live chat widget website + pre-chat form.
-- ADITIF: 3 tabel baru; widget default MATI, tenant lama tidak berubah.
-- Token sesi pengunjung hanya disimpan sebagai SHA-256 (tokenHash).

CREATE TABLE "WebsiteWidgetSettings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL DEFAULT 'Chat dengan kami',
    "greeting" TEXT NOT NULL DEFAULT 'Halo! Ada yang bisa kami bantu?',
    "color" TEXT NOT NULL DEFAULT '#0F2A4A',
    "position" TEXT NOT NULL DEFAULT 'right',
    "nameMode" TEXT NOT NULL DEFAULT 'REQUIRED',
    "phoneMode" TEXT NOT NULL DEFAULT 'OPTIONAL',
    "emailMode" TEXT NOT NULL DEFAULT 'OPTIONAL',
    "privacyText" TEXT,
    "offlineMessage" TEXT,
    "allowedOrigins" JSONB NOT NULL DEFAULT '[]',
    "showOnWebsiteSite" BOOLEAN NOT NULL DEFAULT true,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebsiteWidgetSettings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WebsiteWidgetSettings_organizationId_key" ON "WebsiteWidgetSettings"("organizationId");

CREATE TABLE "WebsiteVisitorSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "origin" TEXT,
    "ipHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebsiteVisitorSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WebsiteVisitorSession_tokenHash_key" ON "WebsiteVisitorSession"("tokenHash");
CREATE INDEX "WebsiteVisitorSession_organizationId_createdAt_idx" ON "WebsiteVisitorSession"("organizationId", "createdAt");
CREATE INDEX "WebsiteVisitorSession_conversationId_idx" ON "WebsiteVisitorSession"("conversationId");
CREATE INDEX "WebsiteVisitorSession_organizationId_ipHash_createdAt_idx" ON "WebsiteVisitorSession"("organizationId", "ipHash", "createdAt");
CREATE INDEX "WebsiteVisitorSession_expiresAt_idx" ON "WebsiteVisitorSession"("expiresAt");

CREATE TABLE "WebsiteWidgetAbuseLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "kind" TEXT NOT NULL,
    "ipHash" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebsiteWidgetAbuseLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WebsiteWidgetAbuseLog_organizationId_createdAt_idx" ON "WebsiteWidgetAbuseLog"("organizationId", "createdAt");
CREATE INDEX "WebsiteWidgetAbuseLog_createdAt_idx" ON "WebsiteWidgetAbuseLog"("createdAt");
