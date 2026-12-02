-- Fase 1 rutinitas harian (workstation-first): assignment workstation per agent.
-- Ditulis MANUAL dari model AgentWorkstationAssignment di schema.prisma
-- (divalidasi: `prisma migrate diff` dari migrasi ini ke datamodel = kosong).
-- Posisi meja TIDAK diduplikat ke DB (workstationId kunci ke `deskForSeat`
-- di office3d-layout.ts). Satu agent ↔ satu workstation ditegakkan
-- @@unique(agentId) + @@unique([organizationId, workstationId]).

-- CreateTable
CREATE TABLE "AgentWorkstationAssignment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "departmentId" TEXT,
    "building" TEXT NOT NULL DEFAULT 'office',
    "floor" INTEGER NOT NULL,
    "room" TEXT NOT NULL,
    "workstationId" TEXT NOT NULL,
    "chairId" TEXT,
    "computerId" TEXT,
    "monitorId" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentWorkstationAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentWorkstationAssignment_agentId_key" ON "AgentWorkstationAssignment"("agentId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentWorkstationAssignment_organizationId_workstationId_key" ON "AgentWorkstationAssignment"("organizationId", "workstationId");

-- CreateIndex
CREATE INDEX "AgentWorkstationAssignment_organizationId_idx" ON "AgentWorkstationAssignment"("organizationId");

-- CreateIndex
CREATE INDEX "AgentWorkstationAssignment_departmentId_idx" ON "AgentWorkstationAssignment"("departmentId");

-- AddForeignKey
ALTER TABLE "AgentWorkstationAssignment" ADD CONSTRAINT "AgentWorkstationAssignment_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
