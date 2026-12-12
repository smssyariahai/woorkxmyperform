/**
 * Verifikasi fondasi bersama Fase 1 Inbox (Chatwoot) + CRM (Twenty),
 * milestone A (2026-12-11) — service-level di DB tenant WOORK.ID staging
 * (route handler butuh sesi login; logika yang diuji SAMA dengan yang
 * dipakai route: lib/crm/tags.ts, assignment.ts, notes.ts) + asersi
 * sumber untuk wiring route/UI.
 *
 * Kasus:
 *  1. normalizeTagNames: trim + dedup tak peka huruf + buang kosong.
 *  2. syncCustomerTags (semantik PUT pelanggan & PUT label Inbox):
 *     pasang 2 -> lepas 1 + tambah 1 -> kosongkan; katalog tag tetap ada.
 *  3. listTags memuat tag uji + hitungan pelanggan.
 *  4. listAssignableMembers tidak kosong; isAssignableMember benar/salah.
 *  5. resolveUsers + pickUser (id dikenal & tidak dikenal).
 *  6. Catatan pelanggan lama: conversationId NULL, tampil di daftar CRM.
 *  7. Catatan internal thread: conversationId terisi, customerId dari
 *     percakapan, tampil di daftar thread DAN daftar catatan pelanggan.
 *  8. Catatan thread kantor lain ditolak (null) untuk buat + daftar.
 *  9. Catatan TIDAK membuat ConversationMessage (tak terkirim ke pelanggan).
 * 10. Hapus percakapan -> catatan bertahan, conversationId jadi NULL.
 * 11. Asersi sumber: PUT pelanggan menerapkan d.tags, panel Inbox
 *     menyimpan label, form CRM punya TagPicker + pemilih pemilik,
 *     API catatan thread berizin INBOX_VIEW/INBOX_REPLY.
 *
 * Semua data uji dihapus di finally.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase1-inbox-crm-fondasi.ts
 */
import { readFileSync } from 'node:fs';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { getCustomerTags, listTags, normalizeTagNames, syncCustomerTags } from '../lib/crm/tags';
import {
  isAssignableMember,
  listAssignableMembers,
  pickUser,
  resolveUsers,
} from '../lib/crm/assignment';
import {
  createConversationNote,
  createCustomerNote,
  listConversationNotes,
  listCustomerNotes,
} from '../lib/crm/notes';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const tagA = `UjiFondasiA-${stamp}`;
const tagB = `UjiFondasiB-${stamp}`;
const tagC = `UjiFondasiC-${stamp}`;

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

async function main() {
  const db = await getTenantClientForCode(WOORK_CODE);
  const org = await db.organization.findFirst({ select: { id: true } });
  if (!org) throw new Error('Organization tenant tidak ditemukan');
  const organizationId = org.id;

  // 1. Normalisasi nama tag (murni).
  check(
    'normalizeTagNames trim+dedup+kosong',
    JSON.stringify(normalizeTagNames([' VIP ', 'vip', '', '  ', 'Baru'])) ===
      JSON.stringify(['VIP', 'Baru']),
  );

  // 4-5. Assignment bersama (baca saja).
  const members = await listAssignableMembers(db, organizationId);
  check('listAssignableMembers tidak kosong', members.length > 0, `n=${members.length}`);
  const author = members[0];
  check(
    'isAssignableMember anggota asli = true',
    !!author && (await isAssignableMember(db, organizationId, author.id)),
  );
  check(
    'isAssignableMember id acak = false',
    !(await isAssignableMember(db, organizationId, `tidak-ada-${stamp}`)),
  );
  const resolved = await resolveUsers(db, [author?.id, null, undefined, `tidak-ada-${stamp}`]);
  check(
    'resolveUsers + pickUser id dikenal',
    pickUser(resolved, author?.id)?.name === author?.name,
  );
  check('pickUser id tidak dikenal = null', pickUser(resolved, `tidak-ada-${stamp}`) === null);

  const customer = await db.customer.create({
    data: { organizationId, name: `Uji Fondasi ${stamp}`, ownerId: author?.id ?? null },
  });
  let conversationId: string | null = null;
  try {
    // 2. Semantik PUT: pasang -> lepas+tambah -> kosongkan.
    let tags = await syncCustomerTags(db, organizationId, customer.id, [tagA, tagB]);
    check('sync pasang 2 label', tags.map((t) => t.name).join() === [tagA, tagB].sort().join());
    tags = await syncCustomerTags(db, organizationId, customer.id, [tagB, tagC]);
    check(
      'sync lepas 1 + tambah 1 (PUT)',
      tags.map((t) => t.name).join() === [tagB, tagC].sort().join(),
      tags.map((t) => t.name).join(),
    );
    check(
      'getCustomerTags sesuai set akhir',
      (await getCustomerTags(db, customer.id)).map((t) => t.name).join() ===
        [tagB, tagC].sort().join(),
    );

    // 3. Katalog label.
    const catalog = await listTags(db, organizationId);
    const entryC = catalog.find((t) => t.name === tagC);
    check('listTags memuat label uji + hitungan', !!entryC && entryC.customerCount >= 1);

    tags = await syncCustomerTags(db, organizationId, customer.id, []);
    check('sync kosongkan semua label', tags.length === 0 && (await getCustomerTags(db, customer.id)).length === 0);
    check(
      'label dilepas tetap di katalog kantor',
      (await listTags(db, organizationId)).some((t) => t.name === tagA),
    );

    // 6-10. Catatan bersama.
    const conv = await db.conversation.create({
      data: { organizationId, customerId: customer.id, channelType: 'WHATSAPP' },
    });
    conversationId = conv.id;
    const msgBefore = await db.conversationMessage.count({ where: { conversationId: conv.id } });

    const crmNote = await createCustomerNote(db, {
      organizationId,
      customerId: customer.id,
      authorId: author.id,
      authorName: author.name,
      body: `Catatan pelanggan uji ${stamp}`,
    });
    check('catatan pelanggan conversationId NULL', !crmNote.conversationId);

    const threadNote = await createConversationNote(db, {
      organizationId,
      conversationId: conv.id,
      authorId: author.id,
      authorName: author.name,
      body: `Catatan internal thread uji ${stamp}`,
    });
    check(
      'catatan thread terikat percakapan + pelanggan',
      !!threadNote && threadNote.conversationId === conv.id && threadNote.customerId === customer.id,
    );
    check('penulis catatan ter-resolve', threadNote?.author?.name === author.name);

    const threadList = await listConversationNotes(db, organizationId, conv.id);
    check(
      'daftar catatan thread memuat catatan internal saja',
      !!threadList && threadList.length === 1 && threadList[0].id === threadNote?.id,
    );
    const customerList = await listCustomerNotes(db, organizationId, customer.id);
    check(
      'daftar catatan pelanggan memuat CRM + thread (satu model)',
      customerList.length === 2 &&
        customerList.some((n) => n.id === crmNote.id) &&
        customerList.some((n) => n.id === threadNote?.id),
    );

    check(
      'catatan thread kantor lain ditolak',
      (await createConversationNote(db, {
        organizationId: `org-lain-${stamp}`,
        conversationId: conv.id,
        authorId: author.id,
        body: 'tidak boleh',
      })) === null &&
        (await listConversationNotes(db, `org-lain-${stamp}`, conv.id)) === null,
    );

    const msgAfter = await db.conversationMessage.count({ where: { conversationId: conv.id } });
    check('catatan tidak membuat ConversationMessage', msgBefore === 0 && msgAfter === 0);

    // 10. Hapus percakapan -> catatan bertahan sebagai catatan pelanggan.
    await db.conversation.delete({ where: { id: conv.id } });
    conversationId = null;
    const survived = await db.note.findUnique({ where: { id: threadNote!.id } });
    check(
      'hapus percakapan: catatan bertahan, conversationId NULL',
      !!survived && survived.conversationId === null && survived.customerId === customer.id,
    );
  } finally {
    if (conversationId) {
      await db.conversation.delete({ where: { id: conversationId } }).catch(() => {});
    }
    await db.customer.delete({ where: { id: customer.id } }).catch(() => {});
    await db.tag
      .deleteMany({ where: { organizationId, name: { in: [tagA, tagB, tagC] } } })
      .catch(() => {});
  }

  // 11. Asersi sumber wiring.
  const putRoute = readFileSync('app/api/customers/[id]/route.ts', 'utf8');
  check(
    'PUT pelanggan menerapkan d.tags via syncCustomerTags',
    putRoute.includes('syncCustomerTags(prisma, ctx.organizationId, customer.id, d.tags)'),
  );
  check(
    'PUT parsial tidak mengosongkan field tak terkirim',
    putRoute.includes('phone: d.phone === undefined ? undefined'),
  );
  const panel = readFileSync('components/inbox/CustomerPanel.tsx', 'utf8');
  check(
    'panel Inbox menyimpan label (PUT tags?for=inbox)',
    panel.includes('/tags?for=inbox') && panel.includes('TagPicker'),
  );
  const crm = readFileSync('components/crm/CrmClient.tsx', 'utf8');
  check(
    'form CRM punya TagPicker + pemilih pemilik',
    crm.includes('TagPicker') && crm.includes('/api/assignable-members?for=crm'),
  );
  const notesRoute = readFileSync('app/api/conversations/[id]/notes/route.ts', 'utf8');
  check(
    'API catatan thread berizin INBOX_VIEW/INBOX_REPLY',
    notesRoute.includes("requirePermission('INBOX_VIEW')") &&
      notesRoute.includes("requirePermission('INBOX_REPLY')"),
  );

  console.log(`\nHasil: ${pass} lulus, ${fail} gagal`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('GAGAL menjalankan verifikasi:', e?.message ?? e);
  process.exit(1);
});
