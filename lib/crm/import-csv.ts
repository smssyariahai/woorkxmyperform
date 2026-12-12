// Impor CSV pelanggan CRM Fase 3 (2026-12-11): parse aman RFC4180,
// pemetaan kolom eksplisit, pratinjau sebelum commit (valid /
// duplikat dalam file / duplikat data lama / error per baris),
// perilaku duplikat eksplisit (skip|update|create), idempotensi
// batch agar retry tidak menggandakan.
//
// Batas: 1 MB teks, 1000 baris data. Mode 'create' (tetap buat
// walau duplikat) hanya berhasil bila indeks unik parsial tidak
// terpasang; bila terpasang baris itu error jujur per baris.
import { normalizeEmail, normalizePhone } from './duplicates';
import { customerIdentityData } from './identity';
import { resolveCompanyByName } from './companies';
import { listFieldDefs, setCustomerCustomValues, validateCustomValue } from './custom-fields';
import { syncCustomerTags } from './tags';
import { CUSTOMER_STAGES } from './pipeline';

export const IMPORT_MAX_BYTES = 1024 * 1024;
export const IMPORT_MAX_ROWS = 1000;
export type ImportMode = 'skip' | 'update' | 'create';

/** Parser CSV RFC4180 (kutip, koma/titik-koma, CRLF, BOM). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  // Deteksi pemisah dari baris pertama di luar kutip.
  const firstLine = src.split(/\r\n|\r|\n/)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === delimiter) { row.push(cell); cell = ''; continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
      continue;
    }
    cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const HEADER_ALIASES: Record<string, string[]> = {
  name: ['nama', 'name', 'nama pelanggan', 'pelanggan'],
  phone: ['telepon', 'phone', 'nomor telepon', 'no telepon', 'whatsapp', 'nomor whatsapp', 'no wa', 'hp', 'nomor hp'],
  email: ['email', 'e-mail', 'surel'],
  company: ['perusahaan', 'company', 'nama perusahaan'],
  tags: ['label', 'tag', 'tags'],
  owner: ['pemilik', 'owner', 'pic'],
  stage: ['tahap', 'stage', 'status'],
  source: ['sumber', 'source'],
  score: ['skor', 'score'],
};

export interface ImportMapping {
  /** field -> indeks kolom (0-based) */
  [field: string]: number;
}

/** Pemetaan otomatis dari header; custom field dicocokkan label/key. */
export function detectMapping(
  headers: string[],
  customDefs: Array<{ key: string; label: string }> = [],
): ImportMapping {
  const mapping: ImportMapping = {};
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = normalized.findIndex((h) => aliases.includes(h));
    if (idx >= 0) mapping[field] = idx;
  }
  for (const def of customDefs) {
    const idx = normalized.findIndex(
      (h) => h === def.label.trim().toLowerCase() || h === def.key.toLowerCase(),
    );
    if (idx >= 0) mapping[`custom:${def.key}`] = idx;
  }
  return mapping;
}

export interface ImportRowPreview {
  rowNumber: number; // 1-based baris data
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  status: 'valid' | 'duplicate_file' | 'duplicate_existing' | 'error';
  errors: string[];
  existingCustomerId?: string;
  duplicateOfRow?: number;
}

interface PreparedRow extends ImportRowPreview {
  tags: string[];
  ownerRaw: string | null;
  stage: string | null;
  source: string | null;
  score: string | null;
  customValues: Record<string, unknown>;
}

export interface ImportClient {
  customer: {
    findMany(args: any): Promise<any[]>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
  company: any;
  customerCustomFieldDef: any;
  customerCustomValue: any;
  customerImportBatch: {
    findFirst(args: any): Promise<any>;
    create(args: any): Promise<any>;
  };
  tag: any;
  customerTag: any;
}

async function prepareRows(
  client: ImportClient,
  organizationId: string,
  csvText: string,
  mappingOverride?: ImportMapping,
): Promise<
  | { ok: true; headers: string[]; mapping: ImportMapping; rows: PreparedRow[] }
  | { ok: false; error: string }
> {
  if (Buffer.byteLength(csvText, 'utf8') > IMPORT_MAX_BYTES) {
    return { ok: false, error: 'File CSV maksimal 1 MB.' };
  }
  const parsed = parseCsv(csvText);
  if (parsed.length < 2) return { ok: false, error: 'CSV harus punya baris header dan minimal satu baris data.' };
  const headers = parsed[0].map((h) => h.trim());
  const dataRows = parsed.slice(1);
  if (dataRows.length > IMPORT_MAX_ROWS) {
    return { ok: false, error: `CSV maksimal ${IMPORT_MAX_ROWS} baris data.` };
  }
  const defs = (await listFieldDefs(client as any, organizationId, false)) as any[];
  const mapping = mappingOverride ?? detectMapping(headers, defs);
  if (mapping.name === undefined) {
    return { ok: false, error: 'Kolom nama tidak ditemukan. Header wajib memuat kolom "Nama".' };
  }
  for (const [field, idx] of Object.entries(mapping)) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) {
      return { ok: false, error: `Pemetaan kolom "${field}" tidak valid.` };
    }
  }
  const defByKey = new Map(defs.map((d: any) => [d.key, d]));
  const cell = (row: string[], field: string): string | null => {
    const idx = mapping[field];
    if (idx === undefined) return null;
    const v = (row[idx] ?? '').trim();
    return v || null;
  };

  const rows: PreparedRow[] = dataRows.map((raw, i) => {
    const errors: string[] = [];
    const name = cell(raw, 'name') ?? '';
    if (name.length < 2) errors.push('Nama minimal 2 karakter.');
    if (name.length > 100) errors.push('Nama maksimal 100 karakter.');
    const phoneRaw = cell(raw, 'phone');
    const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
    if (phoneRaw && !phone) errors.push('Nomor telepon tidak valid.');
    const emailRaw = cell(raw, 'email');
    const email = emailRaw ? normalizeEmail(emailRaw) : null;
    if (emailRaw && (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
      errors.push('Format email tidak valid.');
    }
    const stage = cell(raw, 'stage');
    if (stage && !(CUSTOMER_STAGES as readonly string[]).includes(stage)) {
      errors.push(`Tahap "${stage}" tidak dikenal.`);
    }
    const score = cell(raw, 'score');
    if (score && !['Tinggi', 'Sedang', 'Rendah'].includes(score)) {
      errors.push(`Skor "${score}" tidak dikenal.`);
    }
    const customValues: Record<string, unknown> = {};
    for (const field of Object.keys(mapping)) {
      if (!field.startsWith('custom:')) continue;
      const key = field.slice('custom:'.length);
      const def = defByKey.get(key);
      const v = cell(raw, field);
      if (!def) { errors.push(`Field custom "${key}" tidak dikenal/nonaktif.`); continue; }
      if (v === null) continue;
      const validated = validateCustomValue(def, v);
      if (!validated.ok) errors.push(validated.error);
      else customValues[key] = validated.value;
    }
    return {
      rowNumber: i + 1,
      name,
      phone,
      email,
      company: cell(raw, 'company'),
      status: errors.length ? 'error' : 'valid',
      errors,
      tags: (cell(raw, 'tags') ?? '').split(/[|]/).map((t) => t.trim()).filter(Boolean).slice(0, 20),
      ownerRaw: cell(raw, 'owner'),
      stage,
      source: cell(raw, 'source'),
      score,
      customValues,
    };
  });

  // Duplikat dalam file (telepon/email ternormalisasi sama).
  const seenPhone = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  for (const r of rows) {
    if (r.status === 'error') continue;
    const dupOf =
      (r.phone && seenPhone.get(r.phone)) || (r.email && seenEmail.get(r.email)) || undefined;
    if (dupOf) {
      r.status = 'duplicate_file';
      r.duplicateOfRow = dupOf;
    } else {
      if (r.phone) seenPhone.set(r.phone, r.rowNumber);
      if (r.email) seenEmail.set(r.email, r.rowNumber);
    }
  }

  // Duplikat data lama: satu query terindeks atas kolom ternormalisasi.
  const phones = [...new Set(rows.map((r) => r.phone).filter(Boolean))] as string[];
  const emails = [...new Set(rows.map((r) => r.email).filter(Boolean))] as string[];
  if (phones.length || emails.length) {
    const existing = await client.customer.findMany({
      where: {
        organizationId,
        OR: [
          ...(phones.length ? [{ phoneNormalized: { in: phones } }] : []),
          ...(emails.length ? [{ emailNormalized: { in: emails } }] : []),
        ],
      },
      select: { id: true, phoneNormalized: true, emailNormalized: true },
    });
    const byPhone = new Map(existing.map((c: any) => [c.phoneNormalized, c.id]));
    const byEmail = new Map(existing.map((c: any) => [c.emailNormalized, c.id]));
    for (const r of rows) {
      if (r.status !== 'valid') continue;
      const id = (r.phone && byPhone.get(r.phone)) || (r.email && byEmail.get(r.email));
      if (id) {
        r.status = 'duplicate_existing';
        r.existingCustomerId = id;
      }
    }
  }
  return { ok: true, headers, mapping, rows };
}

export async function previewImport(
  client: ImportClient,
  organizationId: string,
  csvText: string,
  mappingOverride?: ImportMapping,
) {
  const prepared = await prepareRows(client, organizationId, csvText, mappingOverride);
  if (!prepared.ok) return prepared;
  const { headers, mapping, rows } = prepared;
  return {
    ok: true as const,
    headers,
    mapping,
    total: rows.length,
    summary: {
      valid: rows.filter((r) => r.status === 'valid').length,
      duplicateFile: rows.filter((r) => r.status === 'duplicate_file').length,
      duplicateExisting: rows.filter((r) => r.status === 'duplicate_existing').length,
      error: rows.filter((r) => r.status === 'error').length,
    },
    rows: rows.map(({ tags, ownerRaw, stage, source, score, customValues, ...rest }) => rest),
  };
}

export interface ImportCommitResult {
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  rows: Array<{ rowNumber: number; outcome: string; customerId?: string; error?: string }>;
  idempotentReplay?: boolean;
}

/**
 * Commit impor. ownerResolver: nama/email pemilik -> userId anggota
 * aktif atau null (baris dengan pemilik tak dikenal = error baris,
 * tidak diam-diam dialihkan). Idempotency: kunci sama + org sama
 * mengembalikan hasil tersimpan tanpa menulis ulang.
 */
export async function commitImport(
  client: ImportClient,
  organizationId: string,
  actorId: string,
  csvText: string,
  mode: ImportMode,
  idempotencyKey: string,
  ownerResolver: (raw: string) => Promise<string | null>,
  mappingOverride?: ImportMapping,
): Promise<{ ok: true; result: ImportCommitResult } | { ok: false; error: string }> {
  if (!['skip', 'update', 'create'].includes(mode)) {
    return { ok: false, error: 'Perilaku duplikat harus skip, update, atau create.' };
  }
  if (!idempotencyKey || idempotencyKey.length > 100) {
    return { ok: false, error: 'Kunci idempotensi wajib (maksimal 100 karakter).' };
  }
  const prior = await client.customerImportBatch.findFirst({
    where: { organizationId, idempotencyKey },
  });
  if (prior) {
    return { ok: true, result: { ...(prior.result as ImportCommitResult), idempotentReplay: true } };
  }
  const prepared = await prepareRows(client, organizationId, csvText, mappingOverride);
  if (!prepared.ok) return prepared;

  const result: ImportCommitResult = { created: 0, updated: 0, skipped: 0, errors: 0, rows: [] };
  for (const r of prepared.rows) {
    const fail = (error: string) => {
      result.errors++;
      result.rows.push({ rowNumber: r.rowNumber, outcome: 'error', error });
    };
    if (r.status === 'error') { fail(r.errors.join(' ')); continue; }
    if (r.status === 'duplicate_file' && mode !== 'create') {
      result.skipped++;
      result.rows.push({ rowNumber: r.rowNumber, outcome: 'skipped_duplicate_file' });
      continue;
    }
    if (r.status === 'duplicate_existing' && mode === 'skip') {
      result.skipped++;
      result.rows.push({ rowNumber: r.rowNumber, outcome: 'skipped_duplicate_existing', customerId: r.existingCustomerId });
      continue;
    }
    let ownerId: string | null = actorId;
    if (r.ownerRaw) {
      ownerId = await ownerResolver(r.ownerRaw);
      if (!ownerId) { fail(`Pemilik "${r.ownerRaw}" bukan anggota aktif kantor.`); continue; }
    }
    try {
      const company = r.company
        ? await resolveCompanyByName(client as any, organizationId, r.company)
        : null;
      const data: Record<string, unknown> = {
        name: r.name,
        phone: r.phone,
        email: r.email,
        ...customerIdentityData({ phone: r.phone, email: r.email }),
        company: company?.name ?? r.company,
        companyId: company?.id ?? null,
        stage: r.stage ?? 'Baru',
        source: r.source ?? 'Impor CSV',
        score: r.score,
        ownerId,
      };
      let customer: any;
      let outcome: string;
      if (r.status === 'duplicate_existing' && mode === 'update' && r.existingCustomerId) {
        // Update tidak mengosongkan field lama dengan kosong dari CSV.
        const updateData: Record<string, unknown> = { name: r.name };
        if (r.phone) { updateData.phone = r.phone; updateData.phoneNormalized = r.phone; }
        if (r.email) { updateData.email = r.email; updateData.emailNormalized = r.email; }
        if (company) { updateData.company = company.name; updateData.companyId = company.id; }
        if (r.stage) updateData.stage = r.stage;
        if (r.source) updateData.source = r.source;
        if (r.score) updateData.score = r.score;
        if (r.ownerRaw) updateData.ownerId = ownerId;
        customer = await client.customer.update({ where: { id: r.existingCustomerId }, data: updateData });
        outcome = 'updated';
        result.updated++;
      } else {
        customer = await client.customer.create({ data: { organizationId, ...data } });
        outcome = 'created';
        result.created++;
      }
      if (r.tags.length) {
        await syncCustomerTags(client as any, organizationId, customer.id, r.tags);
      }
      if (Object.keys(r.customValues).length) {
        const cv = await setCustomerCustomValues(client as any, organizationId, customer.id, r.customValues);
        if (!cv.ok) {
          // Pelanggan sudah tertulis; laporkan jujur sebagai error baris.
          fail(`Pelanggan tersimpan tetapi field custom gagal: ${cv.error}`);
          continue;
        }
      }
      result.rows.push({ rowNumber: r.rowNumber, outcome, customerId: customer.id });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        fail('Telepon/email sudah dipakai pelanggan lain (indeks unik) — baris tidak dibuat.');
      } else {
        fail('Gagal menyimpan baris ini.');
      }
    }
  }
  await client.customerImportBatch.create({
    data: { organizationId, idempotencyKey, mode, createdById: actorId, result: result as any },
  });
  return { ok: true, result };
}
