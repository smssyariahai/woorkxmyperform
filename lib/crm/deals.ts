// Deal hidup — Fase 1 CRM milestone C (2026-12-11).
//
// Sebelumnya Deal yatim: model + tampilan read-only di detail, tanpa
// API/UI buat-edit. Service ini dipakai route /api/deals (+ [id]) dan
// skrip verifikasi. Kolom model sudah cukup (title, value, stageId,
// expectedCloseAt, status OPEN/WON/LOST, ownerId) — tanpa migrasi.
// Validasi pemilik = anggota aktif dilakukan route via
// lib/crm/assignment.ts (pola yang sama dengan pemilik pelanggan).

import { DEAL_STATUSES } from './pipeline';

export interface DealRow {
  id: string;
  organizationId: string;
  customerId: string;
  stageId: string;
  title: string;
  value: number | null;
  ownerId: string | null;
  status: string;
  expectedCloseAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DealInput {
  customerId?: string;
  title?: string;
  value?: number | string | null;
  stageId?: string | null;
  expectedCloseAt?: string | Date | null;
  status?: string | null;
  ownerId?: string | null;
}

export interface DealClient {
  deal: {
    create(args: { data: Record<string, unknown> }): Promise<DealRow>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<DealRow>;
    findFirst(args: { where: { id: string; organizationId: string } }): Promise<DealRow | null>;
    delete(args: { where: { id: string } }): Promise<DealRow>;
  };
  dealStage: {
    findFirst(args: {
      where: { organizationId: string; id?: string };
      orderBy?: { order: 'asc' };
      select: { id: true; name: true };
    }): Promise<{ id: string; name: string } | null>;
  };
  customer: {
    findFirst(args: {
      where: { id: string; organizationId: string };
      select: { id: true; name: true; ownerId: true };
    }): Promise<{ id: string; name: string; ownerId: string | null } | null>;
  };
}

function parseValue(value: DealInput['value']): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error('Nilai deal harus angka tidak negatif.');
  return n;
}

function parseCloseAt(value: DealInput['expectedCloseAt']): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error('Tanggal closing tidak valid.');
  return d;
}

function parseStatus(value: DealInput['status']): string {
  if (!value) return 'OPEN';
  if (!(DEAL_STATUSES as readonly string[]).includes(value)) {
    throw new Error('Status deal harus OPEN, WON, atau LOST.');
  }
  return value;
}

async function resolveStageId(
  client: DealClient,
  organizationId: string,
  stageId: string | null | undefined,
): Promise<string> {
  const stage = stageId
    ? await client.dealStage.findFirst({
        where: { organizationId, id: stageId },
        select: { id: true, name: true },
      })
    : await client.dealStage.findFirst({
        where: { organizationId },
        orderBy: { order: 'asc' },
        select: { id: true, name: true },
      });
  if (!stage) {
    throw new Error(stageId ? 'Stage deal tidak valid.' : 'Stage deal belum dikonfigurasi.');
  }
  return stage.id;
}

/** Buat deal; melempar Error berpesan Indonesia bila input tidak sah. */
export async function createDeal(
  client: DealClient,
  organizationId: string,
  input: DealInput,
  actorId: string,
): Promise<{ deal: DealRow; customerName: string }> {
  const title = input.title?.trim();
  if (!title) throw new Error('Judul deal wajib diisi.');
  if (!input.customerId) throw new Error('Pelanggan wajib dipilih.');
  const customer = await client.customer.findFirst({
    where: { id: input.customerId, organizationId },
    select: { id: true, name: true, ownerId: true },
  });
  if (!customer) throw new Error('Pelanggan tidak ditemukan.');
  const stageId = await resolveStageId(client, organizationId, input.stageId);
  const deal = await client.deal.create({
    data: {
      organizationId,
      customerId: customer.id,
      stageId,
      title: title.slice(0, 200),
      value: parseValue(input.value),
      ownerId: input.ownerId || customer.ownerId || actorId,
      status: parseStatus(input.status),
      expectedCloseAt: parseCloseAt(input.expectedCloseAt),
    },
  });
  return { deal, customerName: customer.name };
}

/**
 * Ubah deal (parsial sejati: field tak dikirim tidak diubah).
 * null bila deal tidak ada di kantor ini.
 */
export async function updateDeal(
  client: DealClient,
  organizationId: string,
  dealId: string,
  input: DealInput,
): Promise<DealRow | null> {
  const existing = await client.deal.findFirst({ where: { id: dealId, organizationId } });
  if (!existing) return null;
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) {
    const title = input.title?.trim();
    if (!title) throw new Error('Judul deal wajib diisi.');
    data.title = title.slice(0, 200);
  }
  if (input.value !== undefined) data.value = parseValue(input.value);
  if (input.stageId !== undefined) {
    data.stageId = await resolveStageId(client, organizationId, input.stageId);
  }
  if (input.expectedCloseAt !== undefined) data.expectedCloseAt = parseCloseAt(input.expectedCloseAt);
  if (input.status !== undefined) data.status = parseStatus(input.status);
  if (input.ownerId !== undefined) data.ownerId = input.ownerId || null;
  if (input.customerId !== undefined && input.customerId !== existing.customerId) {
    const customer = await client.customer.findFirst({
      where: { id: input.customerId, organizationId },
      select: { id: true, name: true, ownerId: true },
    });
    if (!customer) throw new Error('Pelanggan tidak ditemukan.');
    data.customerId = customer.id;
  }
  return client.deal.update({ where: { id: existing.id }, data });
}
