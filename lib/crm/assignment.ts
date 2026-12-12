// Pola assignment/owner bersama Inbox + CRM (Fase 1, 2026-12-11):
// satu cara mendaftar anggota kantor yang bisa di-assign (agen percakapan,
// pemilik pelanggan, penanggung jawab follow-up) dan satu cara me-resolve
// nama dari id. Client tenant TIDAK punya relasi User (Lapisan F) — nama
// selalu diambil dari mirror User, keanggotaan dari Membership.
//
// Dipakai sekarang oleh pemilih pemilik di form pelanggan + resolusi nama
// owner/penulis catatan/assignee; milestone B (assign percakapan ke agen
// tertentu) dan C (pemilih owner penuh) tinggal memakai pola yang sama.
//
// Client diterima sebagai parameter bertipe struktural minimal agar jalan
// di atas proxy `prisma` (lib/db.ts) maupun client tenant langsung.

export interface AssignableMember {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  role: string | null;
}

export interface ResolvedUser {
  id: string;
  name: string;
  email: string;
}

export interface AssignmentClient {
  membership: {
    findMany(args: {
      where: { organizationId: string; status: string };
      include: { role: { select: { name: true } } };
      orderBy: { joinedAt: 'asc' };
    }): Promise<Array<{ userId: string; role: { name: string } | null }>>;
    findFirst(args: {
      where: { organizationId: string; userId: string; status: string };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
  user: {
    findMany(args: {
      where: { id: { in: string[] }; status?: string };
      select: { id: true; name: true; email: true; avatar: true };
    }): Promise<Array<{ id: string; name: string; email: string; avatar: string | null }>>;
  };
}

/**
 * Anggota kantor yang bisa di-assign: Membership ACTIVE + mirror User
 * ACTIVE. Urut nama agar pemilih di UI stabil.
 */
export async function listAssignableMembers(
  client: AssignmentClient,
  organizationId: string,
): Promise<AssignableMember[]> {
  const memberships = await client.membership.findMany({
    where: { organizationId, status: 'ACTIVE' },
    include: { role: { select: { name: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  if (memberships.length === 0) return [];
  const users = await client.user.findMany({
    where: { id: { in: memberships.map((m) => m.userId) }, status: 'ACTIVE' },
    select: { id: true, name: true, email: true, avatar: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return memberships
    .flatMap((m) => {
      const u = byId.get(m.userId);
      if (!u) return [];
      return [
        {
          id: u.id,
          name: u.name,
          email: u.email,
          avatar: u.avatar ?? null,
          role: m.role?.name ?? null,
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

/** Apakah user ini anggota aktif kantor (boleh jadi owner/assignee)? */
export async function isAssignableMember(
  client: AssignmentClient,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const membership = await client.membership.findFirst({
    where: { organizationId, userId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!membership) return false;
  const users = await client.user.findMany({
    where: { id: { in: [userId] }, status: 'ACTIVE' },
    select: { id: true, name: true, email: true, avatar: true },
  });
  return users.length > 0;
}

/**
 * Resolve nama dari sekumpulan id (ownerId/assigneeId/authorId/…) dalam
 * SATU query mirror User. Id kosong/null/duplikat dibersihkan; id yang
 * tidak ditemukan tidak masuk map (pemanggil menampilkan fallback).
 */
export async function resolveUsers(
  client: Pick<AssignmentClient, 'user'>,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, ResolvedUser>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (unique.length === 0) return new Map();
  const users = await client.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true, email: true, avatar: true },
  });
  return new Map(users.map((u) => [u.id, { id: u.id, name: u.name, email: u.email }]));
}

/** Bentuk {id,name} untuk satu id dari hasil resolveUsers, atau null. */
export function pickUser(
  resolved: Map<string, ResolvedUser>,
  id: string | null | undefined,
): { id: string; name: string } | null {
  if (!id) return null;
  const u = resolved.get(id);
  return u ? { id: u.id, name: u.name } : null;
}
