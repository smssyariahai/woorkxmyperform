// Timeline menyatu detail pelanggan (Fase 2 CRM, 2026-12-11).
//
// Satu urutan kronologis (terbaru dulu) menggabungkan:
// - pesan percakapan (ConversationMessage pelanggan ini),
// - catatan (Note; conversationId terisi = catatan INTERNAL tim —
//   ditandai internal:true, tetap hanya tampil di permukaan tim,
//   tidak pernah menjadi pesan terkirim),
// - aktivitas (Activity, termasuk LEAD_STAGE_CHANGED),
// - follow-up (waktu = completedAt bila DONE, selain itu
//   scheduledAt; status ikut ditampilkan),
// - lead (dibuat + diperbarui bila updatedAt != createdAt),
// - deal (dibuat + diperbarui bila updatedAt != createdAt).
//
// Anti-dobel: Activity LEAD_CREATED / DEAL_CREATED /
// FOLLOWUP_UPDATED tidak dimasukkan karena peristiwa yang sama
// sudah terwakili item lead/deal/follow-up-nya.
//
// Pagination jujur: total = jumlah seluruh item semua sumber;
// setiap sumber diambil maks offset+limit baris terbarunya lalu
// digabung+diurutkan di server — tidak memuat tak terbatas
// (limit maks 100, offset maks 1000).

export const TIMELINE_MAX_LIMIT = 100;
export const TIMELINE_MAX_OFFSET = 1000;
const EXCLUDED_ACTIVITY_TYPES = ['LEAD_CREATED', 'DEAL_CREATED', 'FOLLOWUP_UPDATED'];

export type TimelineItemKind =
  | 'message'
  | 'note'
  | 'activity'
  | 'followup'
  | 'lead'
  | 'deal';

export interface TimelineItem {
  /** Unik per sumber: "<kind>:<id>" (+ ":updated" untuk lead/deal). */
  id: string;
  kind: TimelineItemKind;
  at: Date;
  title: string;
  body: string | null;
  /** Nama pelaku/pengirim dari mirror User bila ada. */
  actorName: string | null;
  /** Catatan internal thread (hanya tim). */
  internal?: boolean;
  status?: string | null;
  /** Tautan permukaan terkait (Inbox/kanban/detail). */
  href: string | null;
}

export interface TimelineClient {
  customer: { findFirst(args: any): Promise<{ id: string } | null> };
  conversationMessage: {
    findMany(args: any): Promise<Array<{
      id: string; conversationId: string; senderType: string; senderId: string | null;
      body: string; messageType: string; attachmentName: string | null; createdAt: Date;
      conversation: { channelType: string };
    }>>;
    count(args: any): Promise<number>;
  };
  note: {
    findMany(args: any): Promise<Array<{
      id: string; conversationId: string | null; authorId: string; body: string; createdAt: Date;
    }>>;
    count(args: any): Promise<number>;
  };
  activity: {
    findMany(args: any): Promise<Array<{
      id: string; actorId: string | null; type: string; title: string;
      description: string | null; createdAt: Date;
    }>>;
    count(args: any): Promise<number>;
  };
  followUp: {
    findMany(args: any): Promise<Array<{
      id: string; assignedToId: string | null; scheduledAt: Date; status: string;
      notes: string | null; completedAt: Date | null; createdAt: Date;
    }>>;
    count(args: any): Promise<number>;
  };
  lead: {
    findFirst(args: any): Promise<{
      id: string; ownerId: string | null; value: number | null;
      createdAt: Date; updatedAt: Date; stage: { name: string };
    } | null>;
  };
  deal: {
    findMany(args: any): Promise<Array<{
      id: string; title: string; value: number | null; status: string;
      ownerId: string | null; createdAt: Date; updatedAt: Date; stage: { name: string };
    }>>;
    count(args: any): Promise<number>;
  };
  user: {
    findMany(args: any): Promise<Array<{ id: string; name: string | null }>>;
  };
}

const FOLLOWUP_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Menunggu',
  DONE: 'Selesai',
  CANCELLED: 'Batal',
};

function truncate(s: string, max = 500): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export interface CustomerTimeline {
  items: TimelineItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/**
 * Timeline pelanggan di kantor pemanggil. Null bila pelanggan tidak
 * ada di kantor itu (tenant lain = tidak ditemukan).
 */
export async function getCustomerTimeline(
  client: TimelineClient,
  args: { organizationId: string; customerId: string; limit?: number; offset?: number },
): Promise<CustomerTimeline | null> {
  const customer = await client.customer.findFirst({
    where: { id: args.customerId, organizationId: args.organizationId },
    select: { id: true },
  });
  if (!customer) return null;

  const limit = Math.min(Math.max(Math.floor(args.limit ?? 30) || 30, 1), TIMELINE_MAX_LIMIT);
  const offset = Math.min(Math.max(Math.floor(args.offset ?? 0) || 0, 0), TIMELINE_MAX_OFFSET);
  const take = offset + limit;
  const org = args.organizationId;
  const cid = customer.id;

  const messageWhere = { conversation: { customerId: cid, organizationId: org } };
  const noteWhere = { organizationId: org, customerId: cid };
  const activityWhere = {
    organizationId: org,
    customerId: cid,
    type: { notIn: EXCLUDED_ACTIVITY_TYPES },
  };
  const followUpWhere = { organizationId: org, customerId: cid };
  const dealWhere = { organizationId: org, customerId: cid };

  const [
    messages, messageTotal,
    notes, noteTotal,
    activities, activityTotal,
    followUps, followUpTotal,
    lead,
    deals, dealTotal,
  ] = await Promise.all([
    client.conversationMessage.findMany({
      where: messageWhere,
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true, conversationId: true, senderType: true, senderId: true,
        body: true, messageType: true, attachmentName: true, createdAt: true,
        conversation: { select: { channelType: true } },
      },
    }),
    client.conversationMessage.count({ where: messageWhere }),
    client.note.findMany({
      where: noteWhere, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, conversationId: true, authorId: true, body: true, createdAt: true },
    }),
    client.note.count({ where: noteWhere }),
    client.activity.findMany({
      where: activityWhere, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, actorId: true, type: true, title: true, description: true, createdAt: true },
    }),
    client.activity.count({ where: activityWhere }),
    // Urut waktu timeline follow-up tidak sama dengan satu kolom;
    // ambil take teratas menurut scheduledAt DAN completedAt tidak
    // bisa sekali query — scheduledAt adalah patokan utama, item
    // DONE memakai completedAt saat ditampilkan/diurutkan gabungan.
    client.followUp.findMany({
      where: followUpWhere, orderBy: { scheduledAt: 'desc' }, take,
      select: {
        id: true, assignedToId: true, scheduledAt: true, status: true,
        notes: true, completedAt: true, createdAt: true,
      },
    }),
    client.followUp.count({ where: followUpWhere }),
    client.lead.findFirst({
      where: { organizationId: org, customerId: cid },
      select: {
        id: true, ownerId: true, value: true, createdAt: true, updatedAt: true,
        stage: { select: { name: true } },
      },
    }),
    client.deal.findMany({
      where: dealWhere, orderBy: { updatedAt: 'desc' }, take,
      select: {
        id: true, title: true, value: true, status: true, ownerId: true,
        createdAt: true, updatedAt: true, stage: { select: { name: true } },
      },
    }),
    client.deal.count({ where: dealWhere }),
  ]);

  // Lead/deal menyumbang 1 item dibuat + 1 item diperbarui (bila
  // pernah diubah) — total dihitung dengan aturan yang sama.
  const leadItems = lead ? (lead.updatedAt.getTime() > lead.createdAt.getTime() ? 2 : 1) : 0;
  const dealExtra = deals.filter((d) => d.updatedAt.getTime() > d.createdAt.getTime()).length;
  // dealExtra hanya dari halaman yang diambil; total deal jujur
  // memakai count + ekstra yang diketahui. Bila deal > take, total
  // adalah batas bawah — hasMore tetap benar karena offset+limit
  // < total selama masih ada sumber lain/deal tersisa.
  const total =
    messageTotal + noteTotal + activityTotal + followUpTotal + leadItems + dealTotal + dealExtra;

  const actorIds = [
    ...new Set(
      [
        ...messages.map((m) => m.senderId),
        ...notes.map((n) => n.authorId),
        ...activities.map((a) => a.actorId),
        ...followUps.map((f) => f.assignedToId),
        lead?.ownerId ?? null,
        ...deals.map((d) => d.ownerId),
      ].filter((v): v is string => !!v),
    ),
  ];
  const users = actorIds.length
    ? await client.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  const actor = (id: string | null | undefined) => (id ? nameById.get(id) ?? null : null);

  const items: TimelineItem[] = [];
  for (const m of messages) {
    const fromCustomer = m.senderType === 'CUSTOMER';
    items.push({
      id: `message:${m.id}`,
      kind: 'message',
      at: m.createdAt,
      title: fromCustomer
        ? `Pesan masuk (${m.conversation.channelType})`
        : m.senderType === 'SYSTEM'
          ? 'Pesan sistem'
          : `Pesan keluar (${m.conversation.channelType})`,
      body: truncate(m.body || (m.attachmentName ? `Lampiran: ${m.attachmentName}` : '(media)')),
      actorName: fromCustomer ? null : actor(m.senderId),
      href: `/inbox?c=${m.conversationId}`,
    });
  }
  for (const n of notes) {
    items.push({
      id: `note:${n.id}`,
      kind: 'note',
      at: n.createdAt,
      title: n.conversationId ? 'Catatan internal' : 'Catatan',
      body: truncate(n.body),
      actorName: actor(n.authorId),
      internal: !!n.conversationId,
      href: n.conversationId ? `/inbox?c=${n.conversationId}` : null,
    });
  }
  for (const a of activities) {
    items.push({
      id: `activity:${a.id}`,
      kind: 'activity',
      at: a.createdAt,
      title: a.title,
      body: a.description ? truncate(a.description) : null,
      actorName: actor(a.actorId),
      status: a.type,
      href: null,
    });
  }
  for (const f of followUps) {
    items.push({
      id: `followup:${f.id}`,
      kind: 'followup',
      at: f.status === 'DONE' && f.completedAt ? f.completedAt : f.scheduledAt,
      title: `Follow up — ${FOLLOWUP_STATUS_LABELS[f.status] ?? f.status}`,
      body: f.notes ? truncate(f.notes) : null,
      actorName: actor(f.assignedToId),
      status: f.status,
      href: `/crm/customers/${cid}`,
    });
  }
  if (lead) {
    items.push({
      id: `lead:${lead.id}`,
      kind: 'lead',
      at: lead.createdAt,
      title: 'Lead dibuat',
      body: `Tahap ${lead.stage.name}${lead.value ? ` · Rp ${lead.value.toLocaleString('id-ID')}` : ''}`,
      actorName: actor(lead.ownerId),
      status: lead.stage.name,
      href: '/crm/leads',
    });
    if (lead.updatedAt.getTime() > lead.createdAt.getTime()) {
      items.push({
        id: `lead:${lead.id}:updated`,
        kind: 'lead',
        at: lead.updatedAt,
        title: 'Lead diperbarui',
        body: `Tahap saat ini ${lead.stage.name}`,
        actorName: actor(lead.ownerId),
        status: lead.stage.name,
        href: '/crm/leads',
      });
    }
  }
  for (const d of deals) {
    items.push({
      id: `deal:${d.id}`,
      kind: 'deal',
      at: d.createdAt,
      title: `Deal dibuat — ${d.title}`,
      body: `${d.stage.name}${d.value ? ` · Rp ${d.value.toLocaleString('id-ID')}` : ''}`,
      actorName: actor(d.ownerId),
      status: d.status,
      href: `/crm/customers/${cid}`,
    });
    if (d.updatedAt.getTime() > d.createdAt.getTime()) {
      items.push({
        id: `deal:${d.id}:updated`,
        kind: 'deal',
        at: d.updatedAt,
        title: `Deal diperbarui — ${d.title}`,
        body: `Tahap ${d.stage.name} · status ${d.status}`,
        actorName: actor(d.ownerId),
        status: d.status,
        href: `/crm/customers/${cid}`,
      });
    }
  }

  items.sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id));
  const page = items.slice(offset, offset + limit);
  return { items: page, total, limit, offset, hasMore: offset + page.length < total };
}
