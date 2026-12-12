-- Fase 3 Inbox (porting Chatwoot), 2026-12-11:
-- 1. Department.isInboxTeam: tim inbox memakai Department/Membership.
-- 2. Conversation.assignedTeamId + assignmentSource (AUTO/MANUAL/TEAM/AUTOMATION).
-- 3. InboxSettings: auto-assign round-robin (cursor persisten) + toggle AI FB/IG (default MATI).
-- 4. InboxAgentAvailability: toggle menerima assignment + kapasitas (presence online tidak ada).
-- 5. InboxAutomationRule + InboxAutomationLog: aturan otomasi + log eksekusi.
-- ADITIF: server lama tidak rusak, perilaku tenant lama tidak berubah.
ALTER TABLE "Department" ADD COLUMN "isInboxTeam" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Conversation" ADD COLUMN "assignedTeamId" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "assignmentSource" TEXT;
CREATE INDEX "Conversation_organizationId_assignedTeamId_idx" ON "Conversation"("organizationId", "assignedTeamId");
CREATE INDEX "Conversation_organizationId_assigneeId_status_idx" ON "Conversation"("organizationId", "assigneeId", "status");
ALTER TABLE "InboxSettings" ADD COLUMN "autoAssignEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InboxSettings" ADD COLUMN "autoAssignTeamId" TEXT;
ALTER TABLE "InboxSettings" ADD COLUMN "autoAssignPoolUserIds" JSONB;
ALTER TABLE "InboxSettings" ADD COLUMN "autoAssignFallback" TEXT NOT NULL DEFAULT 'WOO';
ALTER TABLE "InboxSettings" ADD COLUMN "autoAssignCursor" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InboxSettings" ADD COLUMN "aiFacebookEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InboxSettings" ADD COLUMN "aiInstagramEnabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "InboxAgentAvailability" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accepting" BOOLEAN NOT NULL DEFAULT true,
    "maxActive" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InboxAgentAvailability_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InboxAgentAvailability_organizationId_userId_key" ON "InboxAgentAvailability"("organizationId", "userId");
CREATE INDEX "InboxAgentAvailability_organizationId_idx" ON "InboxAgentAvailability"("organizationId");
CREATE TABLE "InboxAutomationRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "triggerType" TEXT NOT NULL,
    "triggerValue" TEXT NOT NULL,
    "conditionChannel" TEXT,
    "conditionStatus" TEXT,
    "conditionTagName" TEXT,
    "actions" JSONB NOT NULL,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 60,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InboxAutomationRule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InboxAutomationRule_organizationId_isActive_priority_idx" ON "InboxAutomationRule"("organizationId", "isActive", "priority");
CREATE TABLE "InboxAutomationLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ruleId" TEXT,
    "conversationId" TEXT NOT NULL,
    "triggerType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "eventKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InboxAutomationLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InboxAutomationLog_organizationId_createdAt_idx" ON "InboxAutomationLog"("organizationId", "createdAt");
CREATE INDEX "InboxAutomationLog_conversationId_createdAt_idx" ON "InboxAutomationLog"("conversationId", "createdAt");
CREATE INDEX "InboxAutomationLog_ruleId_eventKey_idx" ON "InboxAutomationLog"("ruleId", "eventKey");
