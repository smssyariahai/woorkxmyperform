// Catatan bersama CRM + Inbox (Fase 1, 2026-12-11) — SATU model Note:
// - conversationId NULL   = catatan pelanggan (CRM, perilaku lama).
// - conversationId terisi = catatan internal di thread percakapan itu;
//   customerId tetap diisi dari percakapan sehingga catatan juga tampil
//   di detail pelanggan.
// Sengaja BUKAN ConversationMessage messageType=NOTE: jalur kirim
// WA/Meta/broadcast/dedup hanya menyentuh ConversationMessage, jadi
// catatan internal tidak mungkin terkirim ke pelanggan. UI catatan di
// thread adalah milestone B; di sini fondasi model + helper + API dasar.
//
// Client diterima sebagai parameter bertipe struktural minimal. Catatan:
// kolom conversationId hanya ada di skema TENANT — jalur catatan thread
// wajib memakai client tenant (route me-resolve dari ctx.tenantCode);
// jalur catatan pelanggan lama tetap jalan di proxy `prisma`.
import { resolveUsers, pickUser, type AssignmentClient } from './assignment';

export interface NoteRow {
  id: string;
  organizationId: string;
  customerId: string;
  // Opsional di tipe: baris dari client legacy tidak membawa kolom ini.
  conversationId?: string | null;
  authorId: string;
  body: string;
  createdAt: Date;
}

export type NoteWithAuthor = NoteRow & { author: { id: string; name: string } | null };

export interface NoteClient extends Pick<AssignmentClient, 'user'> {
  note: {
    create(args: {
      data: {
        organizationId: string;
        customerId: string;
        conversationId?: string | null;
        authorId: string;
        body: string;
      };
    }): Promise<NoteRow>;
    findMany(args: {
      where: { organizationId: string; customerId?: string; conversationId?: string };
      orderBy: { createdAt: 'desc' | 'asc' };
      take?: number;
    }): Promise<NoteRow[]>;
  };
  conversation: {
    findFirst(args: {
      where: { id: string; organizationId: string };
      select: { id: true; customerId: true };
    }): Promise<{ id: string; customerId: string } | null>;
  };
}

async function withAuthors(client: NoteClient, notes: NoteRow[]): Promise<NoteWithAuthor[]> {
  const resolved = await resolveUsers(client, notes.map((n) => n.authorId));
  return notes.map((n) => ({ ...n, author: pickUser(resolved, n.authorId) }));
}

/** Catatan pelanggan (CRM). Pemanggil memvalidasi pelanggan milik kantor. */
export async function createCustomerNote(
  client: NoteClient,
  args: { organizationId: string; customerId: string; authorId: string; authorName?: string; body: string },
): Promise<NoteWithAuthor> {
  // conversationId sengaja TIDAK dikirim: default NULL di tenant, dan
  // client legacy (proxy untuk organisasi lama) tidak mengenal kolomnya.
  const note = await client.note.create({
    data: {
      organizationId: args.organizationId,
      customerId: args.customerId,
      authorId: args.authorId,
      body: args.body.trim(),
    },
  });
  return {
    ...note,
    author: args.authorName
      ? { id: args.authorId, name: args.authorName }
      : pickUser(await resolveUsers(client, [args.authorId]), args.authorId),
  };
}

/**
 * Catatan internal di thread percakapan. Mengembalikan null bila
 * percakapan tidak ada / bukan milik kantor ini (pemanggil -> 404).
 * TIDAK membuat ConversationMessage dan TIDAK menyiarkan apa pun ke
 * pelanggan.
 */
export async function createConversationNote(
  client: NoteClient,
  args: { organizationId: string; conversationId: string; authorId: string; authorName?: string; body: string },
): Promise<NoteWithAuthor | null> {
  const conv = await client.conversation.findFirst({
    where: { id: args.conversationId, organizationId: args.organizationId },
    select: { id: true, customerId: true },
  });
  if (!conv) return null;
  const note = await client.note.create({
    data: {
      organizationId: args.organizationId,
      customerId: conv.customerId,
      conversationId: conv.id,
      authorId: args.authorId,
      body: args.body.trim(),
    },
  });
  return {
    ...note,
    author: args.authorName
      ? { id: args.authorId, name: args.authorName }
      : pickUser(await resolveUsers(client, [args.authorId]), args.authorId),
  };
}

/** Catatan pelanggan, terbaru dulu (termasuk yang berasal dari thread). */
export async function listCustomerNotes(
  client: NoteClient,
  organizationId: string,
  customerId: string,
): Promise<NoteWithAuthor[]> {
  const notes = await client.note.findMany({
    where: { organizationId, customerId },
    orderBy: { createdAt: 'desc' },
  });
  return withAuthors(client, notes);
}

/**
 * Catatan internal satu thread, urut waktu (siap disisipkan ke timeline
 * thread di milestone B). Null bila percakapan bukan milik kantor ini.
 */
export async function listConversationNotes(
  client: NoteClient,
  organizationId: string,
  conversationId: string,
): Promise<NoteWithAuthor[] | null> {
  const conv = await client.conversation.findFirst({
    where: { id: conversationId, organizationId },
    select: { id: true, customerId: true },
  });
  if (!conv) return null;
  const notes = await client.note.findMany({
    where: { organizationId, conversationId },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  return withAuthors(client, notes);
}
