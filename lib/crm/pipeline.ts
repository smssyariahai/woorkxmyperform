// Satu pipeline CRM — Fase 1 CRM milestone C (2026-12-11).
//
// Sumber kebenaran prospek = Lead/LeadStage (kanban); peluang bernilai =
// Deal/DealStage. Customer.stage adalah cermin yang DISINKRONKAN dari
// lead pelanggan (pelanggan tanpa lead mempertahankan stage-nya; data
// stage lama tidak dihapus). File ini SATU-SATUNYA tempat pemetaan
// 6 nilai Customer.stage <-> 7 LeadStage ter-seed — komponen UI dan API
// mengimpor dari sini (duplikasi hardcode lama di CrmClient +
// CustomerDetailClient dihilangkan).
//
// Pemetaan eksplisit:
//   Customer.stage   LeadStage
//   Baru          -> Baru
//   Dihubungi     -> Dihubungi
//   Terkualifikasi-> Terkualifikasi
//   Proposal      -> Proposal
//   Negosiasi     -> Negosiasi
//   Pelanggan     -> Menang        (satu-satunya beda nama)
//   (Kalah)       <- Kalah         (LeadStage ke-7 tak punya padanan di
//                                   6 nilai dropdown; hasil sinkronisasi
//                                   disimpan apa adanya sebagai 'Kalah'
//                                   agar tidak hilang/rusak — UI
//                                   menampilkan opsi Kalah hanya bila
//                                   stage pelanggan saat ini Kalah, dan
//                                   filter CRM menyertakannya.)
//
// Nama LeadStage/DealStage ter-seed juga didefinisikan di sini; seed
// tenant (lib/tenant/seed-tenant.ts, lib/auth.ts) memakai nama yang sama.

/** 6 nilai kanonis Customer.stage (dropdown tahap CRM/detail). */
export const CUSTOMER_STAGES = [
  'Baru',
  'Dihubungi',
  'Terkualifikasi',
  'Proposal',
  'Negosiasi',
  'Pelanggan',
] as const;
export type CustomerStage = (typeof CUSTOMER_STAGES)[number];

/** Nilai sinkronisasi dari LeadStage Kalah (di luar 6 nilai dropdown). */
export const CUSTOMER_STAGE_KALAH = 'Kalah';

/** Semua nilai yang bisa tampil di Customer.stage (untuk filter). */
export const CUSTOMER_STAGE_FILTER_VALUES: string[] = [...CUSTOMER_STAGES, CUSTOMER_STAGE_KALAH];

/** 7 LeadStage ter-seed, urut pipeline. */
export const LEAD_STAGE_NAMES = [
  'Baru',
  'Dihubungi',
  'Terkualifikasi',
  'Proposal',
  'Negosiasi',
  'Menang',
  'Kalah',
] as const;

/** 5 DealStage ter-seed, urut pipeline. */
export const DEAL_STAGE_NAMES = ['Prospek', 'Kualifikasi', 'Penawaran', 'Negosiasi', 'Closing'] as const;

/** Status Deal yang dikenal UI/API. */
export const DEAL_STATUSES = ['OPEN', 'WON', 'LOST'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
export const DEAL_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Berjalan',
  WON: 'Menang',
  LOST: 'Kalah',
};

export const CUSTOMER_STAGE_TO_LEAD_STAGE: Record<string, string> = {
  Baru: 'Baru',
  Dihubungi: 'Dihubungi',
  Terkualifikasi: 'Terkualifikasi',
  Proposal: 'Proposal',
  Negosiasi: 'Negosiasi',
  Pelanggan: 'Menang',
  Kalah: 'Kalah',
};

export const LEAD_STAGE_TO_CUSTOMER_STAGE: Record<string, string> = {
  Baru: 'Baru',
  Dihubungi: 'Dihubungi',
  Terkualifikasi: 'Terkualifikasi',
  Proposal: 'Proposal',
  Negosiasi: 'Negosiasi',
  Menang: 'Pelanggan',
  Kalah: 'Kalah',
};

/** Nama LeadStage untuk sebuah Customer.stage; null bila tak dikenal. */
export function leadStageNameForCustomerStage(stage: string | null | undefined): string | null {
  if (!stage) return null;
  return CUSTOMER_STAGE_TO_LEAD_STAGE[stage] ?? null;
}

/**
 * Customer.stage untuk sebuah nama LeadStage; null bila nama stage
 * tidak dikenal (mis. stage kustom hasil rename manual di DB) — dalam
 * hal itu Customer.stage TIDAK diubah (jangan menebak).
 */
export function customerStageForLeadStageName(name: string | null | undefined): string | null {
  if (!name) return null;
  return LEAD_STAGE_TO_CUSTOMER_STAGE[name] ?? null;
}

// ---------------------------------------------------------------------------
// Service sinkronisasi. Client diterima sebagai parameter bertipe
// struktural minimal (pola lib/crm/tags.ts) agar jalan di atas proxy
// `prisma` maupun client tenant langsung (skrip verifikasi/backfill).
// ---------------------------------------------------------------------------

export interface PipelineClient {
  leadStage: {
    findFirst(args: {
      where: { organizationId: string; name: string };
      select: { id: true; name: true };
    }): Promise<{ id: string; name: string } | null>;
  };
  lead: {
    findUnique(args: {
      where: { customerId: string };
      select: { id: true; stageId: true; organizationId: true };
    }): Promise<{ id: string; stageId: string; organizationId: string } | null>;
    create(args: {
      data: {
        organizationId: string;
        customerId: string;
        stageId: string;
        ownerId: string | null;
      };
      select: { id: true; stageId: true };
    }): Promise<{ id: string; stageId: string }>;
    update(args: {
      where: { id: string };
      data: { stageId: string };
      select: { id: true; stageId: true };
    }): Promise<{ id: string; stageId: string }>;
  };
  customer: {
    update(args: {
      where: { id: string };
      data: { stage: string };
      select: { id: true; stage: true };
    }): Promise<{ id: string; stage: string }>;
  };
}

/**
 * Arah kanban -> pelanggan: lead berpindah ke LeadStage `leadStageName`,
 * cerminkan ke Customer.stage. Mengembalikan stage pelanggan baru, atau
 * null bila nama stage tak dikenal (Customer.stage dibiarkan).
 */
export async function syncCustomerStageFromLead(
  client: PipelineClient,
  customerId: string,
  leadStageName: string,
): Promise<string | null> {
  const stage = customerStageForLeadStageName(leadStageName);
  if (!stage) return null;
  await client.customer.update({ where: { id: customerId }, data: { stage }, select: { id: true, stage: true } });
  return stage;
}

export interface ApplyStageResult {
  leadId: string;
  created: boolean;
  moved: boolean;
  leadStageName: string;
}

/**
 * Arah dropdown -> kanban: pelanggan diubah ke Customer.stage
 * `customerStage`; gerakkan lead-nya ke LeadStage padanan, atau BUAT
 * lead bila belum ada (owner = pemilik pelanggan, fallback aktor).
 * Mengembalikan null bila stage tak dikenal atau LeadStage padanan
 * belum ter-seed di kantor ini (Customer.stage tetap tersimpan —
 * sinkronisasi tidak boleh menggagalkan simpan pelanggan).
 */
export async function applyCustomerStageToLead(
  client: PipelineClient,
  args: {
    organizationId: string;
    customerId: string;
    customerStage: string;
    customerOwnerId?: string | null;
    actorId?: string | null;
  },
): Promise<ApplyStageResult | null> {
  const leadStageName = leadStageNameForCustomerStage(args.customerStage);
  if (!leadStageName) return null;
  const stage = await client.leadStage.findFirst({
    where: { organizationId: args.organizationId, name: leadStageName },
    select: { id: true, name: true },
  });
  if (!stage) return null;
  const existing = await client.lead.findUnique({
    where: { customerId: args.customerId },
    select: { id: true, stageId: true, organizationId: true },
  });
  if (!existing) {
    const lead = await client.lead.create({
      data: {
        organizationId: args.organizationId,
        customerId: args.customerId,
        stageId: stage.id,
        ownerId: args.customerOwnerId ?? args.actorId ?? null,
      },
      select: { id: true, stageId: true },
    });
    return { leadId: lead.id, created: true, moved: false, leadStageName };
  }
  if (existing.stageId === stage.id) {
    return { leadId: existing.id, created: false, moved: false, leadStageName };
  }
  await client.lead.update({
    where: { id: existing.id },
    data: { stageId: stage.id },
    select: { id: true, stageId: true },
  });
  return { leadId: existing.id, created: false, moved: true, leadStageName };
}
