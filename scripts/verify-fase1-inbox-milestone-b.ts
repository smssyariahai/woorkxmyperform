/**
 * Verifikasi Fase 1 Inbox milestone B (porting fitur Chatwoot,
 * 2026-12-11) — service-level di DB tenant WOORK.ID staging (route
 * handler butuh sesi login; logika yang diuji SAMA dengan route:
 * lib/inbox/conversations.ts + lib/crm/notes.ts) + asersi sumber
 * wiring route/UI.
 *
 * Kasus:
 *  1. Status kanonis: tidak ada penulis OPEN percakapan tersisa
 *     (webhook Meta + eskalasi BotFlow + dashboard), dan seluruh tenant
 *     aktif bebas status OPEN/WAITING/CLOSED (backfill terbukti).
 *  2. Prioritas: default NORMAL, ubah HIGH, filter prioritas.
 *  3. Snooze: ditunda -> hilang dari daftar aktif, tampil di filter
 *     Ditunda, tetap ketemu pencarian eksplisit; lewat waktu -> bangun
 *     lagi di daftar aktif; batalkan -> aktif.
 *  4. Label percakapan: pasang 2 -> lepas 1, filter label, kantor lain
 *     ditolak.
 *  5. Assign ke agen lain + validasi bukan anggota ditolak + lepas ke Woo.
 *  6. Catatan internal: tersimpan, TIDAK membuat ConversationMessage,
 *     dan isi catatan TIDAK ketemu pencarian pesan (tidak masuk jalur
 *     kirim/pencarian pelanggan).
 *  7. Pencarian isi pesan menemukan percakapan dari body pesan.
 *  8. Asersi sumber UI: mode Catatan internal, bunyi hanya pesan
 *     pelanggan + mute localStorage, badge/filter daftar.
 *
 * Semua data uji dihapus di finally.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase1-inbox-milestone-b.ts
 */
import { readFileSync } from 'node:fs';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import {
  assignConversation,
  buildConversationListWhere,
  getConversationTags,
  parseSnoozedUntil,
  syncConversationTags,
} from '../lib/inbox/conversations';
import { isConversationPriority, isSnoozed } from '../lib/inbox/conversation-meta';
import { createConversationNote, listConversationNotes } from '../lib/crm/notes';
import { listAssignableMembers } from '../lib/crm/assignment';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const phrase = `frasaunik${stamp}`;
const notePhrase = `catatanrahasia${stamp}`;
const tagA = `UjiInboxA-${stamp}`;
const tagB = `UjiInboxB-${stamp}`;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function listIds(db: any, organizationId: string, opts: Record<string, any>): Promise<string[]> {
  const where = buildConversationListWhere({ organizationId, tenantFields: true, ...opts });
  const rows = await db.conversation.findMany({ where, select: { id: true } });
  return rows.map((r: any) => r.id);
}

async function main() {
  // 1a. Asersi sumber penulis status.
  const meta = readFileSync('app/api/webhooks/meta/route.ts', 'utf8');
  const bot = readFileSync('lib/bot/engine.ts', 'utf8');
  const dash = readFileSync('app/api/dashboard/stats/route.ts', 'utf8');
  check(
    'webhook Meta tidak menulis OPEN (baru=NEW, RESOLVED dibuka NEW)',
    !meta.includes("status: 'OPEN'") && meta.includes("status: 'NEW'") &&
      meta.includes("conv.status === 'RESOLVED' ? { status: 'NEW' }"),
  );
  check(
    'eskalasi BotFlow -> TEAM + NEW (belum ada agen penangan)',
    !bot.includes("status: 'OPEN'") && bot.includes("assignedTo: 'TEAM', status: 'NEW'"),
  );
  check(
    'dashboard stats hanya status kanonis',
    dash.includes("status: { in: ['NEW', 'IN_PROGRESS'] }") && !dash.includes("'OPEN'"),
  );

  // 1b. Backfill terbukti di semua tenant aktif.
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true },
  });
  let nonCanonical = 0;
  for (const t of tenants) {
    const client: any = await getTenantClientForCode(t.tenantCode);
    nonCanonical += await client.conversation.count({
      where: { status: { in: ['OPEN', 'WAITING', 'CLOSED'] } },
    });
  }
  check(
    `semua tenant aktif (${tenants.length}) bebas status non-kanonis`,
    tenants.length > 0 && nonCanonical === 0,
    `sisa=${nonCanonical}`,
  );
  await masterPrisma.$disconnect();

  const db: any = await getTenantClientForCode(WOORK_CODE);
  const org = await db.organization.findFirst({ select: { id: true } });
  if (!org) throw new Error('Organization tenant tidak ditemukan');
  const organizationId = org.id;
  const members = await listAssignableMembers(db, organizationId);
  check('ada anggota assignable untuk uji assign', members.length > 0, `n=${members.length}`);
  const agent = members[0];

  const customer = await db.customer.create({
    data: { organizationId, name: `Uji Inbox B ${stamp}` },
  });
  try {
    const conv = await db.conversation.create({
      data: {
        organizationId,
        customerId: customer.id,
        channelType: 'WHATSAPP',
        status: 'NEW',
        assignedTo: 'WOO',
        lastMessageAt: new Date(),
      },
    });
    await db.conversationMessage.create({
      data: { conversationId: conv.id, senderType: 'CUSTOMER', body: `Halo, ${phrase} tolong dibantu` },
    });

    // 2. Prioritas.
    check('prioritas default NORMAL', conv.priority === 'NORMAL' && conv.snoozedUntil === null);
    check('validasi prioritas', isConversationPriority('URGENT') && !isConversationPriority('OPEN'));
    await db.conversation.update({ where: { id: conv.id }, data: { priority: 'HIGH' } });
    check(
      'filter prioritas HIGH menemukan, LOW tidak',
      (await listIds(db, organizationId, { priority: 'HIGH' })).includes(conv.id) &&
        !(await listIds(db, organizationId, { priority: 'LOW' })).includes(conv.id),
    );

    // 3. Snooze.
    const future = new Date(Date.now() + 3600_000);
    check(
      'parseSnoozedUntil ISO/null/invalid',
      parseSnoozedUntil(future.toISOString()).ok &&
        parseSnoozedUntil(null).ok &&
        !parseSnoozedUntil('bukan-tanggal').ok,
    );
    await db.conversation.update({ where: { id: conv.id }, data: { snoozedUntil: future } });
    check('isSnoozed masa depan = true', isSnoozed(future));
    check(
      'ditunda: hilang dari daftar aktif',
      !(await listIds(db, organizationId, { filter: 'all' })).includes(conv.id),
    );
    check(
      'ditunda: tampil di filter Ditunda',
      (await listIds(db, organizationId, { filter: 'snoozed' })).includes(conv.id),
    );
    check(
      'ditunda: pencarian eksplisit tetap menemukan',
      (await listIds(db, organizationId, { q: phrase })).includes(conv.id),
    );
    const past = new Date(Date.now() - 60_000);
    await db.conversation.update({ where: { id: conv.id }, data: { snoozedUntil: past } });
    check(
      'lewat waktu tunda: bangun lagi di daftar aktif (tanpa cron)',
      !isSnoozed(past) && (await listIds(db, organizationId, { filter: 'all' })).includes(conv.id),
    );
    await db.conversation.update({ where: { id: conv.id }, data: { snoozedUntil: null } });

    // 4. Label percakapan.
    let tags = await syncConversationTags(db, organizationId, conv.id, [tagA, tagB]);
    check('pasang 2 label percakapan', !!tags && tags.length === 2);
    tags = await syncConversationTags(db, organizationId, conv.id, [tagB]);
    check(
      'lepas 1 label percakapan (PUT set)',
      !!tags && tags.map((t) => t.name).join() === tagB &&
        (await getConversationTags(db, conv.id)).map((t) => t.name).join() === tagB,
    );
    const tagRow = await db.tag.findFirst({ where: { organizationId, name: tagB } });
    check(
      'filter label menemukan percakapan',
      !!tagRow && (await listIds(db, organizationId, { tagId: tagRow.id })).includes(conv.id),
    );
    check(
      'label percakapan kantor lain ditolak',
      (await syncConversationTags(db, `org-lain-${stamp}`, conv.id, [tagA])) === null,
    );

    // 5. Assign ke agen lain + validasi + lepas.
    const assigned = await assignConversation(db, {
      organizationId,
      conversationId: conv.id,
      target: { kind: 'agent', userId: agent.id },
      actorId: `aktor-uji-${stamp}`,
      actorName: 'Aktor Uji',
    });
    check(
      'assign ke agen lain: TEAM + assignee + IN_PROGRESS',
      assigned.ok &&
        assigned.conversation.assignedTo === 'TEAM' &&
        assigned.conversation.assigneeId === agent.id &&
        assigned.conversation.status === 'IN_PROGRESS' &&
        assigned.assignee?.name === agent.name &&
        assigned.systemBody.includes('menugaskan'),
    );
    const rejected = await assignConversation(db, {
      organizationId,
      conversationId: conv.id,
      target: { kind: 'agent', userId: `bukan-anggota-${stamp}` },
      actorId: agent.id,
      actorName: agent.name,
    });
    check('assign bukan anggota aktif ditolak', !rejected.ok && rejected.error === 'NOT_MEMBER');
    const afterReject = await db.conversation.findUnique({ where: { id: conv.id } });
    check('penolakan tidak mengubah assignee', afterReject.assigneeId === agent.id);
    const released = await assignConversation(db, {
      organizationId,
      conversationId: conv.id,
      target: { kind: 'woo' },
      actorId: agent.id,
      actorName: agent.name,
    });
    check(
      'lepas assignment kembali ke Woo tanpa assignee',
      released.ok && released.conversation.assignedTo === 'WOO' && released.conversation.assigneeId === null,
    );

    // 6. Catatan internal tidak masuk jalur kirim/pencarian pesan.
    const msgBefore = await db.conversationMessage.count({ where: { conversationId: conv.id } });
    const note = await createConversationNote(db, {
      organizationId,
      conversationId: conv.id,
      authorId: agent.id,
      authorName: agent.name,
      body: `Internal saja: ${notePhrase}`,
    });
    const msgAfter = await db.conversationMessage.count({ where: { conversationId: conv.id } });
    check(
      'catatan internal tersimpan tanpa ConversationMessage baru',
      !!note && msgBefore === msgAfter,
      `pesan ${msgBefore}->${msgAfter}`,
    );
    check(
      'isi catatan TIDAK ketemu pencarian isi pesan',
      !(await listIds(db, organizationId, { q: notePhrase })).includes(conv.id),
    );
    const threadNotes = await listConversationNotes(db, organizationId, conv.id);
    check(
      'catatan tampil di daftar catatan thread',
      !!threadNotes && threadNotes.some((n) => n.id === note?.id),
    );

    // 7. Pencarian isi pesan + nama.
    check(
      'pencarian isi pesan menemukan percakapan',
      (await listIds(db, organizationId, { q: phrase.toUpperCase() })).includes(conv.id),
    );
    check(
      'pencarian nama pelanggan tetap jalan',
      (await listIds(db, organizationId, { q: `Uji Inbox B ${stamp}` })).includes(conv.id),
    );
    check(
      'pencarian tanpa hasil tidak menemukan',
      !(await listIds(db, organizationId, { q: `tidakada${stamp}` })).includes(conv.id),
    );
  } finally {
    await db.customer.delete({ where: { id: customer.id } }).catch(() => {});
    await db.tag
      .deleteMany({ where: { organizationId, name: { in: [tagA, tagB] } } })
      .catch(() => {});
  }

  // 8. Asersi sumber UI/API.
  const thread = readFileSync('components/inbox/ChatThread.tsx', 'utf8');
  check(
    'UI thread: mode Catatan internal terpisah dari Balas',
    thread.includes("mode === 'note'") &&
      thread.includes('Catatan internal — hanya tim') &&
      thread.includes('/notes'),
  );
  check(
    'UI thread: kontrol prioritas + agen + label + tunda',
    thread.includes('Prioritas') &&
      thread.includes('/api/assignable-members?for=inbox') &&
      thread.includes('TagPicker') &&
      thread.includes('Tunda 1 jam'),
  );
  const inbox = readFileSync('components/inbox/InboxClient.tsx', 'utf8');
  check(
    'UI daftar: filter Ditunda/prioritas/label + badge',
    inbox.includes("key: 'snoozed'") &&
      inbox.includes("label: 'Prioritas'") &&
      inbox.includes("label: 'Label'") &&
      inbox.includes('PRIORITY_BADGE'),
  );
  check(
    'bunyi hanya pesan pelanggan non-terbuka + mute localStorage',
    inbox.includes("d.message?.senderType === 'CUSTOMER'") &&
      inbox.includes('selectedIdRef.current') &&
      inbox.includes("localStorage.getItem('woork-inbox-muted')") &&
      inbox.includes('AudioContext'),
  );
  const tagsRoute = readFileSync('app/api/conversations/[id]/tags/route.ts', 'utf8');
  check(
    'API label percakapan berizin INBOX_VIEW/INBOX_REPLY',
    tagsRoute.includes("requirePermission('INBOX_VIEW')") &&
      tagsRoute.includes("requirePermission('INBOX_REPLY')"),
  );
  const notesRoute = readFileSync('app/api/conversations/[id]/notes/route.ts', 'utf8');
  check(
    'catatan internal tidak disiarkan sebagai message:new',
    !notesRoute.includes('publishMessage'),
  );

  console.log(`\nHasil: ${pass} lulus, ${fail} gagal`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('GAGAL menjalankan verifikasi:', e?.message ?? e);
  process.exit(1);
});
