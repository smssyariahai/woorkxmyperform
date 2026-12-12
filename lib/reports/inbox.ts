// Laporan Inbox Fase 4 — agregat tenant-scoped di atas fondasi
// lib/reports/range.ts. Definisi metrik: METRIC_DEFINITIONS (range.ts)
// dan komentar di bawah; UI menampilkan definisi yang sama.
//
// Kohort percakapan rentang = percakapan yang DIBUAT dalam rentang
// (filter kanal/agen/label berlaku). Volume pesan = pesan yang dibuat
// dalam rentang pada percakapan yang cocok filter (kohort pesan,
// terpisah dari kohort percakapan). Backlog = keadaan SAAT INI.
// Resolusi dihitung hanya dari resolvedAt tercatat (Fase 4 ke depan);
// selesai lama tanpa resolvedAt dihitung sebagai tidak tersedia.
import { durationStats, rangeWhere, type DurationStats, type ReportRange } from './range';
import { resolveUsers } from '../crm/assignment';

export interface InboxReportFilters {
  channel?: string;
  /** userId agen | 'woo' (tanpa agen manusia) */
  agentId?: string;
  tagId?: string;
}

const MAX_CONVERSATIONS = 5000;
const MAX_MESSAGES = 30000;

function convFilterWhere(organizationId: string, f: InboxReportFilters): Record<string, any> {
  const where: Record<string, any> = { organizationId };
  if (f.channel) where.channelType = f.channel;
  if (f.agentId === 'woo') where.assigneeId = null;
  else if (f.agentId) where.assigneeId = f.agentId;
  if (f.tagId) where.tags = { some: { tagId: f.tagId } };
  return where;
}

interface ConvRow {
  id: string;
  channelType: string;
  status: string;
  priority: string;
  assigneeId: string | null;
  createdAt: Date;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  tags?: Array<{ tag: { id: string; name: string } }>;
}

export interface InboxReport {
  range: { from: string; to: string; timezone: string; days: number };
  filters: InboxReportFilters;
  truncated: boolean;
  summary: {
    conversationsCreated: number;
    messagesIn: number;
    messagesOut: number;
    messagesSystem: number;
    resolvedInRange: number;
    firstResponse: DurationStats;
    firstResponseUnavailable: number;
    resolution: DurationStats;
    resolutionUnavailable: number;
    backlogTotal: number;
  };
  backlogByStatus: Array<{ status: string; total: number }>;
  backlogByPriority: Array<{ priority: string; total: number }>;
  byChannel: Array<{
    channel: string; conversations: number; messagesIn: number; messagesOut: number;
    firstResponseAvgSeconds: number | null; firstResponseSamples: number;
  }>;
  byAgent: Array<{
    agentId: string | null; agentName: string; conversations: number; resolved: number;
    firstResponseAvgSeconds: number | null; firstResponseSamples: number;
  }>;
  byLabel: Array<{ tagId: string; label: string; conversations: number }>;
  csat: {
    sent: number; answered: number; expired: number; failed: number;
    avgScore: number | null; responseRatePercent: number | null;
    distribution: Array<{ score: number; total: number }>;
    byAgent: Array<{ agentId: string | null; agentName: string; answered: number; avgScore: number | null }>;
  };
}

function isCsatMessage(metadata: string | null | undefined): boolean {
  if (!metadata) return false;
  try {
    const m = JSON.parse(metadata);
    return m?.csat === true || m?.kind === 'csat';
  } catch {
    return false;
  }
}

export async function getInboxReport(
  client: any,
  organizationId: string,
  range: ReportRange,
  filters: InboxReportFilters = {},
): Promise<InboxReport> {
  const baseWhere = convFilterWhere(organizationId, filters);
  const rw = rangeWhere(range);

  const [cohort, resolvedCohort, backlogStatus, backlogPriority, msgGroups, resolvedEvents, csatRows] =
    await Promise.all([
      client.conversation.findMany({
        where: { ...baseWhere, createdAt: rw },
        select: {
          id: true, channelType: true, status: true, priority: true, assigneeId: true,
          createdAt: true, firstResponseAt: true, resolvedAt: true,
          tags: { include: { tag: { select: { id: true, name: true } } } },
        },
        orderBy: { createdAt: 'asc' },
        take: MAX_CONVERSATIONS,
      }) as Promise<ConvRow[]>,
      client.conversation.findMany({
        where: { ...baseWhere, resolvedAt: rw },
        select: {
          id: true, channelType: true, status: true, priority: true, assigneeId: true,
          createdAt: true, firstResponseAt: true, resolvedAt: true,
        },
        take: MAX_CONVERSATIONS,
      }) as Promise<ConvRow[]>,
      client.conversation.groupBy({
        by: ['status'],
        where: { ...baseWhere, status: { in: ['NEW', 'IN_PROGRESS'] } },
        _count: { _all: true },
      }),
      client.conversation.groupBy({
        by: ['priority'],
        where: { ...baseWhere, status: { in: ['NEW', 'IN_PROGRESS'] } },
        _count: { _all: true },
      }),
      client.conversationMessage.groupBy({
        by: ['senderType'],
        where: { createdAt: rw, conversation: baseWhere },
        _count: { _all: true },
      }),
      client.conversationStatusEvent
        ? client.conversationStatusEvent.findMany({
            where: { organizationId, toStatus: 'RESOLVED', createdAt: rw },
            select: { conversationId: true },
            take: MAX_CONVERSATIONS,
          }).catch(() => [])
        : Promise.resolve([]),
      client.csatSurvey
        ? client.csatSurvey.findMany({
            where: {
              organizationId,
              ...(filters.agentId && filters.agentId !== 'woo' ? { agentId: filters.agentId } : {}),
              OR: [{ sentAt: rw }, { answeredAt: rw }, { createdAt: rw }],
            },
            select: { status: true, score: true, agentId: true, sentAt: true, answeredAt: true, createdAt: true },
            take: MAX_CONVERSATIONS,
          }).catch(() => [])
        : Promise.resolve([]),
    ]);

  const csatList = csatRows as any[];
  const truncated = cohort.length >= MAX_CONVERSATIONS || resolvedCohort.length >= MAX_CONVERSATIONS;

  // Pesan kohort + kohort resolusi untuk first-customer/first-response nyata.
  const convById = new Map<string, ConvRow>();
  for (const c of [...cohort, ...resolvedCohort]) convById.set(c.id, c);
  const messages = convById.size
    ? await client.conversationMessage.findMany({
        where: { conversationId: { in: [...convById.keys()] } },
        select: { conversationId: true, senderType: true, metadata: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
        take: MAX_MESSAGES,
      })
    : [];

  const firstCustomerAt = new Map<string, Date>();
  const firstResponseComputed = new Map<string, Date>();
  for (const m of messages) {
    if (m.senderType === 'CUSTOMER' && !firstCustomerAt.has(m.conversationId)) {
      firstCustomerAt.set(m.conversationId, m.createdAt);
    }
  }
  for (const m of messages) {
    const fc = firstCustomerAt.get(m.conversationId);
    if (!fc || firstResponseComputed.has(m.conversationId)) continue;
    if (
      (m.senderType === 'AGENT' || m.senderType === 'WOO') &&
      m.createdAt > fc &&
      !isCsatMessage(m.metadata)
    ) {
      firstResponseComputed.set(m.conversationId, m.createdAt);
    }
  }

  const firstResponseSeconds: number[] = [];
  let firstResponseUnavailable = 0;
  const perChannel = new Map<string, { conversations: number; fr: number[] }>();
  const perAgent = new Map<string, { conversations: number; resolved: number; fr: number[] }>();
  const perLabel = new Map<string, { label: string; conversations: number }>();

  for (const c of cohort) {
    const fc = firstCustomerAt.get(c.id);
    const fr = firstResponseComputed.get(c.id) ?? c.firstResponseAt ?? null;
    let frSeconds: number | null = null;
    if (fc && fr && fr > fc) {
      frSeconds = (fr.getTime() - fc.getTime()) / 1000;
      firstResponseSeconds.push(frSeconds);
    } else if (fc) {
      firstResponseUnavailable += 1;
    }
    const ch = perChannel.get(c.channelType) ?? { conversations: 0, fr: [] };
    ch.conversations += 1;
    if (frSeconds !== null) ch.fr.push(frSeconds);
    perChannel.set(c.channelType, ch);

    const agentKey = c.assigneeId ?? '';
    const ag = perAgent.get(agentKey) ?? { conversations: 0, resolved: 0, fr: [] };
    ag.conversations += 1;
    if (frSeconds !== null) ag.fr.push(frSeconds);
    perAgent.set(agentKey, ag);

    for (const t of c.tags ?? []) {
      const lb = perLabel.get(t.tag.id) ?? { label: t.tag.name, conversations: 0 };
      lb.conversations += 1;
      perLabel.set(t.tag.id, lb);
    }
  }

  // Resolusi: durasi hanya bila resolvedAt + pesan pelanggan pertama ada.
  const resolutionSeconds: number[] = [];
  let resolutionUnavailable = 0;
  for (const c of resolvedCohort) {
    const fc = firstCustomerAt.get(c.id);
    if (c.resolvedAt && fc && c.resolvedAt >= fc) {
      resolutionSeconds.push((c.resolvedAt.getTime() - fc.getTime()) / 1000);
    } else {
      resolutionUnavailable += 1;
    }
    const agentKey = c.assigneeId ?? '';
    const ag = perAgent.get(agentKey) ?? { conversations: 0, resolved: 0, fr: [] };
    ag.resolved += 1;
    perAgent.set(agentKey, ag);
  }
  // Selesai lama (status RESOLVED, resolvedAt kosong) dalam kohort =
  // tidak tersedia — dihitung jujur, tidak ditebak dari updatedAt.
  const legacyResolved = cohort.filter((c) => c.status === 'RESOLVED' && !c.resolvedAt).length;
  resolutionUnavailable += legacyResolved;

  const msgCount = (type: string) =>
    msgGroups.find((g: any) => g.senderType === type)?._count?._all ?? 0;
  const messagesIn = msgCount('CUSTOMER');
  const messagesOut = msgCount('AGENT') + msgCount('WOO');
  const messagesSystem = msgCount('SYSTEM');

  // Volume pesan per kanal (query terpisah, tetap terfilter).
  const channelMsg = await client.conversationMessage.findMany({
    where: { createdAt: rw, conversation: baseWhere },
    select: { senderType: true, conversation: { select: { channelType: true } } },
    take: MAX_MESSAGES,
  }).catch(() => []);
  const channelMsgCount = new Map<string, { in: number; out: number }>();
  for (const m of channelMsg) {
    const key = m.conversation?.channelType ?? '-';
    const cur = channelMsgCount.get(key) ?? { in: 0, out: 0 };
    if (m.senderType === 'CUSTOMER') cur.in += 1;
    else if (m.senderType === 'AGENT' || m.senderType === 'WOO') cur.out += 1;
    channelMsgCount.set(key, cur);
  }
  for (const key of channelMsgCount.keys()) {
    if (!perChannel.has(key)) perChannel.set(key, { conversations: 0, fr: [] });
  }

  const agentIds = [...perAgent.keys()].filter(Boolean);
  const csatAgentIds: string[] = [...new Set((csatRows as any[]).map((r: any) => r.agentId as string).filter(Boolean))];
  const users = await resolveUsers(client, [...agentIds, ...csatAgentIds]);
  const agentName = (id: string | null) =>
    id ? users.get(id)?.name ?? 'Pengguna tidak dikenal' : 'Woo / tanpa agen';

  // CSAT: sent dalam rentang; answered berdasar answeredAt dalam rentang.
  const inRange = (d: Date | null) => !!d && d >= range.start && d < range.endExclusive;
  const csatSent = csatList.filter((r: any) => inRange(r.sentAt)).length;
  const csatAnsweredRows = csatList.filter((r: any) => r.status === 'ANSWERED' && inRange(r.answeredAt) && r.score);
  const csatExpired = csatList.filter((r: any) => r.status === 'EXPIRED' && inRange(r.createdAt)).length;
  const csatFailed = csatList.filter((r: any) => r.status === 'FAILED' && inRange(r.createdAt)).length;
  const distribution = [1, 2, 3, 4, 5].map((score) => ({
    score,
    total: csatAnsweredRows.filter((r: any) => r.score === score).length,
  }));
  const csatByAgentMap = new Map<string, number[]>();
  for (const r of csatAnsweredRows) {
    const key = r.agentId ?? '';
    csatByAgentMap.set(key, [...(csatByAgentMap.get(key) ?? []), r.score]);
  }

  const resolvedDistinct = new Set(resolvedEvents.map((e: any) => e.conversationId)).size;

  return {
    range: { from: range.from, to: range.to, timezone: range.timezone, days: range.days },
    filters,
    truncated,
    summary: {
      conversationsCreated: cohort.length,
      messagesIn,
      messagesOut,
      messagesSystem,
      resolvedInRange: resolvedDistinct || resolvedCohort.length,
      firstResponse: durationStats(firstResponseSeconds),
      firstResponseUnavailable,
      resolution: durationStats(resolutionSeconds),
      resolutionUnavailable,
      backlogTotal: backlogStatus.reduce((a: number, r: any) => a + r._count._all, 0),
    },
    backlogByStatus: ['NEW', 'IN_PROGRESS'].map((status) => ({
      status,
      total: backlogStatus.find((r: any) => r.status === status)?._count?._all ?? 0,
    })),
    backlogByPriority: ['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((priority) => ({
      priority,
      total: backlogPriority.find((r: any) => r.priority === priority)?._count?._all ?? 0,
    })),
    byChannel: [...perChannel.entries()]
      .map(([channel, v]) => ({
        channel,
        conversations: v.conversations,
        messagesIn: channelMsgCount.get(channel)?.in ?? 0,
        messagesOut: channelMsgCount.get(channel)?.out ?? 0,
        firstResponseAvgSeconds: durationStats(v.fr).avgSeconds,
        firstResponseSamples: v.fr.length,
      }))
      .sort((a, b) => b.conversations - a.conversations || a.channel.localeCompare(b.channel)),
    byAgent: [...perAgent.entries()]
      .map(([key, v]) => ({
        agentId: key || null,
        agentName: agentName(key || null),
        conversations: v.conversations,
        resolved: v.resolved,
        firstResponseAvgSeconds: durationStats(v.fr).avgSeconds,
        firstResponseSamples: v.fr.length,
      }))
      .sort((a, b) => b.conversations - a.conversations || a.agentName.localeCompare(b.agentName, 'id')),
    byLabel: [...perLabel.entries()]
      .map(([tagId, v]) => ({ tagId, label: v.label, conversations: v.conversations }))
      .sort((a, b) => b.conversations - a.conversations || a.label.localeCompare(b.label, 'id')),
    csat: {
      sent: csatSent,
      answered: csatAnsweredRows.length,
      expired: csatExpired,
      failed: csatFailed,
      avgScore: csatAnsweredRows.length
        ? Math.round((csatAnsweredRows.reduce((a: number, r: any) => a + r.score, 0) / csatAnsweredRows.length) * 100) / 100
        : null,
      responseRatePercent: csatSent
        ? Math.round((csatAnsweredRows.length / csatSent) * 1000) / 10
        : null,
      distribution,
      byAgent: [...csatByAgentMap.entries()]
        .map(([key, scores]) => ({
          agentId: key || null,
          agentName: agentName(key || null),
          answered: scores.length,
          avgScore: Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100,
        }))
        .sort((a, b) => b.answered - a.answered),
    },
  };
}
