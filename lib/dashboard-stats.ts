/**
 * Normalisasi respons statistik dashboard (Fase 5 audit UI/UX).
 *
 * Dulu halaman dashboard mengakses stats.conversationsByDay dsb. tanpa
 * guard saat membangun seksi — bila API statistik gagal (stats null)
 * atau bentuknya tidak lengkap, halaman jatuh ke error boundary
 * padahal seksi lain (favorit, sapaan) masih bisa tampil. Fungsi ini
 * mengubah respons apa pun menjadi bentuk aman: null bila respons
 * bukan objek (halaman menampilkan error state), selain itu semua
 * field numerik/array dijamin ada dengan nilai bawaan 0 / [].
 */
export interface DashboardStats {
  cards: {
    totalCustomers: number;
    newLeads: number;
    openConversations: number;
    conversionRate: number;
    pendingFollowUps: number;
  };
  conversationsByDay: Array<{ day: string; count: number }>;
  leadsByStage: Array<{ name: string; color: string; count: number }>;
  recentActivities: any[];
  topAgents: any[];
  crmWidget: {
    pipelineValue: number;
    openDeals: number;
    totalLeads: number;
    wonInRange: number;
    lostInRange: number;
    followUpOverdue: number;
    followUpDue7Days: number;
  } | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function arr(v: unknown): any[] {
  return Array.isArray(v) ? v : [];
}

export function normalizeDashboardStats(data: unknown): DashboardStats | null {
  if (!isRecord(data)) return null;
  const cards = isRecord(data.cards) ? data.cards : {};
  const widget = isRecord(data.crmWidget) ? data.crmWidget : null;
  return {
    cards: {
      totalCustomers: num(cards.totalCustomers),
      newLeads: num(cards.newLeads),
      openConversations: num(cards.openConversations),
      conversionRate: num(cards.conversionRate),
      pendingFollowUps: num(cards.pendingFollowUps),
    },
    conversationsByDay: arr(data.conversationsByDay)
      .filter(isRecord)
      .map((r) => ({ day: String(r.day ?? ''), count: num(r.count) })),
    leadsByStage: arr(data.leadsByStage)
      .filter(isRecord)
      .map((r) => ({
        name: String(r.name ?? ''),
        color: String(r.color ?? '#087BFF'),
        count: num(r.count),
      })),
    recentActivities: arr(data.recentActivities),
    topAgents: arr(data.topAgents),
    crmWidget: widget
      ? {
          pipelineValue: num(widget.pipelineValue),
          openDeals: num(widget.openDeals),
          totalLeads: num(widget.totalLeads),
          wonInRange: num(widget.wonInRange),
          lostInRange: num(widget.lostInRange),
          followUpOverdue: num(widget.followUpOverdue),
          followUpDue7Days: num(widget.followUpDue7Days),
        }
      : null,
  };
}
