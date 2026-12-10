-- Hierarki agent Fase 1 (2026-12-10): atasan langsung per agent.
-- - Agent.reportsToId TEXT nullable: self-relation ke Agent(id),
--   ON DELETE SET NULL — hapus atasan => anak-anak naik jadi root
--   (reportsToId NULL). Tanpa atasan = root; 5 agent bawaan tetap NULL.
-- - Index komposit (organizationId, reportsToId) untuk query anak per org.
-- HANYA tambah kolom + FK + index — jumlah tabel tidak berubah,
-- tidak ada data yang hilang; semua reportsToId awal NULL.
ALTER TABLE "Agent" ADD COLUMN "reportsToId" TEXT;
CREATE INDEX "Agent_organizationId_reportsToId_idx" ON "Agent"("organizationId", "reportsToId");
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_reportsToId_fkey" FOREIGN KEY ("reportsToId") REFERENCES "Agent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
