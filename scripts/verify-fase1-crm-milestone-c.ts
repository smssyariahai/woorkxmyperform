/**
 * Verifikasi Fase 1 CRM milestone C (2026-12-11) — service-level di DB
 * tenant WOORK.ID staging (route handler butuh sesi login; logika yang
 * diuji SAMA dengan yang dipakai route: lib/crm/pipeline.ts, deals.ts,
 * followups.ts, duplicates.ts, hasPermission) + asersi sumber wiring
 * route/UI.
 *
 * Kasus:
 *  1. Pemetaan tahap dua arah (Pelanggan<->Menang, Kalah, tak dikenal).
 *  2. Dropdown->lead: applyCustomerStageToLead membuat lalu
 *     menggerakkan lead yang sama.
 *  3. Kanban->stage: syncCustomerStageFromLead mencerminkan ke
 *     Customer.stage (Menang->Pelanggan, Kalah->Kalah).
 *  4. Deal buat/edit (nilai/stage/closing/status) + penolakan input
 *     tidak sah + pelanggan kantor lain.
 *  5. Follow-up selesai/batal/jadwal-ulang + nextFollowUp bersih +
 *     pengingat jatuh tempo tidak dobel (klaim remindedAt) +
 *     jadwal-ulang ke masa lalu mengingatkan lagi sekali.
 *  6. Duplikat: telepon format beda (+62 vs 0) terdeteksi, email beda
 *     huruf terdeteksi, meta:<id> tidak memicu/mengacaukan.
 *  7. hasPermission: user tanpa membership = false untuk CRM_VIEW &
 *     INBOX_VIEW; anggota berizin = true (penyaringan /api/search).
 *  8. Asersi sumber: search tersaring izin, tidak ada hardcode STAGES
 *     ganda, detail tanpa Assign Tim, kanban Buat Lead/Deal, cron
 *     pengingat follow-up menumpang calendar-reminders.
 *
 * Semua data uji dihapus di finally.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase1-crm-milestone-c.ts
 */
import { readFileSync } from 'node:fs';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import {
  applyCustomerStageToLead,
  customerStageForLeadStageName,
  leadStageNameForCustomerStage,
  syncCustomerStageFromLead,
} from '../lib/crm/pipeline';
import { createDeal, updateDeal } from '../lib/crm/deals';
import {
  applyFollowUpAction,
  processDueFollowUpReminders,
  refreshCustomerNextFollowUp,
} from '../lib/crm/followups';
import { findDuplicateCustomers, normalizePhone } from '../lib/crm/duplicates';
import { listAssignableMembers } from '../lib/crm/assignment';
import { hasPermission, type AuthContext } from '../lib/auth-helpers';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);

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
  const members = await listAssignableMembers(db, organizationId);
  const actor = members[0];
  if (!actor) throw new Error('Tidak ada anggota assignable');

  // 1. Pemetaan murni.
  check('map Pelanggan->Menang', leadStageNameForCustomerStage('Pelanggan') === 'Menang');
  check('map Menang->Pelanggan', customerStageForLeadStageName('Menang') === 'Pelanggan');
  check('map Kalah->Kalah', customerStageForLeadStageName('Kalah') === 'Kalah');
  check(
    'map 5 tahap sama nama',
    ['Baru', 'Dihubungi', 'Terkualifikasi', 'Proposal', 'Negosiasi'].every(
      (s) => leadStageNameForCustomerStage(s) === s && customerStageForLeadStageName(s) === s,
    ),
  );
  check(
    'map tak dikenal = null',
    leadStageNameForCustomerStage('Aneh') === null &&
      customerStageForLeadStageName('Aneh') === null,
  );
  check(
    'normalizePhone +62/62/0/spasi sama',
    normalizePhone('+62 812-3456-7890') === '081234567890' &&
      normalizePhone('6281234567890') === '081234567890' &&
      normalizePhone('0812 3456 7890') === '081234567890' &&
      normalizePhone('81234567890') === '081234567890',
  );
  check(
    'normalizePhone meta:/pendek = null',
    normalizePhone('meta:123456789') === null && normalizePhone('0812') === null,
  );

  const customer = await db.customer.create({
    data: {
      organizationId,
      name: `Uji CRM C ${stamp}`,
      phone: '0812-9999-0001',
      email: `uji-c-${stamp}@contoh.id`,
      stage: 'Baru',
      ownerId: actor.id,
    },
  });
  const metaCustomer = await db.customer.create({
    data: {
      organizationId,
      name: `Uji Meta C ${stamp}`,
      phone: `meta:${stamp}123456`,
      stage: 'Baru',
    },
  });
  try {
    // 2. Dropdown -> lead (buat lalu gerakkan lead yang sama).
    const created = await applyCustomerStageToLead(db, {
      organizationId,
      customerId: customer.id,
      customerStage: 'Proposal',
      customerOwnerId: actor.id,
      actorId: actor.id,
    });
    check('dropdown Proposal membuat lead', !!created?.created, JSON.stringify(created));
    let lead = await db.lead.findUnique({
      where: { customerId: customer.id },
      include: { stage: true },
    });
    check('lead di LeadStage Proposal', lead?.stage.name === 'Proposal', lead?.stage.name);
    const moved = await applyCustomerStageToLead(db, {
      organizationId,
      customerId: customer.id,
      customerStage: 'Pelanggan',
      customerOwnerId: actor.id,
    });
    lead = await db.lead.findUnique({
      where: { customerId: customer.id },
      include: { stage: true },
    });
    check(
      'dropdown Pelanggan menggerakkan lead sama ke Menang',
      !!moved?.moved && !moved.created && lead?.stage.name === 'Menang' && lead.id === created?.leadId,
      `${lead?.stage.name}`,
    );

    // 3. Kanban -> Customer.stage.
    await db.customer.update({ where: { id: customer.id }, data: { stage: 'Negosiasi' } });
    const synced = await syncCustomerStageFromLead(db, customer.id, 'Menang');
    let cust = await db.customer.findUnique({ where: { id: customer.id } });
    check('kanban Menang -> stage Pelanggan', synced === 'Pelanggan' && cust?.stage === 'Pelanggan');
    await syncCustomerStageFromLead(db, customer.id, 'Kalah');
    cust = await db.customer.findUnique({ where: { id: customer.id } });
    check('kanban Kalah -> stage Kalah (tidak hilang)', cust?.stage === 'Kalah');
    const unknown = await syncCustomerStageFromLead(db, customer.id, 'StageAneh');
    cust = await db.customer.findUnique({ where: { id: customer.id } });
    check('stage tak dikenal tidak mengubah Customer.stage', unknown === null && cust?.stage === 'Kalah');
    // Kembali lewat dropdown dari Kalah.
    const back = await applyCustomerStageToLead(db, {
      organizationId,
      customerId: customer.id,
      customerStage: 'Baru',
      customerOwnerId: actor.id,
    });
    lead = await db.lead.findUnique({
      where: { customerId: customer.id },
      include: { stage: true },
    });
    check('dropdown Baru dari Kalah menggerakkan lead ke Baru', !!back?.moved && lead?.stage.name === 'Baru');

    // 4. Deal buat/edit + penolakan.
    const dealStages = await db.dealStage.findMany({
      where: { organizationId },
      orderBy: { order: 'asc' },
    });
    check('DealStage ter-seed 5', dealStages.length === 5, `n=${dealStages.length}`);
    const { deal } = await createDeal(
      db,
      organizationId,
      {
        customerId: customer.id,
        title: `Deal Uji C ${stamp}`,
        value: 7500000,
        stageId: dealStages[1]?.id,
        expectedCloseAt: '2026-12-31',
        ownerId: actor.id,
      },
      actor.id,
    );
    check(
      'deal dibuat nilai/stage/closing/status',
      deal.value === 7500000 &&
        deal.stageId === dealStages[1]?.id &&
        deal.status === 'OPEN' &&
        deal.expectedCloseAt?.toISOString().slice(0, 10) === '2026-12-31',
    );
    const edited = await updateDeal(db, organizationId, deal.id, {
      value: 9000000,
      stageId: dealStages[4]?.id,
      status: 'WON',
    });
    check(
      'deal diedit parsial (judul tetap)',
      edited?.value === 9000000 &&
        edited.stageId === dealStages[4]?.id &&
        edited.status === 'WON' &&
        edited.title === `Deal Uji C ${stamp}`,
    );
    let threw = 0;
    for (const bad of [
      () => createDeal(db, organizationId, { customerId: customer.id, title: 'X', value: -1 }, actor.id),
      () => createDeal(db, organizationId, { customerId: customer.id, title: 'X', status: 'ANEH' }, actor.id),
      () => createDeal(db, organizationId, { customerId: `tidak-ada-${stamp}`, title: 'X' }, actor.id),
      () => updateDeal(db, organizationId, deal.id, { stageId: `tidak-ada-${stamp}` }),
    ]) {
      try {
        await bad();
      } catch {
        threw += 1;
      }
    }
    check('deal input tidak sah ditolak 4/4', threw === 4, `threw=${threw}`);
    check(
      'deal kantor lain tidak ditemukan',
      (await updateDeal(db, `org-lain-${stamp}`, deal.id, { value: 1 })) === null,
    );

    // 5. Follow-up lengkap.
    const now = new Date();
    const fu1 = await db.followUp.create({
      data: {
        organizationId,
        customerId: customer.id,
        assignedToId: actor.id,
        scheduledAt: new Date(now.getTime() + 3600_000),
        notes: 'fu1',
      },
    });
    const fu2 = await db.followUp.create({
      data: {
        organizationId,
        customerId: customer.id,
        assignedToId: actor.id,
        scheduledAt: new Date(now.getTime() + 7200_000),
        notes: 'fu2',
      },
    });
    let next = await refreshCustomerNextFollowUp(db, customer.id);
    check('nextFollowUp = PENDING terdekat', next?.getTime() === fu1.scheduledAt.getTime());
    const done = await applyFollowUpAction(db, {
      organizationId,
      followUpId: fu1.id,
      action: 'complete',
    });
    check(
      'follow-up selesai + completedAt + next pindah ke fu2',
      done?.followUp.status === 'DONE' &&
        !!done.followUp.completedAt &&
        done.nextFollowUp?.getTime() === fu2.scheduledAt.getTime(),
    );
    const cancelled = await applyFollowUpAction(db, {
      organizationId,
      followUpId: fu2.id,
      action: 'cancel',
    });
    cust = await db.customer.findUnique({ where: { id: customer.id } });
    check(
      'follow-up batal + nextFollowUp bersih (null)',
      cancelled?.followUp.status === 'CANCELLED' &&
        cancelled.nextFollowUp === null &&
        cust?.nextFollowUp === null,
    );
    let fuThrew = false;
    try {
      await applyFollowUpAction(db, { organizationId, followUpId: fu1.id, action: 'complete' });
    } catch {
      fuThrew = true;
    }
    check('selesai dua kali ditolak', fuThrew);

    // Jadwal ulang ke masa lalu -> jatuh tempo -> pengingat sekali.
    const past = new Date(now.getTime() - 60_000);
    const resched = await applyFollowUpAction(db, {
      organizationId,
      followUpId: fu2.id,
      action: 'reschedule',
      scheduledAt: past,
    });
    check(
      'jadwal ulang menghidupkan PENDING + remindedAt kosong + next terisi',
      resched?.followUp.status === 'PENDING' &&
        resched.followUp.remindedAt === null &&
        resched.nextFollowUp?.getTime() === past.getTime(),
    );
    const notifBefore = await db.notification.count({
      where: { organizationId, userId: actor.id, type: 'FOLLOWUP_DUE' },
    });
    const first = await processDueFollowUpReminders(db, new Date());
    const second = await processDueFollowUpReminders(db, new Date());
    const notifAfter = await db.notification.count({
      where: { organizationId, userId: actor.id, type: 'FOLLOWUP_DUE' },
    });
    check(
      'pengingat jatuh tempo terkirim tepat sekali (tidak dobel)',
      first.sent >= 1 && second.sent === 0 && notifAfter - notifBefore === 1,
      `first=${JSON.stringify(first)} second=${JSON.stringify(second)} delta=${notifAfter - notifBefore}`,
    );
    // Jadwal ulang lagi ke masa lalu -> boleh mengingatkan sekali lagi.
    await applyFollowUpAction(db, {
      organizationId,
      followUpId: fu2.id,
      action: 'reschedule',
      scheduledAt: new Date(Date.now() - 30_000),
    });
    const third = await processDueFollowUpReminders(db, new Date());
    const fourth = await processDueFollowUpReminders(db, new Date());
    check(
      'jadwal ulang baru mengingatkan sekali lagi, lalu tidak dobel',
      third.sent === 1 && fourth.sent === 0,
      `third=${JSON.stringify(third)} fourth=${JSON.stringify(fourth)}`,
    );
    await applyFollowUpAction(db, { organizationId, followUpId: fu2.id, action: 'complete' });
    cust = await db.customer.findUnique({ where: { id: customer.id } });
    check('nextFollowUp bersih setelah semua selesai', cust?.nextFollowUp === null);

    // 6. Duplikat.
    const byPhone = await findDuplicateCustomers(db, organizationId, {
      phone: '+62 812-9999-0001',
    });
    check(
      'duplikat telepon format +62 terdeteksi',
      byPhone.some((d) => d.id === customer.id && d.match === 'phone'),
      JSON.stringify(byPhone),
    );
    const byEmail = await findDuplicateCustomers(db, organizationId, {
      email: `UJI-C-${stamp}@CONTOH.ID`,
    });
    check(
      'duplikat email beda huruf terdeteksi',
      byEmail.some((d) => d.id === customer.id && d.match === 'email'),
    );
    const metaProbe = await findDuplicateCustomers(db, organizationId, {
      phone: `meta:${stamp}123456`,
    });
    check('kandidat meta:<id> tidak memicu peringatan', metaProbe.length === 0);
    const digitsProbe = await findDuplicateCustomers(db, organizationId, {
      phone: '0812-0000-0000',
    });
    check(
      'pelanggan meta:<id> tidak mengacaukan pencarian nomor lain',
      !digitsProbe.some((d) => d.id === metaCustomer.id),
    );
    const excluded = await findDuplicateCustomers(db, organizationId, {
      phone: '081299990001',
      excludeId: customer.id,
    });
    check('excludeId mengecualikan diri sendiri', !excluded.some((d) => d.id === customer.id));

    // 7. hasPermission (penyaringan /api/search).
    const baseCtx: AuthContext = {
      userId: `tidak-ada-${stamp}`,
      email: 'uji@contoh.id',
      name: 'Uji',
      organizationId,
      organizationName: 'Uji',
      role: 'VIEWER',
      isSuperAdmin: false,
      loginDoor: 'office',
      tenantCode: WOORK_CODE,
    };
    check(
      'tanpa membership: CRM_VIEW=false',
      (await hasPermission(baseCtx, 'CRM_VIEW')) === false,
    );
    check(
      'tanpa membership: INBOX_VIEW=false',
      (await hasPermission(baseCtx, 'INBOX_VIEW')) === false,
    );
    // Anggota asli yang role-nya punya CRM_VIEW.
    const memberships = await db.membership.findMany({
      where: { organizationId, status: 'ACTIVE' },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    const crmMember = memberships.find((m) =>
      m.role?.permissions.some((rp) => rp.permission.key === 'CRM_VIEW'),
    );
    check('ada anggota berizin CRM_VIEW untuk uji positif', !!crmMember);
    if (crmMember) {
      const ctx = { ...baseCtx, userId: crmMember.userId };
      check('anggota berizin: CRM_VIEW=true', (await hasPermission(ctx, 'CRM_VIEW')) === true);
    }
  } finally {
    await db.notification.deleteMany({
      where: { organizationId, userId: actor.id, type: 'FOLLOWUP_DUE', body: { contains: `Uji CRM C ${stamp}` } },
    });
    await db.customer.deleteMany({ where: { id: { in: [customer.id, metaCustomer.id] } } });
  }

  // 8. Asersi sumber.
  const read = (p: string) => readFileSync(p, 'utf8');
  const search = read('app/api/search/route.ts');
  check(
    'search tersaring CRM_VIEW/INBOX_VIEW',
    search.includes("hasPermission(ctx, 'CRM_VIEW')") &&
      search.includes("hasPermission(ctx, 'INBOX_VIEW')"),
  );
  const crmClient = read('components/crm/CrmClient.tsx');
  const detail = read('components/crm/CustomerDetailClient.tsx');
  const kanban = read('components/crm/KanbanClient.tsx');
  check(
    'tidak ada hardcode STAGES ganda di komponen',
    !crmClient.includes("['Baru', 'Dihubungi'") &&
      !detail.includes("['Baru', 'Dihubungi'") &&
      crmClient.includes('CUSTOMER_STAGES') &&
      detail.includes('CUSTOMER_STAGES'),
  );
  check(
    'detail: Assign Tim hilang, pemilih pemilik+label+lead+deal ada',
    !detail.includes('Assign Tim') &&
      !detail.includes('/settings/team') &&
      detail.includes('Pemilik Pelanggan') &&
      detail.includes('TagPicker') &&
      detail.includes('LeadModal') &&
      detail.includes('DealModal'),
  );
  check(
    'kanban: Buat Lead + Buat Deal + tabel deal',
    kanban.includes('Buat Lead') && kanban.includes('Buat Deal') && kanban.includes('LeadModal'),
  );
  check(
    'crm: peringatan duplikat + Tetap Simpan',
    crmClient.includes('DUPLICATE_CUSTOMER') && crmClient.includes('Tetap Simpan'),
  );
  const cron = read('scripts/calendar-reminders.ts');
  check(
    'cron pengingat follow-up menumpang calendar-reminders',
    cron.includes('processDueFollowUpReminders'),
  );
  const customersPost = read('app/api/customers/route.ts');
  const customersPut = read('app/api/customers/[id]/route.ts');
  const leadsPut = read('app/api/leads/[id]/route.ts');
  check(
    'route wiring sinkronisasi dua arah + duplikat 409',
    customersPut.includes('applyCustomerStageToLead') &&
      leadsPut.includes('syncCustomerStageFromLead') &&
      customersPost.includes('findDuplicateCustomers') &&
      customersPost.includes('409'),
  );

  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
