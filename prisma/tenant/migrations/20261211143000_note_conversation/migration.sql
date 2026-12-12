-- Fondasi bersama Fase 1 Inbox (Chatwoot) + CRM (Twenty), 2026-12-11:
-- satukan model catatan. Note.conversationId TEXT nullable: NULL =
-- catatan pelanggan CRM (data lama utuh), terisi = catatan internal
-- thread percakapan. FK ON DELETE SET NULL — hapus percakapan tidak
-- menghapus catatan, ia kembali jadi catatan pelanggan biasa.
-- HANYA tambah kolom + FK + index — jumlah tabel tidak berubah,
-- semua nilai awal NULL; tidak ada data yang hilang/diubah.
ALTER TABLE "Note" ADD COLUMN "conversationId" TEXT;
CREATE INDEX "Note_conversationId_idx" ON "Note"("conversationId");
CREATE INDEX "Note_organizationId_customerId_idx" ON "Note"("organizationId", "customerId");
ALTER TABLE "Note" ADD CONSTRAINT "Note_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
