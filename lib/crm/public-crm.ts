// Layanan CRUD pelanggan/lead/deal untuk API publik CRM v1 (Fase 5).
// Memakai ulang validasi bisnis yang sama dengan UI internal: skema
// customerSchema, peringatan duplikat + indeks unik, Company tertaut,
// field custom bertipe, label, pemilik anggota aktif, sinkronisasi satu
// pipeline, riwayat stage, otomasi CRM. Respons diminimalkan (tanpa
// meta internal, identitas kanal, foto, catatan). Setiap tulis memicu
// webhook keluar + Activity + audit (aktor = API key, tanpa secret).
import { audit } from '../audit';
import { customerSchema } from '../validation';
import { isAssignableMember } from './assignment';
import { resolveCompanyByName } from './companies';
import {
  getCustomerCustomValues,
  setCustomerCustomValues,
  validateCustomerCustomValuesInput,
} from './custom-fields';
import { createDeal, updateDeal, type DealClient } from './deals';
import { findDuplicateCustomers, type DuplicateClient } from './duplicates';
import { customerIdentityData } from './identity';
import {
  applyCustomerStageToLead,
  CUSTOMER_STAGE_FILTER_VALUES,
  syncCustomerStageFromLead,
  type PipelineClient,
} from './pipeline';
import type { PublicApiContext } from './public-api';
import { recordStageEvent } from './stage-events';
import { getCustomerTags, syncCustomerTags } from './tags';
import { emitCrmWebhookEvent } from './webhooks';

export class PublicCrmError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(message: string, status = 422, code = 'VALIDATION_ERROR', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function actorOf(ctx: PublicApiContext): string {
  return `api:${ctx.apiKeyId}`;
}

async function afterWrite(
  ctx: PublicApiContext,
  args: {
    customerId: string;
    activityType: string;
    title: string;
    description: string;
    auditAction: string;
  },
): Promise<void> {
  await ctx.client.activity
    .create({
      data: {
        organizationId: ctx.organizationId,
        customerId: args.customerId,
        actorId: actorOf(ctx),
        type: args.activityType,
        title: args.title,
        description: args.description,
      },
    })
    .catch(() => null);
  await audit({
    organizationId: ctx.organizationId,
    userId: null,
    action: args.auditAction,
    module: 'CRM',
    description: `${args.description} (via API key "${ctx.apiKeyName}" ${ctx.keyPrefix})`,
  });
}

export function shapeCustomer(c: any, tags?: Array<{ id: string; name: string }>, customValues?: unknown) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone && /^meta:/i.test(c.phone) ? null : (c.phone ?? null),
    email: c.email ?? null,
    company: c.companyRel?.name ?? c.company ?? null,
    companyId: c.companyId ?? null,
    industry: c.industry ?? null,
    source: c.source ?? null,
    stage: c.stage,
    score: c.score ?? null,
    business: c.business ?? null,
    interest: c.interest ?? null,
    budget: c.budget ?? null,
    ownerId: c.ownerId ?? null,
    waOptOut: !!c.waOptOut,
    ...(tags ? { tags: tags.map((t) => t.name) } : {}),
    ...(customValues !== undefined ? { customValues } : {}),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function shapeLead(l: any) {
  return {
    id: l.id,
    customerId: l.customerId,
    customerName: l.customer?.name ?? null,
    stageId: l.stageId,
    stage: l.stage?.name ?? null,
    ownerId: l.ownerId ?? null,
    value: l.value ?? null,
    score: l.score ?? null,
    source: l.source ?? null,
    notes: l.notes ?? null,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}

export function shapeDeal(d: any) {
  return {
    id: d.id,
    customerId: d.customerId,
    customerName: d.customer?.name ?? null,
    title: d.title,
    value: d.value ?? null,
    stageId: d.stageId,
    stage: d.stage?.name ?? null,
    status: d.status,
    ownerId: d.ownerId ?? null,
    expectedCloseAt: d.expectedCloseAt ?? null,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Pelanggan
// ---------------------------------------------------------------------------
export async function listPublicCustomers(
  ctx: PublicApiContext,
  params: URLSearchParams,
  page: number,
  perPage: number,
) {
  const where: any = { organizationId: ctx.organizationId };
  const q = params.get('q')?.trim();
  if (q) {
    if (q.length > 100) throw new PublicCrmError('Parameter q terlalu panjang.', 422);
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q } },
      { company: { contains: q, mode: 'insensitive' } },
    ];
  }
  const stage = params.get('stage');
  if (stage) {
    if (!CUSTOMER_STAGE_FILTER_VALUES.includes(stage)) {
      throw new PublicCrmError('Parameter stage tidak dikenal.', 422);
    }
    where.stage = stage;
  }
  const ownerId = params.get('owner_id');
  if (ownerId) where.ownerId = ownerId.slice(0, 64);
  const source = params.get('source');
  if (source) where.source = source.slice(0, 100);
  const updatedSince = params.get('updated_since');
  if (updatedSince) {
    const d = new Date(updatedSince);
    if (Number.isNaN(d.getTime())) throw new PublicCrmError('Parameter updated_since tidak valid.', 422);
    where.updatedAt = { gte: d };
  }
  const [total, rows] = await Promise.all([
    ctx.client.customer.count({ where }),
    ctx.client.customer.findMany({
      where,
      include: { tags: { include: { tag: true } }, companyRel: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * perPage,
      take: perPage,
    }),
  ]);
  return {
    items: rows.map((c: any) => shapeCustomer(c, c.tags.map((t: any) => t.tag))),
    page,
    perPage,
    total,
    totalPages: Math.ceil(total / perPage),
  };
}

export async function getPublicCustomer(ctx: PublicApiContext, id: string) {
  const row = await ctx.client.customer.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { companyRel: { select: { id: true, name: true } } },
  });
  if (!row) return null;
  const [tags, customValues] = await Promise.all([
    getCustomerTags(ctx.client, row.id),
    getCustomerCustomValues(ctx.client, ctx.organizationId, row.id),
  ]);
  return shapeCustomer(row, tags, customValues);
}

async function resolveCompanyPatch(
  ctx: PublicApiContext,
  d: { companyId?: string | null; companyName?: string | null; company?: string | null },
  mode: 'create' | 'update',
): Promise<{ companyId?: string | null; company?: string | null }> {
  if (d.companyId !== undefined) {
    if (!d.companyId) return { companyId: null, company: null };
    const company = await ctx.client.company.findFirst({
      where: { id: d.companyId, organizationId: ctx.organizationId },
      select: { id: true, name: true },
    });
    if (!company) throw new PublicCrmError('Perusahaan tidak ditemukan di kantor ini.', 422);
    return { companyId: company.id, company: company.name };
  }
  if (d.companyName !== undefined || d.company !== undefined) {
    const rawName = (d.companyName ?? d.company)?.trim() || null;
    if (!rawName) return mode === 'update' ? { companyId: null, company: null } : { company: null };
    const company = await resolveCompanyByName(ctx.client, ctx.organizationId, rawName);
    return { companyId: company?.id ?? null, company: company?.name ?? rawName };
  }
  return {};
}

export async function createPublicCustomer(ctx: PublicApiContext, body: any) {
  const parsed = customerSchema.safeParse(body);
  if (!parsed.success) {
    throw new PublicCrmError('Data tidak valid.', 422, 'VALIDATION_ERROR', parsed.error.flatten().fieldErrors);
  }
  const d = parsed.data;
  if (d.stage && !CUSTOMER_STAGE_FILTER_VALUES.includes(d.stage)) {
    throw new PublicCrmError('Tahap pelanggan tidak dikenal.', 422);
  }
  if (d.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, d.ownerId))) {
    throw new PublicCrmError('Pemilik pelanggan harus anggota aktif kantor ini.', 422);
  }
  if (body.confirmDuplicate !== true) {
    const duplicates = await findDuplicateCustomers(ctx.client as DuplicateClient, ctx.organizationId, {
      phone: d.phone,
      email: d.email,
    });
    if (duplicates.length > 0) {
      throw new PublicCrmError(
        'Ada pelanggan lain dengan nomor telepon atau email yang sama. Kirim confirmDuplicate=true untuk tetap simpan.',
        409,
        'DUPLICATE_CUSTOMER',
        { duplicates: duplicates.map((x: any) => ({ id: x.id, name: x.name })) },
      );
    }
  }
  if (d.customValues !== undefined) {
    const pre = await validateCustomerCustomValuesInput(ctx.client, ctx.organizationId, d.customValues, {
      requireAll: true,
    });
    if (!pre.ok) throw new PublicCrmError(pre.error, 422);
  }
  const companyPatch = await resolveCompanyPatch(ctx, d, 'create');
  let customer: any;
  try {
    customer = await ctx.client.customer.create({
      data: {
        organizationId: ctx.organizationId,
        name: d.name.trim(),
        phone: d.phone?.trim() || null,
        email: d.email?.trim() || null,
        company: companyPatch.company ?? null,
        companyId: companyPatch.companyId ?? null,
        ...customerIdentityData({ phone: d.phone, email: d.email }),
        industry: d.industry?.trim() || null,
        source: d.source?.trim() || 'API',
        stage: d.stage || 'Baru',
        score: d.score || null,
        business: d.business?.trim() || null,
        interest: d.interest?.trim() || null,
        budget: d.budget?.trim() || null,
        ownerId: d.ownerId || null,
        ...(d.waOptOut !== undefined ? { waOptOut: d.waOptOut } : {}),
      },
      include: { companyRel: { select: { id: true, name: true } } },
    });
  } catch (e: any) {
    if (e?.code === 'P2002') {
      throw new PublicCrmError(
        'Nomor telepon atau email sudah dipakai pelanggan lain di kantor ini.',
        409,
        'DUPLICATE_CUSTOMER_UNIQUE',
      );
    }
    throw e;
  }
  if (d.customValues !== undefined) {
    const cv = await setCustomerCustomValues(ctx.client, ctx.organizationId, customer.id, d.customValues, {
      requireAll: true,
    });
    if (!cv.ok) throw new PublicCrmError(cv.error, 422);
  }
  const tags = d.tags?.length ? await syncCustomerTags(ctx.client, ctx.organizationId, customer.id, d.tags) : [];
  await afterWrite(ctx, {
    customerId: customer.id,
    activityType: 'CUSTOMER_CREATED',
    title: 'Pelanggan dibuat via API',
    description: `API menambahkan ${customer.name}`,
    auditAction: 'CREATE_CUSTOMER_API',
  });
  const shaped = shapeCustomer(customer, tags);
  await emitCrmWebhookEvent(ctx.client, ctx.organizationId, 'customer.created', { customer: shaped });
  return shaped;
}

export async function updatePublicCustomer(ctx: PublicApiContext, id: string, body: any) {
  const parsed = customerSchema.partial().safeParse(body);
  if (!parsed.success) {
    throw new PublicCrmError('Data tidak valid.', 422, 'VALIDATION_ERROR', parsed.error.flatten().fieldErrors);
  }
  const existing = await ctx.client.customer.findFirst({
    where: { id, organizationId: ctx.organizationId },
  });
  if (!existing) return null;
  const d = parsed.data;
  if (d.stage !== undefined && !CUSTOMER_STAGE_FILTER_VALUES.includes(d.stage)) {
    throw new PublicCrmError('Tahap pelanggan tidak dikenal.', 422);
  }
  if (d.ownerId && d.ownerId !== existing.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, d.ownerId))) {
    throw new PublicCrmError('Pemilik pelanggan harus anggota aktif kantor ini.', 422);
  }
  const companyPatch = await resolveCompanyPatch(ctx, d, 'update');
  const nextPhone = d.phone === undefined ? existing.phone : d.phone?.trim() || null;
  const nextEmail = d.email === undefined ? existing.email : d.email?.trim() || null;
  let customer: any;
  try {
    customer = await ctx.client.customer.update({
      where: { id: existing.id },
      data: {
        name: d.name?.trim(),
        phone: d.phone === undefined ? undefined : d.phone?.trim() || null,
        email: d.email === undefined ? undefined : d.email?.trim() || null,
        ...(companyPatch.company !== undefined ? { company: companyPatch.company } : {}),
        ...(companyPatch.companyId !== undefined ? { companyId: companyPatch.companyId } : {}),
        ...(d.phone !== undefined || d.email !== undefined
          ? customerIdentityData({ phone: nextPhone, email: nextEmail })
          : {}),
        ...(d.waOptOut !== undefined ? { waOptOut: d.waOptOut } : {}),
        industry: d.industry === undefined ? undefined : d.industry?.trim() || null,
        source: d.source === undefined ? undefined : d.source?.trim() || null,
        stage: d.stage,
        score: d.score,
        business: d.business === undefined ? undefined : d.business?.trim() || null,
        interest: d.interest === undefined ? undefined : d.interest?.trim() || null,
        budget: d.budget === undefined ? undefined : d.budget?.trim() || null,
        ownerId: d.ownerId === undefined ? undefined : d.ownerId || null,
      },
      include: { companyRel: { select: { id: true, name: true } } },
    });
  } catch (e: any) {
    if (e?.code === 'P2002') {
      throw new PublicCrmError(
        'Nomor telepon atau email sudah dipakai pelanggan lain di kantor ini.',
        409,
        'DUPLICATE_CUSTOMER_UNIQUE',
      );
    }
    throw e;
  }
  if (d.customValues !== undefined) {
    const cv = await setCustomerCustomValues(ctx.client, ctx.organizationId, customer.id, d.customValues);
    if (!cv.ok) throw new PublicCrmError(cv.error, 422);
  }
  const stageChanged = d.stage !== undefined && d.stage !== existing.stage;
  if (stageChanged) {
    await applyCustomerStageToLead(ctx.client as PipelineClient, {
      organizationId: ctx.organizationId,
      customerId: customer.id,
      customerStage: d.stage as string,
      customerOwnerId: customer.ownerId,
      actorId: actorOf(ctx),
    });
    await recordStageEvent(ctx.client, {
      organizationId: ctx.organizationId,
      customerId: customer.id,
      entityType: 'CUSTOMER',
      fromStage: existing.stage,
      toStage: d.stage as string,
      actorId: actorOf(ctx),
      source: 'API',
    });
    const { runCrmAutomationRules } = await import('./automation');
    await runCrmAutomationRules(ctx.client, {
      organizationId: ctx.organizationId,
      triggerType: 'STAGE_CHANGED',
      customerId: customer.id,
      eventKey: `stage-customer-api:${customer.id}:${existing.stage}->${d.stage}:${Date.now()}`,
      contextStage: d.stage,
    }).catch(() => null);
  }
  const tags =
    d.tags !== undefined
      ? await syncCustomerTags(ctx.client, ctx.organizationId, customer.id, d.tags)
      : await getCustomerTags(ctx.client, customer.id);
  await afterWrite(ctx, {
    customerId: customer.id,
    activityType: 'CUSTOMER_UPDATED',
    title: 'Pelanggan diubah via API',
    description: `API mengubah data ${customer.name}`,
    auditAction: 'UPDATE_CUSTOMER_API',
  });
  const shaped = shapeCustomer(customer, tags);
  await emitCrmWebhookEvent(
    ctx.client,
    ctx.organizationId,
    stageChanged ? 'customer.stage_changed' : 'customer.updated',
    stageChanged
      ? { customer: shaped, fromStage: existing.stage, toStage: d.stage }
      : { customer: shaped },
  );
  return shaped;
}

// ---------------------------------------------------------------------------
// Lead
// ---------------------------------------------------------------------------
export async function listPublicLeads(ctx: PublicApiContext, params: URLSearchParams, page: number, perPage: number) {
  const where: any = { organizationId: ctx.organizationId };
  const stageId = params.get('stage_id');
  if (stageId) where.stageId = stageId.slice(0, 64);
  const ownerId = params.get('owner_id');
  if (ownerId) where.ownerId = ownerId.slice(0, 64);
  const customerId = params.get('customer_id');
  if (customerId) where.customerId = customerId.slice(0, 64);
  const [total, rows, stages] = await Promise.all([
    ctx.client.lead.count({ where }),
    ctx.client.lead.findMany({
      where,
      include: { stage: true, customer: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    ctx.client.leadStage.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { order: 'asc' },
      select: { id: true, name: true, order: true },
    }),
  ]);
  return { items: rows.map(shapeLead), stages, page, perPage, total, totalPages: Math.ceil(total / perPage) };
}

export async function getPublicLead(ctx: PublicApiContext, id: string) {
  const row = await ctx.client.lead.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { stage: true, customer: { select: { id: true, name: true } } },
  });
  return row ? shapeLead(row) : null;
}

function validateLeadBody(body: any, partial: boolean) {
  if (!body || typeof body !== 'object') throw new PublicCrmError('Data tidak valid.', 422);
  if (!partial && !body.customerId) throw new PublicCrmError('customerId wajib diisi.', 422);
  if (body.value !== undefined && body.value !== null && body.value !== '') {
    const n = Number(body.value);
    if (!Number.isFinite(n) || n < 0) throw new PublicCrmError('Nilai lead harus angka tidak negatif.', 422);
  }
  if (body.score !== undefined && body.score !== null && !['Tinggi', 'Sedang', 'Rendah'].includes(body.score)) {
    throw new PublicCrmError('Skor lead harus Tinggi, Sedang, atau Rendah.', 422);
  }
  if (body.notes !== undefined && body.notes !== null && String(body.notes).length > 2000) {
    throw new PublicCrmError('Catatan lead terlalu panjang.', 422);
  }
}

export async function createPublicLead(ctx: PublicApiContext, body: any) {
  validateLeadBody(body, false);
  const customer = await ctx.client.customer.findFirst({
    where: { id: String(body.customerId), organizationId: ctx.organizationId },
    select: { id: true, name: true, ownerId: true },
  });
  if (!customer) throw new PublicCrmError('Pelanggan tidak ditemukan.', 404, 'NOT_FOUND');
  const existing = await ctx.client.lead.findUnique({ where: { customerId: customer.id } });
  if (existing) throw new PublicCrmError('Pelanggan sudah menjadi lead.', 409, 'LEAD_EXISTS');
  if (body.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, body.ownerId))) {
    throw new PublicCrmError('Pemilik lead harus anggota aktif kantor ini.', 422);
  }
  const stage =
    (body.stageId &&
      (await ctx.client.leadStage.findFirst({
        where: { id: String(body.stageId), organizationId: ctx.organizationId },
      }))) ||
    (await ctx.client.leadStage.findFirst({
      where: { organizationId: ctx.organizationId },
      orderBy: { order: 'asc' },
    }));
  if (!stage) throw new PublicCrmError('Stage lead belum dikonfigurasi.', 422);
  const lead = await ctx.client.lead.create({
    data: {
      organizationId: ctx.organizationId,
      customerId: customer.id,
      stageId: stage.id,
      ownerId: body.ownerId || customer.ownerId || null,
      value: body.value ? Number(body.value) : null,
      notes: body.notes?.trim() || null,
      score: body.score || null,
      source: typeof body.source === 'string' ? body.source.slice(0, 100) : 'API',
    },
    include: { stage: true, customer: { select: { id: true, name: true } } },
  });
  await syncCustomerStageFromLead(ctx.client as PipelineClient, customer.id, stage.name);
  await recordStageEvent(ctx.client, {
    organizationId: ctx.organizationId,
    customerId: customer.id,
    entityType: 'LEAD',
    entityId: lead.id,
    fromStage: null,
    toStage: stage.name,
    actorId: actorOf(ctx),
    source: 'API',
  });
  await afterWrite(ctx, {
    customerId: customer.id,
    activityType: 'LEAD_CREATED',
    title: 'Lead dibuat via API',
    description: `${customer.name} masuk tahap ${stage.name} (API)`,
    auditAction: 'CREATE_LEAD_API',
  });
  const shaped = shapeLead(lead);
  await emitCrmWebhookEvent(ctx.client, ctx.organizationId, 'lead.created', { lead: shaped });
  return shaped;
}

export async function updatePublicLead(ctx: PublicApiContext, id: string, body: any) {
  validateLeadBody(body, true);
  const lead = await ctx.client.lead.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { stage: true, customer: { select: { id: true, name: true } } },
  });
  if (!lead) return null;
  if (body.ownerId && body.ownerId !== lead.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, body.ownerId))) {
    throw new PublicCrmError('Pemilik lead harus anggota aktif kantor ini.', 422);
  }
  const data: any = {};
  if (body.value !== undefined) data.value = body.value ? Number(body.value) : null;
  if (body.ownerId !== undefined) data.ownerId = body.ownerId || null;
  if (body.score !== undefined) data.score = body.score || null;
  if (body.notes !== undefined) data.notes = body.notes?.trim() || null;
  let newStage: any = null;
  if (body.stageId && body.stageId !== lead.stageId) {
    newStage = await ctx.client.leadStage.findFirst({
      where: { id: String(body.stageId), organizationId: ctx.organizationId },
    });
    if (!newStage) throw new PublicCrmError('Stage tidak valid.', 422);
    data.stageId = newStage.id;
  }
  const updated = await ctx.client.lead.update({
    where: { id: lead.id },
    data,
    include: { stage: true, customer: { select: { id: true, name: true } } },
  });
  if (newStage) {
    await syncCustomerStageFromLead(ctx.client as PipelineClient, lead.customerId, newStage.name);
    await recordStageEvent(ctx.client, {
      organizationId: ctx.organizationId,
      customerId: lead.customerId,
      entityType: 'LEAD',
      entityId: lead.id,
      fromStage: lead.stage.name,
      toStage: newStage.name,
      actorId: actorOf(ctx),
      source: 'API',
    });
    const { runCrmAutomationRules } = await import('./automation');
    await runCrmAutomationRules(ctx.client, {
      organizationId: ctx.organizationId,
      triggerType: 'STAGE_CHANGED',
      customerId: lead.customerId,
      eventKey: `stage-lead-api:${lead.id}:${lead.stage.name}->${newStage.name}:${Date.now()}`,
      contextStage: newStage.name,
    }).catch(() => null);
  }
  await afterWrite(ctx, {
    customerId: lead.customerId,
    activityType: newStage ? 'LEAD_STAGE_CHANGED' : 'LEAD_UPDATED',
    title: newStage ? 'Stage lead berubah via API' : 'Lead diubah via API',
    description: newStage
      ? `${lead.customer.name}: ${lead.stage.name} → ${newStage.name} (API)`
      : `Lead ${lead.customer.name} diubah via API`,
    auditAction: 'UPDATE_LEAD_API',
  });
  const shaped = shapeLead(updated);
  await emitCrmWebhookEvent(
    ctx.client,
    ctx.organizationId,
    newStage ? 'lead.stage_changed' : 'lead.updated',
    newStage ? { lead: shaped, fromStage: lead.stage.name, toStage: newStage.name } : { lead: shaped },
  );
  return shaped;
}

// ---------------------------------------------------------------------------
// Deal
// ---------------------------------------------------------------------------
export async function listPublicDeals(ctx: PublicApiContext, params: URLSearchParams, page: number, perPage: number) {
  const where: any = { organizationId: ctx.organizationId };
  const status = params.get('status');
  if (status) {
    if (!['OPEN', 'WON', 'LOST'].includes(status)) throw new PublicCrmError('Parameter status tidak dikenal.', 422);
    where.status = status;
  }
  const stageId = params.get('stage_id');
  if (stageId) where.stageId = stageId.slice(0, 64);
  const ownerId = params.get('owner_id');
  if (ownerId) where.ownerId = ownerId.slice(0, 64);
  const customerId = params.get('customer_id');
  if (customerId) where.customerId = customerId.slice(0, 64);
  const [total, rows, stages] = await Promise.all([
    ctx.client.deal.count({ where }),
    ctx.client.deal.findMany({
      where,
      include: { stage: true, customer: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    ctx.client.dealStage.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { order: 'asc' },
      select: { id: true, name: true, order: true },
    }),
  ]);
  return { items: rows.map(shapeDeal), stages, page, perPage, total, totalPages: Math.ceil(total / perPage) };
}

export async function getPublicDeal(ctx: PublicApiContext, id: string) {
  const row = await ctx.client.deal.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { stage: true, customer: { select: { id: true, name: true } } },
  });
  return row ? shapeDeal(row) : null;
}

export async function createPublicDeal(ctx: PublicApiContext, body: any) {
  if (body?.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, body.ownerId))) {
    throw new PublicCrmError('Pemilik deal harus anggota aktif kantor ini.', 422);
  }
  let created;
  try {
    created = await createDeal(ctx.client as DealClient, ctx.organizationId, body, actorOf(ctx));
  } catch (e: any) {
    throw new PublicCrmError(e.message || 'Data deal tidak valid.', 422);
  }
  const { deal, customerName } = created;
  const full = await getPublicDeal(ctx, deal.id);
  await afterWrite(ctx, {
    customerId: deal.customerId,
    activityType: 'DEAL_CREATED',
    title: 'Deal dibuat via API',
    description: `${deal.title} — ${customerName} (API)`,
    auditAction: 'CREATE_DEAL_API',
  });
  await emitCrmWebhookEvent(ctx.client, ctx.organizationId, 'deal.created', { deal: full });
  return full;
}

export async function updatePublicDeal(ctx: PublicApiContext, id: string, body: any) {
  if (body?.ownerId && !(await isAssignableMember(ctx.client, ctx.organizationId, body.ownerId))) {
    throw new PublicCrmError('Pemilik deal harus anggota aktif kantor ini.', 422);
  }
  const before = await ctx.client.deal.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { stage: true },
  });
  if (!before) return null;
  let deal;
  try {
    deal = await updateDeal(ctx.client as DealClient, ctx.organizationId, id, body);
  } catch (e: any) {
    throw new PublicCrmError(e.message || 'Data deal tidak valid.', 422);
  }
  if (!deal) return null;
  const full: any = await getPublicDeal(ctx, deal.id);
  const stageChanged = before.stage?.name !== full?.stage || before.status !== deal.status;
  if (full?.stage && before.stage?.name !== full.stage) {
    await recordStageEvent(ctx.client, {
      organizationId: ctx.organizationId,
      customerId: deal.customerId,
      entityType: 'DEAL',
      entityId: deal.id,
      fromStage: before.stage?.name ?? null,
      toStage: full.stage,
      actorId: actorOf(ctx),
      source: 'API',
    });
  }
  if (before.status !== deal.status) {
    await recordStageEvent(ctx.client, {
      organizationId: ctx.organizationId,
      customerId: deal.customerId,
      entityType: 'DEAL',
      entityId: deal.id,
      fromStage: `status:${before.status}`,
      toStage: `status:${deal.status}`,
      actorId: actorOf(ctx),
      source: 'API',
    });
  }
  await afterWrite(ctx, {
    customerId: deal.customerId,
    activityType: 'DEAL_UPDATED',
    title: 'Deal diubah via API',
    description: `Mengubah deal ${deal.title} (${full?.stage ?? '-'}, ${deal.status}) via API`,
    auditAction: 'UPDATE_DEAL_API',
  });
  await emitCrmWebhookEvent(
    ctx.client,
    ctx.organizationId,
    stageChanged ? 'deal.stage_changed' : 'deal.updated',
    stageChanged
      ? { deal: full, fromStage: before.stage?.name ?? null, toStage: full?.stage ?? null, fromStatus: before.status, toStatus: deal.status }
      : { deal: full },
  );
  return full;
}
