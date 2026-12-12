// Favorit record pribadi (Fase 2 CRM, 2026-12-11).
//
// Model RecordFavorite generik (recordType+recordId), tetapi fase
// ini HANYA 'CUSTOMER' yang diaktifkan — tipe lain ditolak jujur,
// bukan diam-diam diterima. Semua query ter-scope organizationId +
// userId: favorit user/kantor lain tidak terlihat dan tidak bisa
// diubah. Unik per (kantor, user, tipe, record) di database;
// setFavorite idempotent (menandai dua kali = satu baris).

export const FAVORITE_RECORD_TYPES = ['CUSTOMER'] as const;
export type FavoriteRecordType = (typeof FAVORITE_RECORD_TYPES)[number];

export interface FavoriteClient {
  recordFavorite: {
    findMany(args: any): Promise<Array<{ recordId: string }>>;
    findFirst(args: any): Promise<{ id: string } | null>;
    create(args: any): Promise<{ id: string }>;
    deleteMany(args: any): Promise<{ count: number }>;
  };
  customer: {
    findFirst(args: any): Promise<{ id: string } | null>;
  };
}

export function isFavoriteRecordType(v: unknown): v is FavoriteRecordType {
  return typeof v === 'string' && (FAVORITE_RECORD_TYPES as readonly string[]).includes(v);
}

/** Id pelanggan favorit user ini di kantor ini. */
export async function listFavoriteCustomerIds(
  client: FavoriteClient,
  organizationId: string,
  userId: string,
): Promise<string[]> {
  const rows = await client.recordFavorite.findMany({
    where: { organizationId, userId, recordType: 'CUSTOMER' },
    select: { recordId: true },
  });
  return rows.map((r) => r.recordId);
}

export async function isCustomerFavorite(
  client: FavoriteClient,
  organizationId: string,
  userId: string,
  customerId: string,
): Promise<boolean> {
  const row = await client.recordFavorite.findFirst({
    where: { organizationId, userId, recordType: 'CUSTOMER', recordId: customerId },
    select: { id: true },
  });
  return !!row;
}

export type SetFavoriteResult =
  | { ok: true; favorite: boolean }
  | { ok: false; error: 'NOT_FOUND' | 'INVALID_TYPE' };

/**
 * Tandai/lepas favorit pelanggan. Pelanggan harus ada di kantor
 * pemanggil (selain itu NOT_FOUND — pelanggan kantor lain tidak
 * bisa difavoritkan maupun dibuktikan keberadaannya).
 */
export async function setCustomerFavorite(
  client: FavoriteClient,
  args: {
    organizationId: string;
    userId: string;
    customerId: string;
    favorite: boolean;
    recordType?: string;
  },
): Promise<SetFavoriteResult> {
  const recordType = args.recordType ?? 'CUSTOMER';
  if (!isFavoriteRecordType(recordType)) return { ok: false, error: 'INVALID_TYPE' };
  const customer = await client.customer.findFirst({
    where: { id: args.customerId, organizationId: args.organizationId },
    select: { id: true },
  });
  if (!customer) return { ok: false, error: 'NOT_FOUND' };
  const where = {
    organizationId: args.organizationId,
    userId: args.userId,
    recordType,
    recordId: customer.id,
  };
  if (args.favorite) {
    const existing = await client.recordFavorite.findFirst({ where, select: { id: true } });
    if (!existing) {
      try {
        await client.recordFavorite.create({ data: where });
      } catch (e: any) {
        // Balapan dua permintaan bersamaan: unik DB yang menang,
        // hasil akhir tetap "favorit".
        if (e?.code !== 'P2002') throw e;
      }
    }
  } else {
    await client.recordFavorite.deleteMany({ where });
  }
  return { ok: true, favorite: args.favorite };
}
