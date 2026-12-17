-- Fase 0 aplikasi native Android (2026-12-17): refresh token per perangkat
-- (hash saja, rotasi + deteksi reuse), device token FCM, kode sekali pakai
-- penukaran login Google mobile. Semua di master DB.
CREATE TABLE "MobileRefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tenantCode" TEXT,
    "organizationId" TEXT,
    "deviceName" TEXT,
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "familyExpiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MobileRefreshToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MobileRefreshToken_tokenHash_key" ON "MobileRefreshToken"("tokenHash");
CREATE INDEX "MobileRefreshToken_userId_idx" ON "MobileRefreshToken"("userId");
CREATE INDEX "MobileRefreshToken_familyId_idx" ON "MobileRefreshToken"("familyId");
CREATE INDEX "MobileRefreshToken_expiresAt_idx" ON "MobileRefreshToken"("expiresAt");

CREATE TABLE "MobileDeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantCode" TEXT,
    "organizationId" TEXT,
    "fcmToken" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'android',
    "deviceName" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MobileDeviceToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MobileDeviceToken_fcmToken_key" ON "MobileDeviceToken"("fcmToken");
CREATE INDEX "MobileDeviceToken_userId_idx" ON "MobileDeviceToken"("userId");
CREATE INDEX "MobileDeviceToken_organizationId_idx" ON "MobileDeviceToken"("organizationId");
CREATE INDEX "MobileDeviceToken_tenantCode_idx" ON "MobileDeviceToken"("tenantCode");

CREATE TABLE "MobileAuthCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantCode" TEXT,
    "organizationId" TEXT,
    "deviceName" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MobileAuthCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MobileAuthCode_codeHash_key" ON "MobileAuthCode"("codeHash");
CREATE INDEX "MobileAuthCode_expiresAt_idx" ON "MobileAuthCode"("expiresAt");
