// Objek Company CRM Fase 3 (2026-12-11): CRUD tenant-scoped,
// get-or-create dari nama (form pelanggan + impor CSV), detail
// dengan pelanggan terkait + agregat aman (hitungan saja).
import { cleanCompanyName, normalizeCompanyName } from './identity';

export interface CompanyClient {
  company: {
    findFirst(args: any): Promise<any>;
    findMany(args: any): Promise<any[]>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
    delete(args: any): Promise<any>;
    count(args: any): Promise<number>;
  };
  customer: {
    count(args: any): Promise<number>;
    findMany(args: any): Promise<any[]>;
    groupBy(args: any): Promise<any[]>;
  };
}

export interface CompanyInput {
  name: string;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}

function clean(v: string | null | undefined, max = 300): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().slice(0, max);
  return s || null;
}

export function validateCompanyInput(body: any): { ok: true; data: CompanyInput } | { ok: false; error: string } {
  const name = cleanCompanyName(body?.name);
  if (!name || name.length < 2) return { ok: false, error: 'Nama perusahaan minimal 2 karakter.' };
  if (name.length > 150) return { ok: false, error: 'Nama perusahaan maksimal 150 karakter.' };
  const email = clean(body?.email, 150);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, error: 'Format email perusahaan tidak valid.' };
  }
  return {
    ok: true,
    data: {
      name,
      industry: clean(body?.industry, 100),
      website: clean(body?.website, 300),
      phone: clean(body?.phone, 30),
      email,
      address: clean(body?.address, 500),
      notes: clean(body?.notes, 2000),
    },
  };
}

export async function listCompanies(
  client: CompanyClient,
  organizationId: string,
  q?: string,
): Promise<any[]> {
  const rows = await client.company.findMany({
    where: {
      organizationId,
      ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    },
    orderBy: { name: 'asc' },
    take: 200,
  });
  if (rows.length === 0) return [];
  const counts = await client.customer.groupBy({
    by: ['companyId'],
    where: { organizationId, companyId: { in: rows.map((r: any) => r.id) } },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c: any) => [c.companyId, c._count._all]));
  return rows.map((r: any) => ({ ...r, customerCount: byId.get(r.id) ?? 0 }));
}

export async function createCompany(
  client: CompanyClient,
  organizationId: string,
  input: CompanyInput,
): Promise<{ ok: true; company: any } | { ok: false; error: string; existingId?: string }> {
  const normalizedName = normalizeCompanyName(input.name)!;
  const existing = await client.company.findFirst({
    where: { organizationId, normalizedName },
    select: { id: true },
  });
  if (existing) {
    return { ok: false, error: 'Perusahaan dengan nama yang sama sudah ada.', existingId: existing.id };
  }
  const company = await client.company.create({
    data: { organizationId, ...input, normalizedName },
  });
  return { ok: true, company };
}

/** Get-or-create berdasarkan nama ternormalisasi (impor/form). */
export async function resolveCompanyByName(
  client: CompanyClient,
  organizationId: string,
  rawName: string | null | undefined,
): Promise<any | null> {
  const name = cleanCompanyName(rawName);
  const normalizedName = normalizeCompanyName(rawName);
  if (!name || !normalizedName) return null;
  const existing = await client.company.findFirst({
    where: { organizationId, normalizedName },
  });
  if (existing) return existing;
  try {
    return await client.company.create({
      data: { organizationId, name, normalizedName },
    });
  } catch (e: any) {
    // Race dua buat bersamaan: unik (org, normalizedName) menang satu.
    if (e?.code === 'P2002') {
      return client.company.findFirst({ where: { organizationId, normalizedName } });
    }
    throw e;
  }
}

export async function getCompanyDetail(
  client: CompanyClient,
  organizationId: string,
  id: string,
): Promise<any | null> {
  const company = await client.company.findFirst({ where: { id, organizationId } });
  if (!company) return null;
  const [customers, customerCount, byStage] = await Promise.all([
    client.customer.findMany({
      where: { organizationId, companyId: id },
      select: { id: true, name: true, phone: true, email: true, stage: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    }),
    client.customer.count({ where: { organizationId, companyId: id } }),
    client.customer.groupBy({
      by: ['stage'],
      where: { organizationId, companyId: id },
      _count: { _all: true },
    }),
  ]);
  return {
    ...company,
    customerCount,
    customers: customers.map((c: any) => ({
      ...c,
      phone: c.phone && /^meta:/i.test(c.phone) ? null : c.phone,
    })),
    stageCounts: byStage.map((s: any) => ({ stage: s.stage, total: s._count._all })),
  };
}

export async function updateCompany(
  client: CompanyClient,
  organizationId: string,
  id: string,
  input: Partial<CompanyInput>,
): Promise<{ ok: true; company: any } | { ok: false; error: string; status: number }> {
  const existing = await client.company.findFirst({ where: { id, organizationId } });
  if (!existing) return { ok: false, error: 'Perusahaan tidak ditemukan.', status: 404 };
  const data: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = cleanCompanyName(input.name);
    if (!name || name.length < 2) return { ok: false, error: 'Nama perusahaan minimal 2 karakter.', status: 422 };
    const normalizedName = normalizeCompanyName(name)!;
    const clash = await client.company.findFirst({
      where: { organizationId, normalizedName, id: { not: id } },
      select: { id: true },
    });
    if (clash) return { ok: false, error: 'Perusahaan dengan nama yang sama sudah ada.', status: 409 };
    data.name = name;
    data.normalizedName = normalizedName;
  }
  for (const k of ['industry', 'website', 'phone', 'email', 'address', 'notes'] as const) {
    if (input[k] !== undefined) data[k] = clean(input[k], k === 'notes' ? 2000 : 500);
  }
  const company = await client.company.update({ where: { id }, data });
  return { ok: true, company };
}

/** Hapus perusahaan: pelanggan terkait dilepas (FK SetNull), tidak ikut terhapus. */
export async function deleteCompany(
  client: CompanyClient,
  organizationId: string,
  id: string,
): Promise<{ ok: true; unlinkedCustomers: number } | { ok: false; error: string; status: number }> {
  const existing = await client.company.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!existing) return { ok: false, error: 'Perusahaan tidak ditemukan.', status: 404 };
  const unlinkedCustomers = await client.customer.count({
    where: { organizationId, companyId: id },
  });
  await client.company.delete({ where: { id } });
  return { ok: true, unlinkedCustomers };
}
