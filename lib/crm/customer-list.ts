// Daftar pelanggan CRM Fase 2 (2026-12-11): filter lanjutan +
// sort/group-by + definisi SavedView module CRM.
//
// Satu sumber kebenaran untuk:
// - parameter query GET /api/customers (parse + validasi; nilai
//   invalid = error 422 di route, bukan diam-diam diabaikan),
// - definisi tampilan tersimpan CRM (validateCrmViewDefinition,
//   dipakai lib/inbox/saved-views.ts — tabel SavedView yang sama),
// - pembangunan `where` Prisma (buildCustomerListWhere).
//
// Filter: q, stage, score, ownerId ('none' = tanpa pemilik), tagId,
// source (teks bebas, contains-insensitive), rentang tanggal
// dateField=created|activity (createdAt / updatedAt — kolom
// "Aktivitas Terakhir" yang sudah tampil di tabel) + dateFrom/dateTo
// (YYYY-MM-DD, inklusif dua ujung), favorite=1 (favorit user
// pemanggil). Sort: name|createdAt|updatedAt|nextFollowUp.
// Group-by: stage|owner — total per grup dihitung server atas
// SELURUH hasil filter (groupBy), bukan hanya halaman saat ini;
// item halaman diurutkan grup-dulu lalu sort pilihan.
import { CUSTOMER_STAGE_FILTER_VALUES } from './pipeline';

export const CUSTOMER_SCORES = ['Tinggi', 'Sedang', 'Rendah'] as const;
export const CUSTOMER_SORTS = ['name', 'createdAt', 'updatedAt', 'nextFollowUp'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];
export const CUSTOMER_GROUP_BYS = ['stage', 'owner', 'company'] as const;
export type CustomerGroupBy = (typeof CUSTOMER_GROUP_BYS)[number];
export const CUSTOMER_DATE_FIELDS = ['created', 'activity'] as const;
export type CustomerDateField = (typeof CUSTOMER_DATE_FIELDS)[number];
/** Nilai ownerId khusus: pelanggan tanpa pemilik. */
export const OWNER_NONE = 'none';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface CustomerListFilter {
  q?: string;
  stage?: string;
  score?: string;
  ownerId?: string;
  tagId?: string;
  companyId?: string;
  source?: string;
  dateField?: CustomerDateField;
  dateFrom?: string;
  dateTo?: string;
  favorite?: boolean;
  sort: CustomerSort;
  dir: 'asc' | 'desc';
  groupBy?: CustomerGroupBy;
}

export const DEFAULT_CUSTOMER_SORT: CustomerSort = 'updatedAt';

function validDateString(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * Validasi definisi SavedView CRM: hanya kunci dikenal, enum sah,
 * string dibatasi. Kunci kosong dibuang; nilai default (sort
 * updatedAt, dir desc) dibuang agar definisi ringkas. Null bila
 * tidak valid (kunci asing / enum invalid / tanggal rusak).
 */
export function validateCrmViewDefinition(
  input: unknown,
): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const allowed = new Set([
    'q', 'stage', 'score', 'ownerId', 'tagId', 'companyId', 'source',
    'dateField', 'dateFrom', 'dateTo', 'favorite', 'sort', 'dir', 'groupBy',
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return null;
  }
  const out: Record<string, unknown> = {};
  const str = (key: string): string | null | undefined => {
    const v = raw[key];
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string') return null;
    return v.trim();
  };

  const q = str('q');
  if (q === null || (q && q.length > 100)) return null;
  if (q) out.q = q;

  const stage = str('stage');
  if (stage === null || (stage && !CUSTOMER_STAGE_FILTER_VALUES.includes(stage))) return null;
  if (stage) out.stage = stage;

  const score = str('score');
  if (score === null || (score && !(CUSTOMER_SCORES as readonly string[]).includes(score))) {
    return null;
  }
  if (score) out.score = score;

  const ownerId = str('ownerId');
  if (ownerId === null || (ownerId && ownerId !== OWNER_NONE && !ID_RE.test(ownerId))) return null;
  if (ownerId) out.ownerId = ownerId;

  const tagId = str('tagId');
  if (tagId === null || (tagId && !ID_RE.test(tagId))) return null;
  if (tagId) out.tagId = tagId;

  const companyId = str('companyId');
  if (companyId === null || (companyId && companyId !== OWNER_NONE && !ID_RE.test(companyId))) return null;
  if (companyId) out.companyId = companyId;

  const source = str('source');
  if (source === null || (source && source.length > 100)) return null;
  if (source) out.source = source;

  const dateField = str('dateField');
  if (
    dateField === null ||
    (dateField && !(CUSTOMER_DATE_FIELDS as readonly string[]).includes(dateField))
  ) {
    return null;
  }
  const dateFrom = str('dateFrom');
  const dateTo = str('dateTo');
  if (dateFrom === null || dateTo === null) return null;
  if (dateFrom && !validDateString(dateFrom)) return null;
  if (dateTo && !validDateString(dateTo)) return null;
  if (dateFrom && dateTo && dateFrom > dateTo) return null;
  if (dateFrom || dateTo) {
    out.dateField = dateField ?? 'created';
    if (dateFrom) out.dateFrom = dateFrom;
    if (dateTo) out.dateTo = dateTo;
  } else if (dateField) {
    // dateField tanpa rentang tidak bermakna — tolak agar definisi jujur.
    return null;
  }

  if (raw.favorite !== undefined && raw.favorite !== null && raw.favorite !== false) {
    if (raw.favorite !== true) return null;
    out.favorite = true;
  }

  const sort = str('sort');
  if (sort === null || (sort && !(CUSTOMER_SORTS as readonly string[]).includes(sort))) {
    return null;
  }
  if (sort && sort !== DEFAULT_CUSTOMER_SORT) out.sort = sort;

  const dir = str('dir');
  if (dir === null || (dir && dir !== 'asc' && dir !== 'desc')) return null;
  if (dir && dir !== 'desc') out.dir = dir;

  const groupBy = str('groupBy');
  if (groupBy === null || (groupBy && !(CUSTOMER_GROUP_BYS as readonly string[]).includes(groupBy))) {
    return null;
  }
  if (groupBy) out.groupBy = groupBy;

  return out;
}

export type ParseCustomerListResult =
  | { ok: true; filter: CustomerListFilter; page: number; perPage: number }
  | { ok: false; error: string };

/**
 * Parse + validasi query string GET /api/customers. Nilai invalid
 * (enum/tanggal/angka) = { ok:false } agar route menjawab 422 —
 * perilaku lama yang meneruskan sort bebas ke Prisma (500) dan
 * mengabaikan filter rusak dihilangkan.
 */
export function parseCustomerListQuery(sp: URLSearchParams): ParseCustomerListResult {
  const get = (k: string) => {
    const v = sp.get(k);
    return v === null ? undefined : v.trim();
  };
  const raw: Record<string, unknown> = {};
  for (const k of ['q', 'stage', 'score', 'ownerId', 'tagId', 'companyId', 'source', 'dateField', 'dateFrom', 'dateTo', 'sort', 'dir', 'groupBy']) {
    const v = get(k);
    if (v) raw[k] = v;
  }
  const fav = get('favorite');
  if (fav !== undefined && fav !== '') {
    if (fav === '1' || fav === 'true') raw.favorite = true;
    else if (fav === '0' || fav === 'false') raw.favorite = false;
    else return { ok: false, error: 'Parameter favorite tidak valid.' };
  }
  const def = validateCrmViewDefinition(raw);
  if (!def) return { ok: false, error: 'Filter pelanggan tidak valid.' };

  const pageRaw = get('page');
  const perPageRaw = get('perPage');
  const page = pageRaw === undefined || pageRaw === '' ? 1 : Number(pageRaw);
  const perPage = perPageRaw === undefined || perPageRaw === '' ? 10 : Number(perPageRaw);
  if (!Number.isInteger(page) || page < 1) return { ok: false, error: 'Parameter page tidak valid.' };
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > 50) {
    return { ok: false, error: 'Parameter perPage tidak valid (1-50).' };
  }

  return {
    ok: true,
    page,
    perPage,
    filter: {
      ...(def as Omit<CustomerListFilter, 'sort' | 'dir'>),
      sort: (def.sort as CustomerSort | undefined) ?? DEFAULT_CUSTOMER_SORT,
      dir: (def.dir as 'asc' | 'desc' | undefined) ?? 'desc',
    },
  };
}

/**
 * Bangun where Prisma pelanggan. favoriteIds wajib diisi pemanggil
 * bila filter.favorite (id pelanggan favorit user di kantor ini);
 * daftar kosong = tidak ada hasil (bukan semua).
 */
export function buildCustomerListWhere(
  organizationId: string,
  filter: CustomerListFilter,
  favoriteIds?: string[],
): Record<string, unknown> {
  const where: Record<string, unknown> = { organizationId };
  if (filter.q) {
    where.OR = [
      { name: { contains: filter.q, mode: 'insensitive' } },
      { phone: { contains: filter.q } },
      { email: { contains: filter.q, mode: 'insensitive' } },
      { company: { contains: filter.q, mode: 'insensitive' } },
    ];
  }
  if (filter.stage) where.stage = filter.stage;
  if (filter.score) where.score = filter.score;
  if (filter.ownerId) where.ownerId = filter.ownerId === OWNER_NONE ? null : filter.ownerId;
  if (filter.tagId) where.tags = { some: { tagId: filter.tagId } };
  if (filter.companyId) where.companyId = filter.companyId === OWNER_NONE ? null : filter.companyId;
  if (filter.source) where.source = { contains: filter.source, mode: 'insensitive' };
  if (filter.dateFrom || filter.dateTo) {
    const field = filter.dateField === 'activity' ? 'updatedAt' : 'createdAt';
    const range: Record<string, Date> = {};
    if (filter.dateFrom) range.gte = new Date(`${filter.dateFrom}T00:00:00.000Z`);
    // dateTo inklusif: sampai akhir hari itu (UTC).
    if (filter.dateTo) range.lt = new Date(new Date(`${filter.dateTo}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
    where[field] = range;
  }
  if (filter.favorite) where.id = { in: favoriteIds ?? [] };
  return where;
}

/** orderBy Prisma: grup dulu (bila groupBy), lalu sort pilihan, id penyeimbang. */
export function customerListOrderBy(filter: CustomerListFilter): Array<Record<string, string>> {
  const order: Array<Record<string, string>> = [];
  if (filter.groupBy === 'stage') order.push({ stage: 'asc' });
  if (filter.groupBy === 'owner') order.push({ ownerId: 'asc' });
  if (filter.groupBy === 'company') order.push({ companyId: 'asc' });
  order.push({ [filter.sort]: filter.dir });
  order.push({ id: 'asc' });
  return order;
}

export interface CustomerGroup {
  key: string;
  label: string;
  total: number;
}

/**
 * Total per grup atas seluruh hasil filter. Label owner dari mirror
 * User (resolveUsers pemanggil); ownerId null = "Tanpa pemilik".
 * Urutan grup tahap mengikuti urutan pipeline, bukan alfabet.
 */
export function shapeCustomerGroups(
  groupBy: CustomerGroupBy,
  rows: Array<{ stage?: string; ownerId?: string | null; companyId?: string | null; _count: { _all: number } }>,
  ownerNames?: Map<string, { name: string | null }>,
  companyNames?: Map<string, { name: string | null }>,
): CustomerGroup[] {
  if (groupBy === 'company') {
    return rows
      .map((r) => ({
        key: r.companyId ?? OWNER_NONE,
        label: r.companyId ? companyNames?.get(r.companyId)?.name ?? 'Perusahaan tidak dikenal' : 'Tanpa perusahaan',
        total: r._count._all,
      }))
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'id'));
  }
  if (groupBy === 'stage') {
    const order = new Map(CUSTOMER_STAGE_FILTER_VALUES.map((s, i) => [s, i]));
    return rows
      .map((r) => ({ key: r.stage ?? '', label: r.stage ?? '-', total: r._count._all }))
      .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99) || a.key.localeCompare(b.key));
  }
  return rows
    .map((r) => ({
      key: r.ownerId ?? OWNER_NONE,
      label: r.ownerId ? ownerNames?.get(r.ownerId)?.name ?? 'Pengguna tidak dikenal' : 'Tanpa pemilik',
      total: r._count._all,
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'id'));
}
