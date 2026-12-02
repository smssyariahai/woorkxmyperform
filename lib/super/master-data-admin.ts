// CRUD master data perusahaan (server) — WOORK Company Management 2.1,
// Fase 8 (Admin & Monitoring).
//
// Satu registry untuk 6 jenis master data di master DB. Dipakai route
// /api/super/master-data/[kind] (+ [id]) dan harness pengujian — JANGAN
// dipakai dari client component (mengimpor Prisma).
//
// Aturan keras:
// - TIDAK ADA hard-delete. Nonaktifkan = isActive=false (soft deactivate).
//   API publik + registry dokumen sudah memfilter isActive=true (Fase 1/5),
//   jadi baris nonaktif langsung hilang dari form publik.
// - Kode identitas (code/key/docType/businessType) TIDAK bisa diubah setelah
//   dibuat — dipakai data tenant / kunci unik komposit.
// - Setiap tulis dicatat di PlatformAuditLog (MASTER_DATA_<KIND>_<AKSI>).
// - Kebijakan verifikasi: hanya satu isDefault=true aktif — mengaktifkan
//   default baru menonaktifkan default lain (dalam satu transaksi).
// - sortOrder kosong saat create = max(sortOrder)+1 dalam jenis itu.
import { masterPrisma } from '@/lib/tenant/master';
import {
  MASTER_DATA_KIND_MAP,
  type FieldDef,
  type KindDef,
  type MasterDataKind,
} from './master-data-kinds';

export type { MasterDataKind };

const MODEL_BY_KIND: Record<MasterDataKind, string> = {
  industries: 'masterIndustry',
  'business-types': 'masterBusinessType',
  'entity-types': 'masterBusinessEntityType',
  'document-requirements': 'documentRequirement',
  'compression-profiles': 'compressionProfile',
  'verification-policies': 'companyVerificationPolicy',
};

const AUDIT_ACTION: Record<MasterDataKind, string> = {
  industries: 'MASTER_DATA_INDUSTRY',
  'business-types': 'MASTER_DATA_BUSINESS_TYPE',
  'entity-types': 'MASTER_DATA_ENTITY_TYPE',
  'document-requirements': 'MASTER_DATA_DOCUMENT_REQUIREMENT',
  'compression-profiles': 'MASTER_DATA_COMPRESSION_PROFILE',
  'verification-policies': 'MASTER_DATA_VERIFICATION_POLICY',
};

export class MasterDataError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function delegate(kind: MasterDataKind): any {
  return (masterPrisma as any)[MODEL_BY_KIND[kind]];
}

function kindDef(kind: MasterDataKind): KindDef {
  return MASTER_DATA_KIND_MAP[kind];
}

/** Normalisasi nilai mentah dari body JSON sesuai definisi field. */
function coerceValue(field: FieldDef, raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === '') {
    if (field.type === 'stringArray') return [];
    if (field.type === 'boolean') return undefined;
    return null;
  }
  switch (field.type) {
    case 'string':
    case 'text':
    case 'enum': {
      const s = String(raw).trim();
      return s === '' ? null : s;
    }
    case 'number':
    case 'float': {
      const n = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(n) ? n : raw;
    }
    case 'boolean':
      return raw === true || raw === 'true' || raw === 1;
    case 'stringArray': {
      if (Array.isArray(raw)) {
        return [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
      }
      return [...new Set(String(raw).split(',').map((x) => x.trim()).filter(Boolean))];
    }
    default:
      return raw;
  }
}

const CODE_PATTERN = /^[A-Z0-9_]+$/;

/**
 * Validasi + normalisasi input create/update. `isCreate=true` mewajibkan
 * field required; update hanya memvalidasi field yang dikirim.
 * Melempar MasterDataError (400) dengan pesan Bahasa Indonesia.
 */
export async function validateMasterDataInput(
  kind: MasterDataKind,
  input: Record<string, unknown>,
  isCreate: boolean,
): Promise<Record<string, unknown>> {
  const def = kindDef(kind);
  const out: Record<string, unknown> = {};
  for (const field of def.fields) {
    const raw = input[field.key];
    const present = raw !== undefined;
    if (!present) {
      if (isCreate && field.required) {
        throw new MasterDataError(`${field.label} wajib diisi.`);
      }
      continue;
    }
    const value = coerceValue(field, raw);
    if (field.required && (value === null || value === '' || (Array.isArray(value) && value.length === 0))) {
      throw new MasterDataError(`${field.label} wajib diisi.`);
    }
    if (value === null || value === undefined) {
      out[field.key] = null;
      continue;
    }
    if ((field.type === 'string' || field.type === 'text' || field.type === 'enum') && typeof value === 'string') {
      if (field.maxLength && value.length > field.maxLength) {
        throw new MasterDataError(`${field.label} maksimal ${field.maxLength} karakter.`);
      }
    }
    if ((field.type === 'number' || field.type === 'float') && typeof value === 'number') {
      if (!Number.isFinite(value)) throw new MasterDataError(`${field.label} harus berupa angka.`);
      if (field.type === 'number' && !Number.isInteger(value)) {
        throw new MasterDataError(`${field.label} harus berupa bilangan bulat.`);
      }
      if (field.min !== undefined && value < field.min) {
        throw new MasterDataError(`${field.label} minimal ${field.min}.`);
      }
      if (field.max !== undefined && value > field.max) {
        throw new MasterDataError(`${field.label} maksimal ${field.max}.`);
      }
    }
    if (field.type === 'enum' && field.options && typeof value === 'string') {
      if (!field.options.some((o) => o.value === value)) {
        throw new MasterDataError(`${field.label} tidak valid: ${value}.`);
      }
    }
    out[field.key] = value;
  }

  // --- Aturan khusus per jenis ---
  if (kind === 'industries' || kind === 'business-types' || kind === 'entity-types' || kind === 'compression-profiles') {
    if (out.code !== undefined && out.code !== null) {
      const code = String(out.code).toUpperCase();
      if (!CODE_PATTERN.test(code)) {
        throw new MasterDataError('Kode hanya boleh huruf kapital, angka, dan underscore (mis. FNB, PT, PDF_SCAN).');
      }
      out.code = code;
    }
  }
  if (kind === 'industries' && isCreate) {
    if (!out.slug && out.code) {
      out.slug = String(out.code).toLowerCase().replace(/_/g, '-');
    }
    if (out.slug) out.slug = String(out.slug).toLowerCase().trim();
  }
  if (kind === 'document-requirements') {
    if (out.docType !== undefined && out.docType !== null) {
      const docType = String(out.docType).toUpperCase();
      if (!CODE_PATTERN.test(docType)) {
        throw new MasterDataError('Kode dokumen hanya boleh huruf kapital, angka, dan underscore.');
      }
      out.docType = docType;
    }
    if (out.entityTypeCode !== undefined && out.entityTypeCode !== null) {
      const exists = await masterPrisma.masterBusinessEntityType.findUnique({
        where: { code: String(out.entityTypeCode) },
        select: { id: true },
      });
      if (!exists) {
        throw new MasterDataError(`Bentuk badan usaha tidak ditemukan: ${out.entityTypeCode}.`);
      }
    }
    if (out.maxBytes !== undefined && out.maxBytes !== null && typeof out.maxBytes === 'number' && out.maxBytes <= 0) {
      throw new MasterDataError('Ukuran maks harus lebih dari 0 byte.');
    }
  }
  if (kind === 'verification-policies') {
    if (out.key !== undefined && out.key !== null) {
      const key = String(out.key).toUpperCase();
      if (!CODE_PATTERN.test(key)) {
        throw new MasterDataError('Kunci kebijakan hanya boleh huruf kapital, angka, dan underscore.');
      }
      out.key = key;
    }
  }
  return out;
}

async function nextSortOrder(kind: MasterDataKind): Promise<number> {
  const last = await delegate(kind).findFirst({
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  return (last?.sortOrder ?? -1) + 1;
}

async function writeAudit(
  actorUserId: string,
  kind: MasterDataKind,
  verb: 'CREATE' | 'UPDATE' | 'DEACTIVATE' | 'ACTIVATE',
  row: any,
  changes?: Record<string, unknown>,
): Promise<void> {
  const label =
    row.code ?? row.key ?? row.docType ?? row.name ?? row.id;
  await masterPrisma.platformAuditLog.create({
    data: {
      actorUserId,
      action: `${AUDIT_ACTION[kind]}_${verb}`,
      tenantId: null,
      metadata: JSON.stringify({
        kind,
        id: row.id,
        label,
        changes: changes ?? null,
      }),
    },
  });
}

function isUniqueError(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    (e as { code?: unknown }).code === 'P2002'
  );
}

export interface ListMasterDataOptions {
  q?: string;
  isActive?: boolean | null;
  page?: number;
  perPage?: number;
}

export async function listMasterData(kind: MasterDataKind, opts: ListMasterDataOptions = {}) {
  const def = kindDef(kind);
  const page = Math.max(1, opts.page ?? 1);
  const perPage = Math.min(100, Math.max(1, opts.perPage ?? 20));
  const where: Record<string, unknown> = {};
  if (opts.isActive !== undefined && opts.isActive !== null) {
    where.isActive = opts.isActive;
  }
  const q = (opts.q ?? '').trim();
  if (q) {
    where.OR = def.searchFields.map((f) => ({
      [f]: { contains: q, mode: 'insensitive' },
    }));
  }
  const [total, items] = await Promise.all([
    delegate(kind).count({ where }),
    delegate(kind).findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      skip: (page - 1) * perPage,
      take: perPage,
    }),
  ]);
  return {
    items,
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export async function getMasterDataRow(kind: MasterDataKind, id: string) {
  return delegate(kind).findUnique({ where: { id } });
}

export async function createMasterDataRow(
  kind: MasterDataKind,
  input: Record<string, unknown>,
  actorUserId: string,
) {
  const data = await validateMasterDataInput(kind, input, true);
  // Default: isActive=true, sortOrder = max+1.
  if (data.isActive === undefined || data.isActive === null) data.isActive = true;
  if (data.sortOrder === undefined || data.sortOrder === null) {
    data.sortOrder = await nextSortOrder(kind);
  }
  // Default boolean lain = false bila tidak dikirim (bukan null).
  for (const f of kindDef(kind).fields) {
    if (f.type === 'boolean' && (data[f.key] === undefined || data[f.key] === null)) {
      data[f.key] = false;
    }
  }
  // Duplikat syarat dokumen: @@unique (businessType, entityTypeCode,
  // docType) TIDAK menangkap duplikat bila entityTypeCode NULL — Postgres
  // menganggap NULL berbeda (catatan yang sama di seed Fase 5). Periksa
  // eksplisit sebelum create (pola findFirst seed-document-management).
  if (kind === 'document-requirements') {
    const dup = await masterPrisma.documentRequirement.findFirst({
      where: {
        businessType: data.businessType as string,
        entityTypeCode: (data.entityTypeCode as string | null) ?? null,
        docType: data.docType as string,
      },
      select: { id: true },
    });
    if (dup) {
      throw new MasterDataError(
        'Syarat dokumen yang sama sudah ada untuk jenis usaha / bentuk badan ini (duplikat tidak diizinkan).',
        409,
      );
    }
  }
  try {
    const row = await masterPrisma.$transaction(async (tx: any) => {
      if (kind === 'verification-policies' && data.isDefault === true) {
        await tx.companyVerificationPolicy.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx[MODEL_BY_KIND[kind]].create({ data });
    });
    await writeAudit(actorUserId, kind, 'CREATE', row, data);
    return row;
  } catch (e) {
    if (isUniqueError(e)) {
      throw new MasterDataError('Data dengan kode/kunci yang sama sudah ada (duplikat tidak diizinkan).', 409);
    }
    throw e;
  }
}

export async function updateMasterDataRow(
  kind: MasterDataKind,
  id: string,
  input: Record<string, unknown>,
  actorUserId: string,
) {
  const existing = await delegate(kind).findUnique({ where: { id } });
  if (!existing) throw new MasterDataError('Data tidak ditemukan.', 404);
  const data = await validateMasterDataInput(kind, input, false);
  // Field readOnlyOnEdit tidak boleh berubah.
  for (const f of kindDef(kind).fields) {
    if (f.readOnlyOnEdit && data[f.key] !== undefined && String(data[f.key]) !== String(existing[f.key] ?? '')) {
      throw new MasterDataError(`${f.label} tidak bisa diubah setelah dibuat.`);
    }
    if (f.readOnlyOnEdit) delete data[f.key];
  }
  if (Object.keys(data).length === 0) return existing;
  const wasActive = existing.isActive === true;
  // Menonaktifkan kebijakan default ikut mencabut status default-nya.
  if (kind === 'verification-policies' && data.isActive === false) {
    data.isDefault = false;
  }
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(data)) {
    if (JSON.stringify(existing[k]) !== JSON.stringify(v)) {
      changes[k] = { from: existing[k] ?? null, to: v ?? null };
    }
  }
  try {
    const row = await masterPrisma.$transaction(async (tx: any) => {
      if (kind === 'verification-policies' && data.isDefault === true) {
        await tx.companyVerificationPolicy.updateMany({
          where: { isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx[MODEL_BY_KIND[kind]].update({ where: { id }, data });
    });
    const verb =
      data.isActive === false && wasActive
        ? 'DEACTIVATE'
        : data.isActive === true && !wasActive
          ? 'ACTIVATE'
          : 'UPDATE';
    await writeAudit(actorUserId, kind, verb, row, changes);
    return row;
  } catch (e) {
    if (isUniqueError(e)) {
      throw new MasterDataError('Data dengan kode/kunci yang sama sudah ada (duplikat tidak diizinkan).', 409);
    }
    throw e;
  }
}

/**
 * Kebijakan verifikasi aktif (default aktif, fallback baris aktif pertama,
 * lalu null bila belum ada kebijakan sama sekali). READ-ONLY — untuk
 * wiring Fase 9; Fase 8 tidak mengubah alur verifikasi.
 */
export async function getActiveVerificationPolicy() {
  const def = await masterPrisma.companyVerificationPolicy.findFirst({
    where: { isDefault: true, isActive: true },
    orderBy: { sortOrder: 'asc' },
  });
  if (def) return def;
  return masterPrisma.companyVerificationPolicy.findFirst({
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
  });
}
