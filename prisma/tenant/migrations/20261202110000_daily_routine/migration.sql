-- Fase 2 rutinitas harian (daily routine engine): jadwal + perilaku
-- harian agent per kantor (AgentWorkSchedule), state aktivitas berjalan
-- (AgentActivityState) + riwayatnya (AgentActivityLog), dan kolom
-- leaderReason di BriefingSession (alasan pemilihan leader briefing).
-- Ditulis MANUAL dari model di schema.prisma (divalidasi: `prisma
-- migrate diff` dari migrasi ini ke datamodel = kosong).
--
-- Jadwal default §5 (sudah dikunci user 2026-12-02): kerja 08:10-12:00 &
-- 13:00-17:00, istirahat 12:00-13:00, briefing 08:00 (10 mnt), tidur
-- 22:00-06:00 di Residence, Senin-Jumat, Asia/Jakarta. Salat
-- kelompok/giliran SEQUENTIAL default 2 x 8 (saf musala hanya 9 posisi
-- untuk 16 peserta — audit Fase 0 §5.3).

-- CreateTable
CREATE TABLE "AgentWorkSchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workDays" JSONB NOT NULL DEFAULT '[1,2,3,4,5]',
    "workStart" TEXT NOT NULL DEFAULT '08:10',
    "workEnd" TEXT NOT NULL DEFAULT '17:00',
    "breakStart" TEXT NOT NULL DEFAULT '12:00',
    "breakEnd" TEXT NOT NULL DEFAULT '13:00',
    "briefingTime" TEXT NOT NULL DEFAULT '08:00',
    "briefingDurationMin" INTEGER NOT NULL DEFAULT 10,
    "sleepTime" TEXT NOT NULL DEFAULT '22:00',
    "wakeTime" TEXT NOT NULL DEFAULT '06:00',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    "workstationFirst" BOOLEAN NOT NULL DEFAULT true,
    "allowPersonalBreak" BOOLEAN NOT NULL DEFAULT true,
    "allowWaterBreak" BOOLEAN NOT NULL DEFAULT true,
    "allowRandomRecreationWorkHours" BOOLEAN NOT NULL DEFAULT false,
    "restroomPerDayMin" INTEGER NOT NULL DEFAULT 1,
    "restroomPerDayMax" INTEGER NOT NULL DEFAULT 3,
    "restroomDurationMin" INTEGER NOT NULL DEFAULT 2,
    "restroomDurationMax" INTEGER NOT NULL DEFAULT 5,
    "waterBreakDurationMin" INTEGER NOT NULL DEFAULT 1,
    "waterBreakDurationMax" INTEGER NOT NULL DEFAULT 3,
    "prayerGroupCount" INTEGER NOT NULL DEFAULT 2,
    "prayerGroupSize" INTEGER NOT NULL DEFAULT 8,
    "fridayPrayer" BOOLEAN NOT NULL DEFAULT false,
    "afterWorkResidenceRoutine" BOOLEAN NOT NULL DEFAULT true,
    "afterWorkRecreation" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentWorkSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentActivityState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "activity" TEXT NOT NULL,
    "room" TEXT,
    "roomPosition" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'routine',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentActivityState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentActivityLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "activity" TEXT NOT NULL,
    "room" TEXT,
    "roomPosition" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'routine',
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "AgentActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentWorkSchedule_organizationId_key" ON "AgentWorkSchedule"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentActivityState_agentId_key" ON "AgentActivityState"("agentId");

-- CreateIndex
CREATE INDEX "AgentActivityState_organizationId_idx" ON "AgentActivityState"("organizationId");

-- CreateIndex
CREATE INDEX "AgentActivityState_organizationId_activity_idx" ON "AgentActivityState"("organizationId", "activity");

-- CreateIndex
CREATE INDEX "AgentActivityLog_agentId_startedAt_idx" ON "AgentActivityLog"("agentId", "startedAt");

-- CreateIndex
CREATE INDEX "AgentActivityLog_organizationId_startedAt_idx" ON "AgentActivityLog"("organizationId", "startedAt");

-- AddForeignKey
ALTER TABLE "AgentActivityState" ADD CONSTRAINT "AgentActivityState_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentActivityLog" ADD CONSTRAINT "AgentActivityLog_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "BriefingSession" ADD COLUMN "leaderReason" TEXT;
