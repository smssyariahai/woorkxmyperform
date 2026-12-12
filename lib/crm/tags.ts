// Tag/label pelanggan — fondasi bersama Inbox (label di panel percakapan)
// + CRM (tag di form/tabel/detail pelanggan). Fase 1, 2026-12-11.
//
// Client diterima sebagai parameter dengan tipe struktural minimal supaya
// helper yang sama jalan di atas proxy `prisma` (lib/db.ts, bertipe client
// legacy) maupun client tenant langsung (skrip verifikasi / route yang
// me-resolve tenant client). Model Tag/CustomerTag identik di kedua skema.

export interface TagRow {
  id: string;
  name: string;
  color: string;
}

export interface TagClient {
  tag: {
    upsert(args: {
      where: { organizationId_name: { organizationId: string; name: string } };
      update: Record<string, never>;
      create: { organizationId: string; name: string; color?: string };
    }): Promise<TagRow>;
    findMany(args: {
      where: { organizationId: string };
      orderBy: { name: 'asc' };
      include?: { _count: { select: { customers: true } } };
    }): Promise<Array<TagRow & { _count?: { customers: number } }>>;
  };
  customerTag: {
    deleteMany(args: {
      where: { customerId: string; tagId?: { notIn: string[] } };
    }): Promise<{ count: number }>;
    createMany(args: {
      data: Array<{ customerId: string; tagId: string }>;
      skipDuplicates: boolean;
    }): Promise<{ count: number }>;
    findMany(args: {
      where: { customerId: string };
      include: { tag: true };
    }): Promise<Array<{ tag: TagRow }>>;
  };
}

export const MAX_TAGS_PER_CUSTOMER = 20;
export const MAX_TAG_NAME_LENGTH = 50;

/**
 * Normalisasi nama tag dari input pengguna: trim, buang kosong, potong
 * panjang, dedup tidak peka huruf besar/kecil (nama pertama menang),
 * batasi jumlah. Urutan input dipertahankan.
 */
export function normalizeTagNames(input: readonly string[] | null | undefined): string[] {
  if (!input) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    const name = String(raw ?? '').trim().slice(0, MAX_TAG_NAME_LENGTH);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= MAX_TAGS_PER_CUSTOMER) break;
  }
  return out;
}

/** Daftar semua tag kantor (untuk saran/pilihan di UI), urut nama. */
export async function listTags(
  client: TagClient,
  organizationId: string,
): Promise<Array<TagRow & { customerCount: number }>> {
  const rows = await client.tag.findMany({
    where: { organizationId },
    orderBy: { name: 'asc' },
    include: { _count: { select: { customers: true } } },
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color,
    customerCount: t._count?.customers ?? 0,
  }));
}

/** Buat tag bila belum ada (idempotent per kantor+nama), kembalikan barisnya. */
export async function ensureTag(
  client: TagClient,
  organizationId: string,
  name: string,
  color?: string,
): Promise<TagRow> {
  const clean = normalizeTagNames([name])[0];
  if (!clean) throw new Error('Nama label tidak boleh kosong.');
  return client.tag.upsert({
    where: { organizationId_name: { organizationId, name: clean } },
    update: {},
    create: { organizationId, name: clean, ...(color ? { color } : {}) },
  });
}

/** Tag yang sedang terpasang pada pelanggan, urut nama. */
export async function getCustomerTags(client: TagClient, customerId: string): Promise<TagRow[]> {
  const rows = await client.customerTag.findMany({
    where: { customerId },
    include: { tag: true },
  });
  return rows
    .map((r) => ({ id: r.tag.id, name: r.tag.name, color: r.tag.color }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

/**
 * Terapkan SET tag pelanggan persis seperti `names` (tambah yang baru,
 * lepas yang tidak lagi ada). Tag yang dilepas dari pelanggan TIDAK
 * dihapus dari katalog kantor. Kembalikan set akhir urut nama.
 * Pemanggil wajib sudah memvalidasi pelanggan milik kantor ini.
 */
export async function syncCustomerTags(
  client: TagClient,
  organizationId: string,
  customerId: string,
  names: readonly string[],
): Promise<TagRow[]> {
  const clean = normalizeTagNames(names);
  const tags: TagRow[] = [];
  for (const name of clean) {
    tags.push(await ensureTag(client, organizationId, name));
  }
  const keepIds = tags.map((t) => t.id);
  await client.customerTag.deleteMany({
    where: { customerId, ...(keepIds.length ? { tagId: { notIn: keepIds } } : {}) },
  });
  if (keepIds.length) {
    await client.customerTag.createMany({
      data: keepIds.map((tagId) => ({ customerId, tagId })),
      skipDuplicates: true,
    });
  }
  return tags.sort((a, b) => a.name.localeCompare(b.name, 'id'));
}
