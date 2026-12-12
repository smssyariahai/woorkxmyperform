/**
 * Verifikasi Fase 2 CRM (pengembangan CRM ala Twenty, 2026-12-11) —
 * service-level di DB tenant WOORK.ID staging dengan organizationId
 * uji terisolasi (data asli tidak disentuh; semua data uji dihapus
 * di finally) + asersi sumber wiring API/UI.
 *
 * Kasus:
 *  1. SavedView CRM CRUD + isolasi user/tenant + definisi invalid;
 *     SavedView Inbox tetap jalan.
 *  2. Filter owner/tag/skor/sumber/tanggal + nilai invalid 422
 *     (parser), sort, group-by tahap/owner lintas pagination.
 *  3. Kalender follow-up: sync crm_followup (buat/selesai/batal/
 *     jadwal ulang/hapus), metadata pelanggan/status/owner,
 *     sourceUrl detail, gerbang CRM_VIEW, tidak duplikat.
 *  4. Timeline gabungan urut + terbatas + catatan internal +
 *     isolasi tenant.
 *  5. Lampiran: magic bytes/ukuran/tipe/ekstensi ganda/traversal,
 *     DTO tanpa path, simpan+resolve+hapis file.
 *  6. Favorit unik/idempotent + isolasi user/tenant + filter.
 *
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase2-crm.ts
 */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
} from '../lib/inbox/saved-views';
import {
  buildCustomerListWhere,
  customerListOrderBy,
  parseCustomerListQuery,
  shapeCustomerGroups,
  validateCrmViewDefinition,
} from '../lib/crm/customer-list';
import {
  isCustomerFavorite,
  listFavoriteCustomerIds,
  setCustomerFavorite,
} from '../lib/crm/favorites';
import { getCustomerTimeline } from '../lib/crm/timeline';
import {
  deleteCustomerAttachmentFile,
  resolveCustomerAttachmentFile,
  saveCustomerAttachmentFile,
  toCustomerAttachmentDto,
  validateAttachmentUpload,
} from '../lib/crm/attachments';
import { syncSourceEvent } from '../lib/calendar/sync';
import { canSeeSourceModule } from '../lib/calendar/visibility';
import { sourceUrl } from '../lib/calendar/constants';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-crm2-${stamp}`;
const USER_A = `user-a-${stamp}`;
const USER_B = `user-b-${stamp}`;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const PDF = Buffer.from('%PDF-1.4\n%uji\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true },
  });
  const otherCode = tenants.map((t) => t.tenantCode).find((c) => c !== WOORK_CODE);

  // Data uji: 6 pelanggan (2 tahap x owner bervariasi, skor/sumber/tag).
  const tag = await db.tag.create({ data: { organizationId: ORG, name: `VIP ${stamp}` } });
  const mk = (data: any) => db.customer.create({ data: { organizationId: ORG, ...data } });
  const c1 = await mk({ name: `Andi ${stamp}`, stage: 'Baru', score: 'Tinggi', ownerId: USER_A, source: 'WhatsApp' });
  const c2 = await mk({ name: `Budi ${stamp}`, stage: 'Baru', score: 'Rendah', ownerId: USER_B, source: 'Website' });
  const c3 = await mk({ name: `Citra ${stamp}`, stage: 'Negosiasi', score: 'Tinggi', ownerId: USER_A, source: 'WhatsApp' });
  const c4 = await mk({ name: `Dewi ${stamp}`, stage: 'Negosiasi', score: 'Sedang', ownerId: null, source: 'Referral' });
  const c5 = await mk({ name: `Eko ${stamp}`, stage: 'Baru', score: 'Tinggi', ownerId: USER_A, source: 'Website' });
  const c6 = await mk({ name: `Fani ${stamp}`, stage: 'Pelanggan', score: 'Sedang', ownerId: USER_B, source: 'WhatsApp' });
  await db.customerTag.createMany({
    data: [
      { customerId: c1.id, tagId: tag.id },
      { customerId: c3.id, tagId: tag.id },
    ],
  });
  // c6 dibuat "lama" untuk filter tanggal.
  await db.$executeRawUnsafe(
    `UPDATE "Customer" SET "createdAt" = NOW() - INTERVAL '40 days', "updatedAt" = NOW() - INTERVAL '40 days' WHERE id = $1`,
    c6.id,
  );

  const listIds = async (qs: string, userId = USER_A) => {
    const parsed = parseCustomerListQuery(new URLSearchParams(qs));
    if (!parsed.ok) return { error: parsed.error, ids: [] as string[], total: -1, groups: null as any };
    const favIds = await listFavoriteCustomerIds(db, ORG, userId);
    const where = buildCustomerListWhere(ORG, parsed.filter, favIds);
    const [total, rows] = await Promise.all([
      db.customer.count({ where }),
      db.customer.findMany({
        where,
        orderBy: customerListOrderBy(parsed.filter),
        skip: (parsed.page - 1) * parsed.perPage,
        take: parsed.perPage,
        select: { id: true },
      }),
    ]);
    let groups = null;
    if (parsed.filter.groupBy) {
      const gRows = await db.customer.groupBy({
        by: [parsed.filter.groupBy === 'stage' ? 'stage' : 'ownerId'],
        where,
        _count: { _all: true },
      });
      groups = shapeCustomerGroups(parsed.filter.groupBy, gRows, new Map([[USER_A, { name: 'A' }], [USER_B, { name: 'B' }]]));
    }
    return { error: null, ids: rows.map((r: any) => r.id), total, groups };
  };

  try {
    console.log('== 1. SavedView CRM + Inbox ==');
    const crmView = await createSavedView(db, {
      organizationId: ORG, ownerId: USER_A, module: 'CRM',
      name: `Panas ${stamp}`,
      definition: { stage: 'Baru', score: 'Tinggi', sort: 'name', dir: 'asc', groupBy: 'owner', favorite: true },
    });
    check('SavedView CRM dibuat (filter+sort+group+favorit)', crmView.ok);
    const crmViewId = crmView.ok ? crmView.view.id : '';
    check(
      'SavedView CRM terlihat pemilik, tidak user lain/module lain',
      (await listSavedViews(db, ORG, USER_A, 'CRM')).some((v: any) => v.id === crmViewId) &&
        (await listSavedViews(db, ORG, USER_B, 'CRM')).length === 0 &&
        (await listSavedViews(db, ORG, USER_A, 'INBOX')).length === 0,
    );
    const renamed = await updateSavedView(db, {
      organizationId: ORG, ownerId: USER_A, id: crmViewId,
      name: `Panas 2 ${stamp}`, definition: { ownerId: 'none' },
    });
    check('SavedView CRM ubah nama+definisi', renamed.ok && (renamed.view.definition as any).ownerId === 'none');
    const hijack = await updateSavedView(db, { organizationId: ORG, ownerId: USER_B, id: crmViewId, name: 'Bajak' });
    const hijackDel = await deleteSavedView(db, { organizationId: ORG, ownerId: USER_B, id: crmViewId });
    check('SavedView CRM user lain ubah/hapus = NOT_FOUND',
      !hijack.ok && hijack.error === 'NOT_FOUND' && !hijackDel.ok);
    const invalidDefs = [
      { sembarang: 'x' }, { stage: 'Ngawur' }, { score: 'Panas' }, { sort: 'acak' },
      { groupBy: 'kota' }, { dateFrom: '2026-13-01' }, { dateFrom: '2026-12-10', dateTo: '2026-12-01' },
      { dateField: 'created' }, { favorite: 'ya' }, { ownerId: '../etc' },
    ];
    check('Definisi CRM invalid/kunci asing ditolak semua',
      invalidDefs.every((d) => validateCrmViewDefinition(d) === null));
    check('Definisi CRM kosong sah', validateCrmViewDefinition({}) !== null);
    const inboxView = await createSavedView(db, {
      organizationId: ORG, ownerId: USER_A, module: 'INBOX',
      name: `Inbox ${stamp}`, definition: { channel: 'WHATSAPP' },
    });
    check('SavedView Inbox tetap jalan', inboxView.ok);
    if (otherCode) {
      const otherDb: any = await getTenantClientForCode(otherCode);
      check('SavedView CRM tidak bocor antar-tenant',
        (await listSavedViews(otherDb, ORG, USER_A, 'CRM')).length === 0);
    }
    check('SavedView CRM dihapus pemilik',
      (await deleteSavedView(db, { organizationId: ORG, ownerId: USER_A, id: crmViewId })).ok);

    console.log('== 2. Filter + sort + group-by ==');
    check('Filter owner', (await listIds(`ownerId=${USER_A}`)).total === 3);
    check('Filter owner none', (await listIds('ownerId=none')).ids.join() === c4.id);
    check('Filter tag', (await listIds(`tagId=${tag.id}`)).total === 2);
    check('Filter skor', (await listIds('score=Tinggi')).total === 3);
    check('Filter sumber', (await listIds('source=whatsapp')).total === 3);
    const today = new Date().toISOString().slice(0, 10);
    const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    check('Filter tanggal dibuat (30 hari: c6 lama tersisih)',
      (await listIds(`dateField=created&dateFrom=${monthAgo}&dateTo=${today}`)).total === 5);
    check('Filter tanggal aktivitas lama saja',
      (await listIds(`dateField=activity&dateTo=${monthAgo}`)).ids.join() === c6.id);
    check('Kombinasi tahap+skor+owner', (await listIds(`stage=Baru&score=Tinggi&ownerId=${USER_A}`)).total === 2);
    const sorted = await listIds('sort=name&dir=asc&perPage=50');
    check('Sort nama naik', sorted.ids[0] === c1.id && sorted.ids[5] === c6.id);
    const grouped = await listIds('groupBy=stage&perPage=2&page=1');
    const grouped2 = await listIds('groupBy=stage&perPage=2&page=3');
    check('Group-by tahap: total grup lintas pagination',
      grouped.groups?.length === 3 &&
        grouped.groups.find((g: any) => g.key === 'Baru')?.total === 3 &&
        grouped.groups.find((g: any) => g.key === 'Negosiasi')?.total === 2 &&
        grouped.total === 6 && grouped2.ids.length === 2);
    const groupedOwner = await listIds('groupBy=owner&perPage=50');
    check('Group-by owner termasuk tanpa pemilik',
      groupedOwner.groups?.find((g: any) => g.key === 'none')?.label === 'Tanpa pemilik' &&
        groupedOwner.groups?.find((g: any) => g.key === USER_A)?.total === 3);
    const invalidQs = ['stage=Ngawur', 'score=Panas', 'sort=acak', 'dir=sideways', 'groupBy=kota',
      'dateFrom=kemarin', 'favorite=maybe', 'page=0', 'perPage=999', 'ownerId=../x'];
    check('Query invalid ditolak (422 di route)',
      invalidQs.every((qs) => !parseCustomerListQuery(new URLSearchParams(qs)).ok));

    console.log('== 6. Favorit ==');
    const fav1 = await setCustomerFavorite(db, { organizationId: ORG, userId: USER_A, customerId: c1.id, favorite: true });
    const fav2 = await setCustomerFavorite(db, { organizationId: ORG, userId: USER_A, customerId: c1.id, favorite: true });
    await setCustomerFavorite(db, { organizationId: ORG, userId: USER_A, customerId: c3.id, favorite: true });
    check('Favorit ditandai + idempotent satu baris',
      fav1.ok && fav2.ok &&
        (await db.recordFavorite.count({ where: { organizationId: ORG, userId: USER_A } })) === 2);
    check('Favorit user lain kosong + filter favorit per user',
      (await listFavoriteCustomerIds(db, ORG, USER_B)).length === 0 &&
        (await listIds('favorite=1', USER_A)).total === 2 &&
        (await listIds('favorite=1', USER_B)).total === 0);
    const favCross = await setCustomerFavorite(db, { organizationId: 'org-lain', userId: USER_A, customerId: c1.id, favorite: true });
    check('Favorit pelanggan kantor lain = NOT_FOUND', !favCross.ok && favCross.error === 'NOT_FOUND');
    const favType = await setCustomerFavorite(db, {
      organizationId: ORG, userId: USER_A, customerId: c1.id, favorite: true, recordType: 'DEAL',
    });
    check('Favorit tipe selain CUSTOMER ditolak jujur', !favType.ok && favType.error === 'INVALID_TYPE');
    await setCustomerFavorite(db, { organizationId: ORG, userId: USER_A, customerId: c1.id, favorite: false });
    check('Favorit dilepas', !(await isCustomerFavorite(db, ORG, USER_A, c1.id)));

    console.log('== 3. Kalender follow-up ==');
    const fu = await db.followUp.create({
      data: {
        organizationId: ORG, customerId: c1.id, assignedToId: USER_A,
        scheduledAt: new Date(Date.now() + 86400000), status: 'PENDING', notes: 'Tanyakan keputusan',
      },
    });
    const sync1 = await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    const ev1 = await db.calendarEvent.findFirst({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } });
    check('Follow-up tersinkron jadi event kalender',
      sync1.action === 'created' && !!ev1 && ev1.title.includes(c1.name) && ev1.status === 'SCHEDULED');
    check('Metadata event: pelanggan/status/owner + sourceUrl detail',
      (ev1?.metadata as any)?.customerId === c1.id &&
        (ev1?.metadata as any)?.followUpStatus === 'PENDING' &&
        (ev1?.metadata as any)?.ownerId === USER_A &&
        sourceUrl('crm_followup', fu.id, ev1?.metadata) === `/crm/customers/${c1.id}`);
    const syncAgain = await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    check('Sync ulang tidak duplikat',
      syncAgain.action === 'unchanged' &&
        (await db.calendarEvent.count({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } })) === 1);
    await db.followUp.update({ where: { id: fu.id }, data: { status: 'DONE', completedAt: new Date() } });
    await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    const evDone = await db.calendarEvent.findFirst({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } });
    check('Follow-up selesai -> event COMPLETED', evDone?.status === 'COMPLETED' &&
      (evDone?.metadata as any)?.followUpStatusLabel === 'Selesai');
    const newWhen = new Date(Date.now() + 3 * 86400000);
    await db.followUp.update({ where: { id: fu.id }, data: { status: 'PENDING', scheduledAt: newWhen, completedAt: null } });
    await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    const evResched = await db.calendarEvent.findFirst({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } });
    check('Jadwal ulang -> event ikut pindah SCHEDULED',
      evResched?.status === 'SCHEDULED' && evResched.startAt.getTime() === newWhen.getTime());
    await db.followUp.update({ where: { id: fu.id }, data: { status: 'CANCELLED' } });
    await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    const evCancel = await db.calendarEvent.findFirst({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } });
    check('Follow-up batal -> event CANCELLED (tetap tampil terfilter)', evCancel?.status === 'CANCELLED');
    check('Gerbang CRM_VIEW event follow-up',
      canSeeSourceModule('crm_followup', false) === false &&
        canSeeSourceModule('crm_followup', true) === true &&
        canSeeSourceModule('meeting', false) === true &&
        canSeeSourceModule(null, false) === true);
    await db.followUp.delete({ where: { id: fu.id } });
    const syncGone = await runWithTenant(WOORK_CODE, () => syncSourceEvent(ORG, 'crm_followup', fu.id));
    check('Follow-up dihapus -> event kalender dihapus',
      syncGone.action === 'deleted' &&
        (await db.calendarEvent.count({ where: { sourceModule: 'crm_followup', sourceRecordId: fu.id } })) === 0);

    console.log('== 4. Timeline ==');
    const conv = await db.conversation.create({
      data: { organizationId: ORG, customerId: c1.id, channelType: 'WHATSAPP', status: 'IN_PROGRESS' },
    });
    const t0 = Date.now() - 5 * 86400000;
    const at = (days: number) => new Date(t0 + days * 86400000);
    await db.conversationMessage.create({
      data: { conversationId: conv.id, senderType: 'CUSTOMER', body: 'Halo, tanya harga', createdAt: at(0) },
    });
    await db.note.create({
      data: { organizationId: ORG, customerId: c1.id, authorId: USER_A, body: 'Catatan pelanggan', createdAt: at(1) },
    });
    await db.note.create({
      data: {
        organizationId: ORG, customerId: c1.id, conversationId: conv.id,
        authorId: USER_A, body: 'Catatan internal tim', createdAt: at(2),
      },
    });
    await db.activity.create({
      data: {
        organizationId: ORG, customerId: c1.id, actorId: USER_A,
        type: 'LEAD_STAGE_CHANGED', title: 'Tahap lead berubah', createdAt: at(3),
      },
    });
    const leadStage = await db.leadStage.create({ data: { organizationId: ORG, name: `Baru ${stamp}`, order: 0 } });
    await db.lead.create({
      data: { organizationId: ORG, customerId: c1.id, stageId: leadStage.id, ownerId: USER_A, createdAt: at(0), updatedAt: at(4) },
    });
    const dealStage = await db.dealStage.create({ data: { organizationId: ORG, name: `Prospek ${stamp}` } });
    await db.deal.create({
      data: {
        organizationId: ORG, customerId: c1.id, stageId: dealStage.id,
        title: `Deal ${stamp}`, status: 'OPEN', ownerId: USER_A, createdAt: at(1), updatedAt: at(1),
      },
    });
    await db.followUp.create({
      data: {
        organizationId: ORG, customerId: c1.id, assignedToId: USER_A,
        scheduledAt: at(6), status: 'PENDING', notes: 'Follow up timeline',
      },
    });
    const tl = await getCustomerTimeline(db, { organizationId: ORG, customerId: c1.id, limit: 30 });
    const kinds = tl?.items.map((i) => i.kind) ?? [];
    check('Timeline gabungan semua jenis',
      !!tl && ['message', 'note', 'activity', 'followup', 'lead', 'deal'].every((k) => kinds.includes(k as any)),
      kinds.join(','));
    const times = tl?.items.map((i) => i.at.getTime()) ?? [];
    check('Timeline urut terbaru dulu', times.every((t, i) => i === 0 || times[i - 1] >= t));
    check('Catatan internal ditandai + tautan Inbox',
      !!tl?.items.find((i) => i.kind === 'note' && i.internal && i.href === `/inbox?c=${conv.id}`));
    const tlPage = await getCustomerTimeline(db, { organizationId: ORG, customerId: c1.id, limit: 3, offset: 0 });
    const tlPage2 = await getCustomerTimeline(db, { organizationId: ORG, customerId: c1.id, limit: 3, offset: 3 });
    check('Timeline terbatas + pagination jujur',
      tlPage?.items.length === 3 && tlPage.hasMore && (tlPage.total ?? 0) >= 8 &&
        tlPage2?.items.length === 3 &&
        !tlPage.items.some((i) => tlPage2.items.some((j) => j.id === i.id)));
    check('Timeline pelanggan kantor lain = null',
      (await getCustomerTimeline(db, { organizationId: 'org-lain', customerId: c1.id })) === null);
    check('Timeline tidak membuat pesan dari catatan internal',
      (await db.conversationMessage.count({ where: { conversationId: conv.id } })) === 1);

    console.log('== 5. Lampiran ==');
    check('Lampiran PDF/PNG sah lolos magic bytes',
      validateAttachmentUpload({ fileName: 'kontrak.pdf', declaredMime: 'application/pdf', buffer: PDF }).ok &&
        validateAttachmentUpload({ fileName: 'foto.png', declaredMime: 'image/png', buffer: PNG }).ok);
    check('Magic bytes palsu ditolak',
      !validateAttachmentUpload({ fileName: 'palsu.pdf', declaredMime: 'application/pdf', buffer: PNG }).ok);
    check('Tipe berbahaya + ekstensi ganda ditolak',
      !validateAttachmentUpload({ fileName: 'jahat.exe', buffer: PDF }).ok &&
        !validateAttachmentUpload({ fileName: 'jahat.pdf.exe', buffer: PDF }).ok &&
        !validateAttachmentUpload({ fileName: 'jahat.html', buffer: PDF }).ok);
    const big = Buffer.alloc(10 * 1024 * 1024 + 1);
    PDF.copy(big);
    check('Ukuran >10MB ditolak',
      !validateAttachmentUpload({ fileName: 'besar.pdf', declaredMime: 'application/pdf', buffer: big }).ok);
    check('MIME tidak cocok ekstensi ditolak',
      !validateAttachmentUpload({ fileName: 'x.pdf', declaredMime: 'image/png', buffer: PDF }).ok);
    const rel = await saveCustomerAttachmentFile(ORG, '.pdf', PDF);
    const row = await db.customerAttachment.create({
      data: {
        organizationId: ORG, customerId: c1.id, fileName: 'kontrak.pdf',
        mime: 'application/pdf', size: PDF.length, storagePath: rel, uploadedById: USER_A,
      },
    });
    const dto = toCustomerAttachmentDto(row, 'User A');
    check('DTO lampiran tanpa path mentah + downloadUrl terotorisasi',
      !('storagePath' in dto) && dto.downloadUrl === `/api/customers/${c1.id}/attachments/${row.id}/download`);
    check('Resolve file sah di folder kantor',
      !!resolveCustomerAttachmentFile(ORG, rel));
    check('Path traversal + kantor lain ditolak',
      resolveCustomerAttachmentFile(ORG, '../org-lain/x.pdf') === null &&
        resolveCustomerAttachmentFile(ORG, `${ORG}/../../etc/passwd`) === null &&
        resolveCustomerAttachmentFile('org-lain', rel) === null);
    await deleteCustomerAttachmentFile(ORG, rel);
    check('File lampiran terhapus dari disk', resolveCustomerAttachmentFile(ORG, rel) === null);

    console.log('== Wiring sumber ==');
    const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
    check('Route saved-views izin per module',
      read('app/api/saved-views/route.ts').includes("module === 'CRM' ? ('CRM_VIEW'") &&
        read('app/api/saved-views/[id]/route.ts').includes('hasPermission'));
    check('Route kalender gerbang CRM_VIEW (daftar/upcoming/search/detail)',
      ['app/api/calendar/events/route.ts', 'app/api/calendar/upcoming/route.ts',
       'app/api/calendar/search/route.ts', 'app/api/calendar/events/[id]/route.ts']
        .every((p) => read(p).includes('canSeeSourceModule')));
    check('Hook sync follow-up buat+ubah',
      read('app/api/followups/route.ts').includes("'crm_followup'") &&
        read('app/api/followups/[id]/route.ts').includes("'crm_followup'"));
    check('UI CRM SavedView/filter/group/favorit + detail timeline/lampiran',
      read('components/crm/CrmClient.tsx').includes('module=CRM') &&
        read('components/crm/CrmClient.tsx').includes('Grup: tahap') &&
        read('components/crm/CustomerDetailClient.tsx').includes('/timeline') &&
        read('components/crm/CustomerDetailClient.tsx').includes('/attachments'));
    check('UI kalender opsi sumber CRM + detail pelanggan',
      read('components/calendar/CalendarClient.tsx').includes('crm_followup') &&
        read('components/calendar/EventDetailModal.tsx').includes('customerName'));
  } finally {
    await db.calendarEvent.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.calendarSyncLog.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.savedView.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.recordFavorite.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.customer.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.tag.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.leadStage.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.dealStage.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    rmSync(join(process.cwd(), 'uploads', 'crm', ORG), { recursive: true, force: true });
    await masterPrisma.$disconnect().catch(() => {});
  }

  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('verify-fase2-crm GAGAL:', e);
  process.exit(1);
});
