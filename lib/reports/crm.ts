// Laporan CRM Fase 4 — fondasi agregat bersama lib/reports/range.ts.
// Definisi: METRIC_DEFINITIONS.crmPipelineValue / crmConversion.
// Nilai pipeline & per-stage = potret SAAT INI (filter owner/stage
// berlaku); konversi & menang/kalah dalam rentang = dari CrmStageEvent
// yang tercatat (riwayat lama hanya dari Activity terbukti — tanpa
// event, angka 0 dengan catatan riwayat belum tersedia, bukan karangan).
// Follow-up terlambat = PENDING scheduledAt < sekarang; jatuh tempo
// 7 hari = PENDING dalam [sekarang, +7 hari].
import { rangeWhere, type ReportRange } from './range';
import { resolveUsers } from '../crm/assignment';
import { LEAD_STAGE_NAMES } from '../crm/pipeline';

export interface CrmReportFilters {
  ownerId?: string;
  /** Nama LeadStage. */
  stage?: string;
}

export interface CrmReport {
  range: { from: string; to: string; timezone: string; days: number };
  filters: CrmReportFilters;
  summary: {
    pipelineValue: number;
    openDeals: number;
    openDealsWithoutValue: number;
    totalLeads: number;
    leadsCreatedInRange: number;
    dealsCreatedInRange: number;
    wonInRange: number;
    lostInRange: number;
    stageEventsInRange: number;
    followUpOverdue: number;
    followUpDue7Days: number;
    followUpDoneInRange: number;
  };
  leadStages: Array<{ stage: string; leads: number; value: number; withoutValue: number }>;
  dealStages: Array<{ stage: string; openDeals: number; value: number; withoutValue: number }>;
  conversion: Array<{
    fromStage: string; toStage: string;
    enteredFrom: number; movedToNext: number;
    ratePercent: number | null;
  }>;
  byOwner: Array<{
    ownerId: string | null; ownerName: string;
    leads: number; openDeals: number; pipelineValue: number;
    wonDeals: number; wonValue: number; followUpOverdue: number;
  }>;
  followUps: {
    overdue: number; dueToday: number; due7Days: number; pendingTotal: number;
    topOverdue: Array<{
      id: string; customerName: string; scheduledAt: Date;
      assignedToName: string | null; notes: string | null;
    }>;
  };
}

const MAX_ROWS = 10000;

export async function getCrmReport(
  client: any,
  organizationId: string,
  range: ReportRange,
  filters: CrmReportFilters = {},
  now: Date = new Date(),
): Promise<CrmReport> {
  const rw = rangeWhere(range);
  const ownerWhere = filters.ownerId
    ? filters.ownerId === 'none'
      ? { ownerId: null }
      : { ownerId: filters.ownerId }
    : {};

  const [leadStages, leads, dealStages, deals, stageEvents, followUps, leadsCreated, dealsCreated, fuDone] =
    await Promise.all([
      client.leadStage.findMany({
        where: { organizationId },
        orderBy: { order: 'asc' },
        select: { id: true, name: true, order: true },
      }),
      client.lead.findMany({
        where: { organizationId, ...ownerWhere },
        select: { id: true, stageId: true, ownerId: true, value: true, createdAt: true },
        take: MAX_ROWS,
      }),
      client.dealStage.findMany({
        where: { organizationId },
        orderBy: { order: 'asc' },
        select: { id: true, name: true, order: true },
      }),
      client.deal.findMany({
        where: { organizationId, ...ownerWhere },
        select: { id: true, stageId: true, ownerId: true, value: true, status: true, createdAt: true },
        take: MAX_ROWS,
      }),
      client.crmStageEvent
        ? client.crmStageEvent.findMany({
            where: { organizationId, createdAt: rw },
            select: { customerId: true, entityType: true, fromStage: true, toStage: true },
            take: MAX_ROWS,
          }).catch(() => [])
        : Promise.resolve([]),
      client.followUp.findMany({
        where: {
          organizationId,
          status: 'PENDING',
          ...(filters.ownerId && filters.ownerId !== 'none'
            ? { assignedToId: filters.ownerId }
            : {}),
        },
        select: {
          id: true, scheduledAt: true, assignedToId: true, notes: true,
          customer: { select: { name: true, ownerId: true } },
        },
        orderBy: { scheduledAt: 'asc' },
        take: MAX_ROWS,
      }),
      client.lead.count({ where: { organizationId, ...ownerWhere, createdAt: rw } }),
      client.deal.count({ where: { organizationId, ...ownerWhere, createdAt: rw } }),
      client.followUp.count({
        where: { organizationId, status: 'DONE', completedAt: rw },
      }).catch(() => 0),
    ]);

  const leadStageName = new Map(leadStages.map((s: any) => [s.id, s.name]));
  const dealStageName = new Map(dealStages.map((s: any) => [s.id, s.name]));
  const filteredLeads = filters.stage
    ? leads.filter((l: any) => leadStageName.get(l.stageId) === filters.stage)
    : leads;

  const leadStageRows = leadStages.map((s: any) => {
    const rows = leads.filter((l: any) => l.stageId === s.id);
    return {
      stage: s.name,
      leads: rows.length,
      value: rows.reduce((a: number, l: any) => a + (l.value ?? 0), 0),
      withoutValue: rows.filter((l: any) => l.value === null || l.value === undefined).length,
    };
  });

  const openDeals = deals.filter((d: any) => d.status === 'OPEN');
  const dealStageRows = dealStages.map((s: any) => {
    const rows = openDeals.filter((d: any) => d.stageId === s.id);
    return {
      stage: s.name,
      openDeals: rows.length,
      value: rows.reduce((a: number, d: any) => a + (d.value ?? 0), 0),
      withoutValue: rows.filter((d: any) => d.value === null || d.value === undefined).length,
    };
  });

  // Konversi antar-stage lead dari event dalam rentang:
  // enteredFrom = pelanggan unik yang masuk stage asal (toStage=asal)
  // ATAU tercatat berpindah dari asal; movedToNext = pelanggan unik
  // dengan event asal -> berikutnya persis.
  const leadEvents = stageEvents.filter((e: any) => e.entityType === 'LEAD' || e.entityType === 'CUSTOMER');
  const conversion: CrmReport['conversion'] = [];
  const orderedNames = leadStages.length
    ? leadStages.map((s: any) => s.name)
    : [...LEAD_STAGE_NAMES];
  for (let i = 0; i < orderedNames.length - 1; i++) {
    const fromStage = orderedNames[i];
    const toStage = orderedNames[i + 1];
    if (toStage === 'Kalah') continue; // Kalah bukan kelanjutan pipeline
    const entered = new Set<string>();
    const moved = new Set<string>();
    for (const e of leadEvents) {
      if (e.toStage === fromStage || e.fromStage === fromStage) entered.add(e.customerId);
      if (e.fromStage === fromStage && e.toStage === toStage) moved.add(e.customerId);
    }
    conversion.push({
      fromStage,
      toStage,
      enteredFrom: entered.size,
      movedToNext: moved.size,
      ratePercent: entered.size ? Math.round((moved.size / entered.size) * 1000) / 10 : null,
    });
  }

  const wonInRange = stageEvents.filter(
    (e: any) => e.toStage === 'Menang' || e.toStage === 'status:WON',
  ).length;
  const lostInRange = stageEvents.filter(
    (e: any) => e.toStage === 'Kalah' || e.toStage === 'status:LOST',
  ).length;

  const overdue = followUps.filter((f: any) => f.scheduledAt < now);
  const due7 = followUps.filter(
    (f: any) => f.scheduledAt >= now && f.scheduledAt <= new Date(now.getTime() + 7 * 86_400_000),
  );
  const dueToday = followUps.filter((f: any) => {
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    return f.scheduledAt >= now && f.scheduledAt <= end;
  });

  // Per owner: lead + deal terbuka/menang + follow-up terlambat.
  const ownerKeys = new Set<string>([
    ...leads.map((l: any) => l.ownerId ?? ''),
    ...deals.map((d: any) => d.ownerId ?? ''),
    ...overdue.map((f: any) => f.assignedToId ?? f.customer?.ownerId ?? ''),
  ]);
  const users = await resolveUsers(client, [
    ...ownerKeys,
    ...overdue.slice(0, 10).map((f: any) => f.assignedToId),
  ]);
  const byOwner = [...ownerKeys]
    .map((key) => {
      const ownerLeads = leads.filter((l: any) => (l.ownerId ?? '') === key);
      const ownerOpen = openDeals.filter((d: any) => (d.ownerId ?? '') === key);
      const ownerWon = deals.filter((d: any) => (d.ownerId ?? '') === key && d.status === 'WON');
      return {
        ownerId: key || null,
        ownerName: key ? users.get(key)?.name ?? 'Pengguna tidak dikenal' : 'Tanpa pemilik',
        leads: ownerLeads.length,
        openDeals: ownerOpen.length,
        pipelineValue: ownerOpen.reduce((a: number, d: any) => a + (d.value ?? 0), 0),
        wonDeals: ownerWon.length,
        wonValue: ownerWon.reduce((a: number, d: any) => a + (d.value ?? 0), 0),
        followUpOverdue: overdue.filter(
          (f: any) => (f.assignedToId ?? f.customer?.ownerId ?? '') === key,
        ).length,
      };
    })
    .sort((a, b) => b.pipelineValue - a.pipelineValue || b.leads - a.leads);

  return {
    range: { from: range.from, to: range.to, timezone: range.timezone, days: range.days },
    filters,
    summary: {
      pipelineValue: openDeals.reduce((a: number, d: any) => a + (d.value ?? 0), 0),
      openDeals: openDeals.length,
      openDealsWithoutValue: openDeals.filter((d: any) => d.value === null || d.value === undefined).length,
      totalLeads: filteredLeads.length,
      leadsCreatedInRange: leadsCreated,
      dealsCreatedInRange: dealsCreated,
      wonInRange,
      lostInRange,
      stageEventsInRange: stageEvents.length,
      followUpOverdue: overdue.length,
      followUpDue7Days: due7.length,
      followUpDoneInRange: fuDone,
    },
    leadStages: leadStageRows,
    dealStages: dealStageRows,
    conversion,
    byOwner,
    followUps: {
      overdue: overdue.length,
      dueToday: dueToday.length,
      due7Days: due7.length,
      pendingTotal: followUps.length,
      topOverdue: overdue.slice(0, 10).map((f: any) => ({
        id: f.id,
        customerName: f.customer?.name ?? 'Pelanggan',
        scheduledAt: f.scheduledAt,
        assignedToName: f.assignedToId ? users.get(f.assignedToId)?.name ?? null : null,
        notes: f.notes,
      })),
    },
  };
}

/** Widget dashboard: subset fondasi yang sama (30 hari, tanpa filter). */
export async function getCrmWidget(client: any, organizationId: string, range: ReportRange) {
  const r = await getCrmReport(client, organizationId, range, {});
  return {
    pipelineValue: r.summary.pipelineValue,
    openDeals: r.summary.openDeals,
    totalLeads: r.summary.totalLeads,
    wonInRange: r.summary.wonInRange,
    lostInRange: r.summary.lostInRange,
    followUpOverdue: r.summary.followUpOverdue,
    followUpDue7Days: r.summary.followUpDue7Days,
    leadStages: r.leadStages,
  };
}
