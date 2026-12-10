-- Alur delegasi tugas berjenjang Fase 1 (2026-12-10): rantai induk↔subtask
-- + jejak penyerahan hasil + kepala divisi per divisi.
-- - AgentTask.parentTaskId TEXT nullable: self-FK ke AgentTask(id),
--   ON DELETE SET NULL — hapus induk => subtask naik jadi tugas mandiri.
-- - AgentTask.assignedByAgentId TEXT nullable: agent pemberi tugas
--   (tanpa FK — agent bisa dihapus tanpa memutus jejak tugas).
-- - AgentTask.deliveredAt TIMESTAMP(3) nullable + deliveredToAgentId TEXT
--   nullable: jejak penyerahan hasil ke atasan (konfirmasi atasan Fase 2).
-- - Department.headAgentId TEXT nullable: agent kepala divisi (tanpa FK —
--   hindari siklus Department↔Agent; validasi di lapisan aplikasi).
-- - Index (organizationId, parentTaskId) untuk daftar subtask per induk;
--   index (organizationId, headAgentId) untuk cari divisi per kepala.
-- HANYA tambah kolom + FK + index — jumlah tabel tidak berubah,
-- semua nilai awal NULL; tidak ada data yang hilang.
ALTER TABLE "AgentTask" ADD COLUMN "parentTaskId" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "assignedByAgentId" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "deliveredAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "deliveredToAgentId" TEXT;
ALTER TABLE "Department" ADD COLUMN "headAgentId" TEXT;
CREATE INDEX "AgentTask_organizationId_parentTaskId_idx" ON "AgentTask"("organizationId", "parentTaskId");
CREATE INDEX "Department_organizationId_headAgentId_idx" ON "Department"("organizationId", "headAgentId");
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_parentTaskId_fkey" FOREIGN KEY ("parentTaskId") REFERENCES "AgentTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
