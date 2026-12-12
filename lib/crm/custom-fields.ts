// Field custom pelanggan CRM Fase 3 (2026-12-11) — pola
// UserCustomFieldDef, subset tipe yang benar-benar didukung penuh
// (form + validasi server + impor): TEXT | NUMBER | DATE | SELECT |
// BOOLEAN. Nilai JSON bertipe; definisi nonaktif menyembunyikan
// field dari form tetapi nilai lama tetap tersimpan & terbaca di
// detail (tidak dihapus diam-diam).

export const CUSTOMER_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'BOOLEAN'] as const;
export type CustomerFieldType = (typeof CUSTOMER_FIELD_TYPES)[number];

export interface CustomFieldClient {
  customerCustomFieldDef: {
    findFirst(args: any): Promise<any>;
    findMany(args: any): Promise<any[]>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
    count(args: any): Promise<number>;
  };
  customerCustomValue: {
    findMany(args: any): Promise<any[]>;
    upsert(args: any): Promise<any>;
    deleteMany(args: any): Promise<any>;
  };
}

export function slugifyFieldKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
}

export interface FieldDefInput {
  label: string;
  key: string;
  type: CustomerFieldType;
  options: string[] | null;
  required: boolean;
  sortOrder?: number;
}

export function validateFieldDefInput(
  body: any,
): { ok: true; data: FieldDefInput } | { ok: false; error: string } {
  const label = String(body?.label ?? '').trim().slice(0, 80);
  if (label.length < 2) return { ok: false, error: 'Nama field minimal 2 karakter.' };
  const type = String(body?.type ?? '') as CustomerFieldType;
  if (!(CUSTOMER_FIELD_TYPES as readonly string[]).includes(type)) {
    return { ok: false, error: 'Jenis field tidak dikenal.' };
  }
  const keyRaw = body?.key ? String(body.key).trim().toLowerCase() : slugifyFieldKey(label);
  if (!/^[a-z][a-z0-9_]{0,49}$/.test(keyRaw)) {
    return { ok: false, error: 'Kunci field harus huruf kecil/angka/garis bawah, diawali huruf.' };
  }
  let options: string[] | null = null;
  if (type === 'SELECT') {
    const arr = Array.isArray(body?.options)
      ? [...new Set<string>(body.options.map((o: any) => String(o).trim()).filter(Boolean))]
      : [];
    if (arr.length < 2 || arr.length > 50) {
      return { ok: false, error: 'Pilihan (dropdown) butuh 2-50 pilihan.' };
    }
    options = arr.map((o) => o.slice(0, 100));
  }
  const sortOrder =
    body?.sortOrder === undefined ? undefined : Number(body.sortOrder);
  if (sortOrder !== undefined && (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 999)) {
    return { ok: false, error: 'Urutan field tidak valid.' };
  }
  return {
    ok: true,
    data: { label, key: keyRaw, type, options, required: body?.required === true, sortOrder },
  };
}

/**
 * Validasi satu nilai terhadap definisi. Mengembalikan nilai
 * ternormalisasi bertipe (number/boolean/string tanggal YYYY-MM-DD)
 * atau null untuk kosong (bila tidak wajib).
 */
export function validateCustomValue(
  def: { label: string; type: string; options?: unknown; required: boolean },
  raw: unknown,
): { ok: true; value: string | number | boolean | null } | { ok: false; error: string } {
  const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
  if (empty) {
    return def.required
      ? { ok: false, error: `Field "${def.label}" wajib diisi.` }
      : { ok: true, value: null };
  }
  switch (def.type) {
    case 'TEXT': {
      const v = String(raw).trim();
      if (v.length > 500) return { ok: false, error: `Field "${def.label}" maksimal 500 karakter.` };
      return { ok: true, value: v };
    }
    case 'NUMBER': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
      if (!Number.isFinite(n)) return { ok: false, error: `Field "${def.label}" harus angka.` };
      return { ok: true, value: n };
    }
    case 'DATE': {
      const v = String(raw).trim().slice(0, 10);
      const d = new Date(`${v}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
        return { ok: false, error: `Field "${def.label}" harus tanggal valid (YYYY-MM-DD).` };
      }
      return { ok: true, value: v };
    }
    case 'SELECT': {
      const options = Array.isArray(def.options) ? def.options.map(String) : [];
      const v = String(raw).trim();
      if (!options.includes(v)) {
        return { ok: false, error: `Field "${def.label}" harus salah satu pilihan yang tersedia.` };
      }
      return { ok: true, value: v };
    }
    case 'BOOLEAN': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      const v = String(raw).trim().toLowerCase();
      if (['true', 'ya', '1'].includes(v)) return { ok: true, value: true };
      if (['false', 'tidak', '0'].includes(v)) return { ok: true, value: false };
      return { ok: false, error: `Field "${def.label}" harus Ya/Tidak.` };
    }
    default:
      return { ok: false, error: `Jenis field "${def.label}" tidak dikenal.` };
  }
}

export async function listFieldDefs(
  client: CustomFieldClient,
  organizationId: string,
  includeInactive = false,
): Promise<any[]> {
  return client.customerCustomFieldDef.findMany({
    where: { organizationId, ...(includeInactive ? {} : { isActive: true }) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
}

export async function createFieldDef(
  client: CustomFieldClient,
  organizationId: string,
  input: FieldDefInput,
): Promise<{ ok: true; def: any } | { ok: false; error: string }> {
  const existing = await client.customerCustomFieldDef.findFirst({
    where: { organizationId, key: input.key },
    select: { id: true, isActive: true },
  });
  if (existing) {
    return {
      ok: false,
      error: existing.isActive
        ? 'Kunci field sudah dipakai field lain.'
        : 'Kunci field dipakai field nonaktif — aktifkan kembali field itu agar nilai lama tidak tertukar.',
    };
  }
  const count = await client.customerCustomFieldDef.count({ where: { organizationId } });
  const def = await client.customerCustomFieldDef.create({
    data: {
      organizationId,
      label: input.label,
      key: input.key,
      type: input.type,
      options: input.options ?? undefined,
      required: input.required,
      sortOrder: input.sortOrder ?? count,
    },
  });
  return { ok: true, def };
}

export async function updateFieldDef(
  client: CustomFieldClient,
  organizationId: string,
  id: string,
  body: any,
): Promise<{ ok: true; def: any } | { ok: false; error: string; status: number }> {
  const existing = await client.customerCustomFieldDef.findFirst({
    where: { id, organizationId },
  });
  if (!existing) return { ok: false, error: 'Field tidak ditemukan.', status: 404 };
  const data: Record<string, unknown> = {};
  // key + type TIDAK bisa diubah: nilai lama bertipe lama akan
  // menjadi tidak valid diam-diam. Buat field baru + nonaktifkan lama.
  if (body?.label !== undefined) {
    const label = String(body.label).trim().slice(0, 80);
    if (label.length < 2) return { ok: false, error: 'Nama field minimal 2 karakter.', status: 422 };
    data.label = label;
  }
  if (body?.required !== undefined) data.required = body.required === true;
  if (body?.isActive !== undefined) data.isActive = body.isActive === true;
  if (body?.sortOrder !== undefined) {
    const n = Number(body.sortOrder);
    if (!Number.isInteger(n) || n < 0 || n > 999) {
      return { ok: false, error: 'Urutan field tidak valid.', status: 422 };
    }
    data.sortOrder = n;
  }
  if (body?.options !== undefined) {
    if (existing.type !== 'SELECT') {
      return { ok: false, error: 'Pilihan hanya untuk field dropdown.', status: 422 };
    }
    const arr = Array.isArray(body.options)
      ? [...new Set<string>(body.options.map((o: any) => String(o).trim()).filter(Boolean))]
      : [];
    if (arr.length < 2 || arr.length > 50) {
      return { ok: false, error: 'Pilihan (dropdown) butuh 2-50 pilihan.', status: 422 };
    }
    data.options = arr.map((o) => o.slice(0, 100));
  }
  const def = await client.customerCustomFieldDef.update({ where: { id }, data });
  return { ok: true, def };
}

/**
 * Terapkan nilai custom pelanggan dari peta {key: nilai}.
 * - Kunci tidak dikenal / field nonaktif yang dikirim = error
 *   (jujur, tidak diam-diam dibuang) — kecuali nilai kosong.
 * - Field wajib aktif yang tidak dikirim: hanya error bila
 *   requireAll (buat pelanggan baru / impor); update parsial tidak
 *   memaksa field wajib lama.
 * Nilai null/kosong = hapus nilai tersimpan.
 */
export async function validateCustomerCustomValuesInput(
  client: CustomFieldClient,
  organizationId: string,
  values: Record<string, unknown> | undefined,
  opts: { requireAll?: boolean } = {},
): Promise<
  | { ok: true; writes: Array<{ def: any; value: string | number | boolean | null }> }
  | { ok: false; error: string }
> {
  const defs = await listFieldDefs(client, organizationId, true);
  const byKey = new Map(defs.map((d: any) => [d.key, d]));
  const input = values ?? {};
  for (const key of Object.keys(input)) {
    const def = byKey.get(key);
    const raw = input[key];
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
    if (!def) {
      if (!empty) return { ok: false, error: `Field custom "${key}" tidak dikenal.` };
      continue;
    }
    if (!def.isActive && !empty) {
      return { ok: false, error: `Field "${def.label}" sudah nonaktif.` };
    }
  }
  if (opts.requireAll) {
    for (const def of defs) {
      if (def.isActive && def.required && !(def.key in input)) {
        return { ok: false, error: `Field "${def.label}" wajib diisi.` };
      }
    }
  }
  const writes: Array<{ def: any; value: string | number | boolean | null }> = [];
  for (const [key, raw] of Object.entries(input)) {
    const def = byKey.get(key);
    if (!def) continue;
    const v = validateCustomValue(def, raw);
    if (!v.ok) return v;
    writes.push({ def, value: v.value });
  }
  return { ok: true, writes };
}

export async function setCustomerCustomValues(
  client: CustomFieldClient,
  organizationId: string,
  customerId: string,
  values: Record<string, unknown> | undefined,
  opts: { requireAll?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const validated = await validateCustomerCustomValuesInput(client, organizationId, values, opts);
  if (!validated.ok) return validated;
  const writes = validated.writes;
  for (const w of writes) {
    if (w.value === null) {
      await client.customerCustomValue.deleteMany({
        where: { organizationId, customerId, fieldDefId: w.def.id },
      });
    } else {
      await client.customerCustomValue.upsert({
        where: { customerId_fieldDefId: { customerId, fieldDefId: w.def.id } },
        create: { organizationId, customerId, fieldDefId: w.def.id, value: w.value },
        update: { value: w.value },
      });
    }
  }
  return { ok: true };
}

/** Nilai custom pelanggan beserta definisinya (termasuk nonaktif yang punya nilai). */
export async function getCustomerCustomValues(
  client: CustomFieldClient,
  organizationId: string,
  customerId: string,
): Promise<Array<{ key: string; label: string; type: string; options: unknown; required: boolean; isActive: boolean; value: unknown }>> {
  const [defs, values] = await Promise.all([
    listFieldDefs(client, organizationId, true),
    client.customerCustomValue.findMany({ where: { organizationId, customerId } }),
  ]);
  const byDef = new Map(values.map((v: any) => [v.fieldDefId, v.value]));
  return defs
    .filter((d: any) => d.isActive || byDef.has(d.id))
    .map((d: any) => ({
      key: d.key,
      label: d.label,
      type: d.type,
      options: d.options ?? null,
      required: d.required,
      isActive: d.isActive,
      value: byDef.get(d.id) ?? null,
    }));
}
