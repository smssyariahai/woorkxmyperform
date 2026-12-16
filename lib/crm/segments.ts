// Segmen kontak tersimpan untuk broadcast (Fase 4): segmen = SavedView
// module CRM milik user pemanggil (pribadi, pola Fase 2 — view user/
// kantor lain terlihat tidak ada). Definisi DINAMIS: dievaluasi ulang
// saat pratinjau dan saat campaign DIBUAT; daftar penerima campaign
// dibekukan pada saat pembuatan (CampaignRecipient), jadi perubahan
// data sesudahnya tidak mengubah campaign yang sudah dibuat/terjadwal.
//
// Kelayakan penerima WhatsApp (berlaku segmen + manual + semua kontak):
// nomor valid (isValidWaPhone), tidak opt-out (Customer.waOptOut),
// dedup per nomor ternormalisasi (pelanggan pertama yang menang).
import {
  buildCustomerListWhere,
  validateCrmViewDefinition,
  type CustomerListFilter,
} from './customer-list';
import { isValidWaPhone } from '../inbox/csat';
import { normalizePhone } from '../wa/phone';

export interface SegmentCustomer {
  id: string;
  name: string;
  phone: string | null;
  waOptOut?: boolean | null;
}

export interface EligibleResult {
  eligible: Array<{ id: string; name: string; phone: string }>;
  excludedInvalidPhone: number;
  excludedOptOut: number;
  excludedDuplicate: number;
}

/** Saring + dedup penerima broadcast. Murni, diuji headless. */
export function filterEligibleRecipients(customers: SegmentCustomer[]): EligibleResult {
  const seen = new Set<string>();
  const out: EligibleResult = {
    eligible: [],
    excludedInvalidPhone: 0,
    excludedOptOut: 0,
    excludedDuplicate: 0,
  };
  for (const c of customers) {
    if (c.waOptOut) {
      out.excludedOptOut += 1;
      continue;
    }
    if (!isValidWaPhone(c.phone)) {
      out.excludedInvalidPhone += 1;
      continue;
    }
    const key = normalizePhone(c.phone)!;
    if (seen.has(key)) {
      out.excludedDuplicate += 1;
      continue;
    }
    seen.add(key);
    out.eligible.push({ id: c.id, name: c.name, phone: c.phone! });
  }
  return out;
}

export interface SegmentPreview {
  viewId: string;
  viewName: string;
  definition: Record<string, unknown>;
  totalMatched: number;
  eligibleCount: number;
  excludedInvalidPhone: number;
  excludedOptOut: number;
  excludedDuplicate: number;
  sample: Array<{ id: string; name: string; phone: string }>;
  recipients: Array<{ id: string; name: string; phone: string }>;
  /** B-13: true bila segmen melebihi batas evaluasi — angka pratinjau
   *  dihitung dari batas itu, totalMatched adalah hitungan DB penuh. */
  truncated: boolean;
}

/** Batas evaluasi segmen per pratinjau/pembuatan campaign (B-13). */
export const SEGMENT_EVAL_LIMIT = 10000;

/**
 * Evaluasi segmen SavedView CRM milik ownerId di kantor ini.
 * Null bila view tidak ada/bukan CRM/definisi rusak (route -> 404/422).
 */
export async function previewSegment(
  client: any,
  args: { organizationId: string; ownerId: string; viewId: string; sampleSize?: number },
): Promise<SegmentPreview | null> {
  if (!client.savedView) return null;
  const view = await client.savedView.findFirst({
    where: {
      id: args.viewId,
      organizationId: args.organizationId,
      ownerId: args.ownerId,
      module: 'CRM',
    },
  });
  if (!view) return null;
  const definition = validateCrmViewDefinition(view.definition);
  if (!definition) return null;

  const filter: CustomerListFilter = {
    ...(definition as Omit<CustomerListFilter, 'sort' | 'dir'>),
    sort: (definition.sort as CustomerListFilter['sort']) ?? 'updatedAt',
    dir: (definition.dir as 'asc' | 'desc') ?? 'desc',
  };
  let favoriteIds: string[] | undefined;
  if (filter.favorite) {
    const favs = await client.recordFavorite.findMany({
      where: {
        organizationId: args.organizationId,
        userId: args.ownerId,
        recordType: 'CUSTOMER',
      },
      select: { recordId: true },
      take: SEGMENT_EVAL_LIMIT,
    });
    favoriteIds = favs.map((f: any) => f.recordId);
  }
  const where = buildCustomerListWhere(args.organizationId, filter, favoriteIds);
  // B-13: total dihitung DB; baris yang dimuat dibatasi eksplisit dan
  // pemotongan dilaporkan (truncated), bukan diam-diam.
  const [totalMatched, customers] = await Promise.all([
    client.customer.count({ where }),
    client.customer.findMany({
      where,
      select: { id: true, name: true, phone: true, waOptOut: true },
      orderBy: { name: 'asc' },
      take: SEGMENT_EVAL_LIMIT,
    }) as Promise<SegmentCustomer[]>,
  ]);
  const result = filterEligibleRecipients(customers);
  return {
    viewId: view.id,
    viewName: view.name,
    definition,
    totalMatched,
    truncated: totalMatched > customers.length,
    eligibleCount: result.eligible.length,
    excludedInvalidPhone: result.excludedInvalidPhone,
    excludedOptOut: result.excludedOptOut,
    excludedDuplicate: result.excludedDuplicate,
    sample: result.eligible.slice(0, args.sampleSize ?? 10),
    recipients: result.eligible,
  };
}

/** Daftar segmen (SavedView CRM) milik user untuk pemilih broadcast. */
export async function listSegments(client: any, organizationId: string, ownerId: string) {
  if (!client.savedView) return [];
  const rows = await client.savedView.findMany({
    where: { organizationId, ownerId, module: 'CRM' },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, definition: true, updatedAt: true },
  });
  return rows;
}
