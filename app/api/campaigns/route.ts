import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { getTrialStatus, countCampaignsSentToday, TRIAL_BROADCAST_MAX_RECIPIENTS, TRIAL_BROADCAST_MAX_PER_DAY } from '@/lib/trial';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { campaignSchema } from '@/lib/validation';
import { processDueCampaigns } from '@/lib/campaigns/sender';
import { hasPermission } from '@/lib/auth-helpers';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { filterEligibleRecipients, previewSegment } from '@/lib/crm/segments';

export const dynamic = 'force-dynamic';

/** GET /api/campaigns */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('BROADCAST_CREATE');
    // Best-effort: kirim campaign terjadwal yang jatuh tempo (tanpa menunggu).
    processDueCampaigns().catch((e: any) => console.error('[broadcast] process-due gagal:', e?.message || e));
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'));
    const perPage = 10;
    const where = { organizationId: ctx.organizationId };
    const [total, rows] = await Promise.all([
      prisma.campaign.count({ where }),
      prisma.campaign.findMany({
        where,
        include: {
          _count: { select: { recipients: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
    ]);
    // Campaign TIDAK punya relasi `createdBy` di tenant client — ambil dari
    // mirror User (Lapisan F).
    const createdByIds = [...new Set(rows.map((r) => r.createdById))];
    const createdByUsers = createdByIds.length
      ? await prisma.user.findMany({ where: { id: { in: createdByIds } }, select: { id: true, name: true } })
      : [];
    const byId = new Map(createdByUsers.map((u) => [u.id, u]));
    const items = rows.map((r) => ({ ...r, createdBy: byId.get(r.createdById) ?? null }));
    return apiOk({ items, page, perPage, total, totalPages: Math.ceil(total / perPage) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat campaign.', 500);
  }
}

/** POST /api/campaigns — buat campaign (draft / terjadwal) */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('BROADCAST_CREATE');
    const body = await req.json();
    const parsed = campaignSchema.safeParse(body);
    if (!parsed.success) return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);
    const d = parsed.data;

    // bangun audience:
    // - inbox_all: semua kontak yang pernah chat (punya percakapan) + bernomor HP
    // - inbox_selected: kontak yang dipilih manual
    // - segment (Fase 4): SavedView CRM milik pembuat, dievaluasi dinamis
    //   SAAT campaign dibuat; penerima dibekukan di CampaignRecipient.
    // Semua audience disaring kelayakan WA: nomor valid, tidak opt-out,
    // dedup per nomor (lib/crm/segments.ts).
    const audience = d.audience ?? 'inbox_all';
    let customers: { id: string; phone: string | null }[];
    let segmentMeta: Record<string, unknown> | null = null;
    if (audience === 'segment') {
      if (!ctx.tenantCode) return apiErr('Segmen hanya tersedia untuk kantor tenant.', 400);
      if (!(await hasPermission(ctx, 'CRM_VIEW'))) {
        return apiErr('Segmen broadcast membutuhkan izin CRM.', 403);
      }
      if (!d.segmentViewId) return apiErr('Pilih segmen terlebih dahulu.', 422);
      const client: any = await getTenantClientForCode(ctx.tenantCode);
      const preview = await previewSegment(client, {
        organizationId: ctx.organizationId,
        ownerId: ctx.userId,
        viewId: d.segmentViewId,
      });
      if (!preview) return apiErr('Segmen tidak ditemukan.', 404);
      customers = preview.recipients;
      segmentMeta = {
        segmentViewId: preview.viewId,
        segmentName: preview.viewName,
        totalMatched: preview.totalMatched,
        excludedInvalidPhone: preview.excludedInvalidPhone,
        excludedOptOut: preview.excludedOptOut,
        excludedDuplicate: preview.excludedDuplicate,
      };
      if (customers.length === 0) {
        return apiErr('Segmen tidak punya penerima WhatsApp yang layak (nomor valid, tidak opt-out).', 422);
      }
    } else if (audience === 'inbox_selected') {
      const ids = [...new Set((d.customerIds ?? []) as string[])];
      if (ids.length === 0) return apiErr('Pilih minimal 1 kontak.', 422);
      const rows: any[] = await prisma.customer.findMany({
        where: { id: { in: ids }, organizationId: ctx.organizationId, phone: { not: null } },
        select: { id: true, name: true, phone: true, ...(ctx.tenantCode ? { waOptOut: true } : {}) } as any,
        take: 10000,
      });
      customers = filterEligibleRecipients(rows).eligible;
      if (customers.length === 0) {
        return apiErr('Kontak terpilih tidak punya nomor WhatsApp yang layak (valid, tidak opt-out).', 422);
      }
    } else {
      const rows: any[] = await prisma.customer.findMany({
        where: {
          organizationId: ctx.organizationId,
          phone: { not: null },
          conversations: { some: {} },
        },
        select: { id: true, name: true, phone: true, ...(ctx.tenantCode ? { waOptOut: true } : {}) } as any,
        take: 10000,
      });
      customers = filterEligibleRecipients(rows).eligible;
    }

    // Batasan trial: maks 20 penerima & 1 pengiriman per hari
    const trial = await getTrialStatus(ctx.organizationId);
    if (trial.isTrial) {
      if (customers.length > TRIAL_BROADCAST_MAX_RECIPIENTS) {
        return apiErr(`Paket Trial dibatasi ${TRIAL_BROADCAST_MAX_RECIPIENTS} penerima per broadcast. Upgrade untuk mengirim ke lebih banyak kontak.`, 403);
      }
      const sentToday = await countCampaignsSentToday(ctx.organizationId);
      if (sentToday >= TRIAL_BROADCAST_MAX_PER_DAY) {
        return apiErr(`Paket Trial dibatasi ${TRIAL_BROADCAST_MAX_PER_DAY} broadcast per hari. Coba lagi besok atau upgrade paket.`, 403);
      }
    }

    const campaign = await prisma.campaign.create({
      data: {
        organizationId: ctx.organizationId,
        name: d.name.trim(),
        channelType: d.channelType,
        message: d.message.trim(),
        status: d.scheduledAt ? 'SCHEDULED' : 'DRAFT',
        audienceFilter: JSON.stringify({ audience, count: customers.length, ...(segmentMeta ?? {}) }),
        scheduledAt: d.scheduledAt ? new Date(d.scheduledAt) : null,
        createdById: ctx.userId,
        recipients: {
          create: customers
            .filter((c) => c.phone)
            .map((c) => ({ customerId: c.id, phone: c.phone! })),
        },
      },
      include: { _count: { select: { recipients: true } } },
    });

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_CAMPAIGN',
      module: 'BROADCAST',
      description: `Membuat campaign "${campaign.name}" (${campaign._count.recipients} penerima)`,
      ipAddress: getClientIp(req),
    });
    return apiOk(campaign, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat campaign.', 500);
  }
}
