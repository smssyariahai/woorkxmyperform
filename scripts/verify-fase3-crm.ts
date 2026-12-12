/**
 * Verifikasi Fase 3 CRM (pengembangan CRM ala Twenty, 2026-12-11) —
 * service-level di DB tenant WOORK.ID staging dengan organizationId
 * uji terisolasi (data asli tidak disentuh; dihapus di finally) +
 * asersi sumber wiring API/UI.
 *
 * Kasus: Company CRUD/relasi/normalisasi/isolasi; custom field
 * definisi/nilai tipe valid-invalid/wajib/nonaktif; impor CSV
 * pratinjau/pemetaan/error/dedup file+lama/skip-update-create/retry
 * idempoten; merge kandidat/semua relasi/konflik/audit/isolasi;
 * identitas Meta + lookup WA terindeks; indeks unik parsial.
 *
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase3-crm.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import {
  createCompany, deleteCompany, getCompanyDetail, listCompanies,
  resolveCompanyByName, updateCompany,
} from '../lib/crm/companies';
import {
  createFieldDef, getCustomerCustomValues, setCustomerCustomValues,
  updateFieldDef, validateCustomValue, validateFieldDefInput,
} from '../lib/crm/custom-fields';
import { commitImport, parseCsv, previewImport } from '../lib/crm/import-csv';
import { findDuplicatePairs, mergeCustomers } from '../lib/crm/merge';
import {
  customerIdentityData, displayPhone, findCustomerByChannelIdentity,
  findCustomerByWaIdentity, metaRecipientId, normalizeCompanyName,
} from '../lib/crm/identity';
import { toCsv } from '../lib/csv';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-crm3-${stamp}`;
const ORG2 = `uji-crm3b-${stamp}`;
const USER = `user-${stamp}`;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  try {
    // ---------- 1. Company ----------
    check('normalisasi perusahaan trim/spasi/case', normalizeCompanyName('  Toko   Sari ') === 'toko sari');
    check('nama mirip ambigu tidak digabung', normalizeCompanyName('PT Sari') !== normalizeCompanyName('Sari'));
    const c1 = await createCompany(db, ORG, { name: 'Toko Sari', industry: 'Retail' });
    check('company dibuat', c1.ok);
    const dupCompany = await createCompany(db, ORG, { name: 'toko  sari' });
    check('company nama sama ternormalisasi ditolak 409', !dupCompany.ok && !!dupCompany.existingId);
    const resolved = await resolveCompanyByName(db, ORG, ' TOKO   SARI');
    check('resolve nama varian -> company sama', resolved?.id === (c1 as any).company.id);
    const otherOrgCompany = await createCompany(db, ORG2, { name: 'Toko Sari' });
    check('company nama sama di kantor lain boleh (isolasi)', otherOrgCompany.ok);

    const custA = await db.customer.create({
      data: {
        organizationId: ORG, name: `Andi ${stamp}`, phone: '081200000001',
        ...customerIdentityData({ phone: '081200000001', email: `andi-${stamp}@uji.id` }),
        email: `andi-${stamp}@uji.id`, company: 'Toko Sari', companyId: (c1 as any).company.id,
        stage: 'Baru', ownerId: USER,
      },
    });
    const detail = await getCompanyDetail(db, ORG, (c1 as any).company.id);
    check('detail company: pelanggan terkait + agregat', detail?.customerCount === 1 && detail.customers[0].id === custA.id && detail.stageCounts[0].total === 1);
    check('detail company kantor lain = null (isolasi)', (await getCompanyDetail(db, ORG2, (c1 as any).company.id)) === null);
    const list = await listCompanies(db, ORG);
    check('list company + customerCount', list.length === 1 && list[0].customerCount === 1);
    const upd = await updateCompany(db, ORG, (c1 as any).company.id, { name: 'Toko Sari Jaya' });
    check('update company nama', upd.ok && (upd as any).company.normalizedName === 'toko sari jaya');
    const updIsolation = await updateCompany(db, ORG2, (c1 as any).company.id, { name: 'Bajak' });
    check('update company lintas kantor ditolak', !updIsolation.ok);

    // ---------- 2. Custom field ----------
    const defInput = validateFieldDefInput({ label: 'Segmen Pasar', type: 'SELECT', options: ['Retail', 'Grosir'], required: true });
    check('validasi definisi SELECT', defInput.ok && (defInput as any).data.key === 'segmen_pasar');
    check('definisi tipe asing ditolak', !validateFieldDefInput({ label: 'Xy', type: 'FILE' }).ok);
    check('SELECT <2 pilihan ditolak', !validateFieldDefInput({ label: 'Xy', type: 'SELECT', options: ['A'] }).ok);
    const defSegmen = await createFieldDef(db, ORG, (defInput as any).data);
    check('definisi dibuat', defSegmen.ok);
    const defDup = await createFieldDef(db, ORG, (defInput as any).data);
    check('kunci definisi duplikat ditolak', !defDup.ok);
    const defAngka = await createFieldDef(db, ORG, { label: 'Omzet', key: 'omzet', type: 'NUMBER', options: null, required: false });
    const defTanggal = await createFieldDef(db, ORG, { label: 'Mulai Kontrak', key: 'mulai_kontrak', type: 'DATE', options: null, required: false });
    const defBool = await createFieldDef(db, ORG, { label: 'Prioritas', key: 'prioritas', type: 'BOOLEAN', options: null, required: false });
    check('definisi angka/tanggal/boolean dibuat', defAngka.ok && defTanggal.ok && defBool.ok);
    check('nilai SELECT invalid ditolak', !validateCustomValue({ label: 'Segmen', type: 'SELECT', options: ['Retail'], required: true }, 'Korporat').ok);
    check('nilai NUMBER dari string koma', (validateCustomValue({ label: 'Omzet', type: 'NUMBER', required: false }, '12,5') as any).value === 12.5);
    check('nilai DATE invalid ditolak', !validateCustomValue({ label: 'Tgl', type: 'DATE', required: false }, '2026-02-30').ok);
    check('nilai BOOLEAN ya/tidak', (validateCustomValue({ label: 'P', type: 'BOOLEAN', required: false }, 'ya') as any).value === true);
    const setOk = await setCustomerCustomValues(db, ORG, custA.id, { segmen_pasar: 'Retail', omzet: '1500', mulai_kontrak: '2026-01-15', prioritas: true }, { requireAll: true });
    check('nilai custom tersimpan bertipe', setOk.ok);
    const setBad = await setCustomerCustomValues(db, ORG, custA.id, { omzet: 'bukan-angka' });
    check('nilai custom invalid ditolak server', !setBad.ok);
    const setUnknown = await setCustomerCustomValues(db, ORG, custA.id, { kunci_asing: 'x' });
    check('kunci custom asing ditolak', !setUnknown.ok);
    const setMissingRequired = await setCustomerCustomValues(db, ORG, custA.id, {}, { requireAll: true });
    check('field wajib hilang ditolak (requireAll)', !setMissingRequired.ok);
    let values = await getCustomerCustomValues(db, ORG, custA.id);
    check('nilai terbaca dengan tipe', values.find((v) => v.key === 'omzet')?.value === 1500);
    const deactivated = await updateFieldDef(db, ORG, (defAngka as any).def.id, { isActive: false });
    check('definisi dinonaktifkan', deactivated.ok);
    values = await getCustomerCustomValues(db, ORG, custA.id);
    check('nilai field nonaktif tetap terbaca', values.find((v) => v.key === 'omzet')?.value === 1500);
    const setInactive = await setCustomerCustomValues(db, ORG, custA.id, { omzet: 2000 });
    check('tulis ke field nonaktif ditolak', !setInactive.ok);
    await updateFieldDef(db, ORG, (defAngka as any).def.id, { isActive: true });

    // ---------- 3. Impor CSV ----------
    check('parseCsv kutip + koma dalam sel', parseCsv('Nama,Perusahaan\n"Budi, Jr","PT ""A"""\n')[1][0] === 'Budi, Jr');
    check('parseCsv titik-koma', parseCsv('Nama;Telepon\nBudi;0812\n')[1][1] === '0812');
    check('csv injection dinetralkan', toCsv([['=2+5'], ['+cmd'], ['@x'], ['normal']]).includes("'=2+5") && toCsv([['=2+5']]).startsWith("'="));
    const csv = [
      'Nama,Telepon,Email,Perusahaan,Label,Pemilik,Tahap,Segmen Pasar',
      `Budi ${stamp},+62 812-0000-0002,budi-${stamp}@uji.id,Toko Sari Jaya,VIP|Baru,${USER},Baru,Grosir`,
      `Budi Lagi ${stamp},081200000002,budi2-${stamp}@uji.id,,,,,Retail`,
      `Andi Duplikat ${stamp},6281200000001,andi-${stamp}@uji.id,,,,,Retail`,
      `X,0812,bukan-email,,,,,Retail`,
      `Citra ${stamp},081200000003,citra-${stamp}@uji.id,PT Citra Baru,,pemilik-asing,Baru,Retail`,
    ].join('\n');
    const preview = await previewImport(db, ORG, csv);
    check('pratinjau impor ok', preview.ok);
    if (preview.ok) {
      check('pratinjau pemetaan kolom', preview.mapping.name === 0 && preview.mapping['custom:segmen_pasar'] === 7);
      check('pratinjau ringkasan valid/dupFile/dupLama/error',
        preview.summary.valid === 2 && preview.summary.duplicateFile === 1 &&
        preview.summary.duplicateExisting === 1 && preview.summary.error === 1,
        JSON.stringify(preview.summary));
    }
    const ownerResolver = async (raw: string) => (raw === USER ? USER : null);
    const idem = `uji-${stamp}`;
    const committed = await commitImport(db, ORG, USER, csv, 'skip', idem, ownerResolver);
    check('commit impor skip', committed.ok && committed.result.created === 1 && committed.result.skipped === 2 && committed.result.errors === 2,
      committed.ok ? JSON.stringify(committed.result) : committed.error);
    const budi = await db.customer.findFirst({ where: { organizationId: ORG, phoneNormalized: '081200000002' } });
    check('impor: telepon ternormalisasi + company tertaut', !!budi && budi.companyId === (c1 as any).company.id);
    const budiValues = budi ? await getCustomerCustomValues(db, ORG, budi.id) : [];
    check('impor: nilai custom field terisi', budiValues.find((v) => v.key === 'segmen_pasar')?.value === 'Grosir');
    const retry = await commitImport(db, ORG, USER, csv, 'skip', idem, ownerResolver);
    check('retry impor idempoten (tidak menggandakan)', retry.ok && retry.result.idempotentReplay === true &&
      (await db.customer.count({ where: { organizationId: ORG, phoneNormalized: '081200000002' } })) === 1);
    const csvUpdate = [
      'Nama,Telepon,Email,Tahap',
      `Budi Diperbarui ${stamp},081200000002,,Negosiasi`,
    ].join('\n');
    const updated = await commitImport(db, ORG, USER, csvUpdate, 'update', `uji-upd-${stamp}`, ownerResolver);
    const budiAfter = await db.customer.findFirst({ where: { id: budi.id } });
    check('impor mode update memperbarui pelanggan lama', updated.ok && updated.result.updated === 1 && budiAfter.stage === 'Negosiasi');
    const csvCreate = [
      'Nama,Telepon,Email',
      `Budi Kembar ${stamp},081200000002,`,
    ].join('\n');
    const createdDup = await commitImport(db, ORG, USER, csvCreate, 'create', `uji-create-${stamp}`, ownerResolver);
    check('impor mode create bentrok indeks unik = error jujur per baris',
      createdDup.ok && createdDup.result.created === 0 && createdDup.result.errors === 1);

    // ---------- 4. Identitas Meta + WA terindeks ----------
    const metaCust = await db.customer.create({
      data: {
        organizationId: ORG, name: `Meta ${stamp}`, phone: null,
        channelIdentity: `psid-${stamp}`, channelIdentityType: 'FACEBOOK', source: 'FACEBOOK',
      },
    });
    check('pelanggan Meta phone NULL jujur', metaCust.phone === null && displayPhone(metaCust) === null);
    check('metaRecipientId dari channelIdentity', metaRecipientId(metaCust) === `psid-${stamp}`);
    check('metaRecipientId fallback legacy meta:', metaRecipientId({ phone: 'meta:12345' }) === '12345');
    const foundMeta = await findCustomerByChannelIdentity(db, ORG, 'FACEBOOK', `psid-${stamp}`);
    check('lookup Meta terindeks ketemu', foundMeta?.id === metaCust.id);
    check('lookup Meta kantor lain tidak ketemu', (await findCustomerByChannelIdentity(db, ORG2, 'FACEBOOK', `psid-${stamp}`)) === null);
    const waCust = await db.customer.create({
      data: {
        organizationId: ORG, name: `WA ${stamp}`, phone: '6281200000009',
        phoneNormalized: '081200000009', waLid: `lid-${stamp}`, source: 'WHATSAPP',
      },
    });
    check('lookup WA phoneNormalized', (await findCustomerByWaIdentity(db, ORG, { phone: '6281200000009' }))?.id === waCust.id);
    check('lookup WA waLid', (await findCustomerByWaIdentity(db, ORG, { phone: '6281999999999', lid: `lid-${stamp}` }))?.id === waCust.id);
    const waSrc = src('lib/wa/manager.ts');
    check('WA manager tidak load-all pelanggan org', !waSrc.includes("where: { organizationId: orgId },\n          select: { id: true, name: true, phone: true, waLid: true }") && waSrc.includes('findCustomerByWaIdentity'));
    check('webhook Meta menulis channelIdentity', src('app/api/webhooks/meta/route.ts').includes('channelIdentity: senderId'));
    check('outbound memakai metaRecipientId', src('lib/inbox/outbound.ts').includes('metaRecipientId(conv.customer)'));

    // ---------- 5. Indeks unik parsial ----------
    const idx = await db.$queryRawUnsafe(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND indexname IN ('Customer_org_phoneNormalized_unique','Customer_org_emailNormalized_unique')`,
    );
    check('indeks unik parsial telepon+email terpasang', idx.length === 2 && idx.every((i: any) => i.indexdef.includes('UNIQUE') && i.indexdef.includes('WHERE')));
    let p2002 = false;
    try {
      await db.customer.create({
        data: { organizationId: ORG, name: `Bentrok ${stamp}`, phone: '+6281200000001', phoneNormalized: '081200000001' },
      });
    } catch (e: any) { p2002 = e?.code === 'P2002'; }
    check('create duplikat telepon ternormalisasi = P2002', p2002);

    // ---------- 6. Merge ----------
    // Kandidat nama+perusahaan (telepon beda agar indeks unik lolos).
    const dupA = await db.customer.create({
      data: {
        organizationId: ORG, name: `Dedi ${stamp}`, phone: '081200000010',
        ...customerIdentityData({ phone: '081200000010', email: `dedi-${stamp}@uji.id` }),
        email: `dedi-${stamp}@uji.id`, company: 'PT Dedi', stage: 'Baru', ownerId: USER,
      },
    });
    const dupB = await db.customer.create({
      data: {
        organizationId: ORG, name: `Dedi ${stamp}`, phone: '081200000011',
        ...customerIdentityData({ phone: '081200000011', email: `dedi2-${stamp}@uji.id` }),
        email: `dedi2-${stamp}@uji.id`, company: 'pt  dedi', stage: 'Negosiasi',
        channelIdentity: `psid-dedi-${stamp}`, channelIdentityType: 'INSTAGRAM',
      },
    });
    const pairs = await findDuplicatePairs(db, ORG);
    check('kandidat duplikat nama+perusahaan ditemukan',
      pairs.some((p) => p.reason === 'name_company' && p.customers.some((c) => c.id === dupA.id) && p.customers.some((c) => c.id === dupB.id)));

    // Relasi lengkap di duplikat (dupB) + sebagian di survivor.
    const tag = await db.tag.create({ data: { organizationId: ORG, name: `Tag ${stamp}` } });
    await db.customerTag.createMany({ data: [{ customerId: dupA.id, tagId: tag.id }, { customerId: dupB.id, tagId: tag.id }] });
    const conv = await db.conversation.create({ data: { organizationId: ORG, customerId: dupB.id, channelType: 'INSTAGRAM', status: 'NEW' } });
    const note = await db.note.create({ data: { organizationId: ORG, customerId: dupB.id, authorId: USER, body: 'catatan duplikat' } });
    const leadStage = await db.leadStage.create({ data: { organizationId: ORG, name: `Tahap ${stamp}`, order: 1 } });
    await db.lead.create({ data: { organizationId: ORG, customerId: dupA.id, stageId: leadStage.id } });
    await db.lead.create({ data: { organizationId: ORG, customerId: dupB.id, stageId: leadStage.id } });
    const dealStage = await db.dealStage.create({ data: { organizationId: ORG, name: `Deal ${stamp}`, order: 1 } });
    const deal = await db.deal.create({ data: { organizationId: ORG, customerId: dupB.id, stageId: dealStage.id, title: 'Deal duplikat' } });
    const followUp = await db.followUp.create({ data: { organizationId: ORG, customerId: dupB.id, scheduledAt: new Date(Date.now() + 86400000) } });
    const activity = await db.activity.create({ data: { organizationId: ORG, customerId: dupB.id, actorId: USER, type: 'NOTE', title: 'aktivitas duplikat' } });
    const campaign = await db.campaign.create({ data: { organizationId: ORG, name: `Kampanye ${stamp}`, message: 'halo', createdById: USER } });
    const recipient = await db.campaignRecipient.create({ data: { campaignId: campaign.id, customerId: dupB.id, phone: '081200000011' } });
    const attachment = await db.customerAttachment.create({
      data: { organizationId: ORG, customerId: dupB.id, fileName: 'a.pdf', mime: 'application/pdf', size: 10, storagePath: `${ORG}/a.pdf`, uploadedById: USER },
    });
    await db.recordFavorite.createMany({
      data: [
        { organizationId: ORG, userId: USER, recordType: 'CUSTOMER', recordId: dupA.id },
        { organizationId: ORG, userId: USER, recordType: 'CUSTOMER', recordId: dupB.id },
        { organizationId: ORG, userId: `lain-${stamp}`, recordType: 'CUSTOMER', recordId: dupB.id },
      ],
    });
    await setCustomerCustomValues(db, ORG, dupA.id, { segmen_pasar: 'Retail' });
    await setCustomerCustomValues(db, ORG, dupB.id, { segmen_pasar: 'Grosir', omzet: 999 });

    const mergeIsolation = await mergeCustomers(db, ORG2, USER, dupA.id, dupB.id);
    check('merge lintas kantor ditolak 404', !mergeIsolation.ok && mergeIsolation.status === 404);
    const merged = await mergeCustomers(db, ORG, USER, dupA.id, dupB.id, { stage: 'duplicate', phone: 'duplicate' });
    check('merge berhasil', merged.ok, merged.ok ? '' : merged.error);
    const survivor = await db.customer.findFirst({ where: { id: dupA.id } });
    check('survivor: pilihan konflik diterapkan (stage+phone duplikat)', survivor.stage === 'Negosiasi' && survivor.phone === '081200000011' && survivor.phoneNormalized === '081200000011');
    check('survivor: identitas kanal ikut pindah', survivor.channelIdentity === `psid-dedi-${stamp}`);
    check('duplikat terhapus', (await db.customer.findFirst({ where: { id: dupB.id } })) === null);
    const relChecks = await Promise.all([
      db.conversation.findFirst({ where: { id: conv.id } }),
      db.note.findFirst({ where: { id: note.id } }),
      db.deal.findFirst({ where: { id: deal.id } }),
      db.followUp.findFirst({ where: { id: followUp.id } }),
      db.activity.findFirst({ where: { id: activity.id } }),
      db.campaignRecipient.findFirst({ where: { id: recipient.id } }),
      db.customerAttachment.findFirst({ where: { id: attachment.id } }),
    ]);
    check('semua relasi pindah ke survivor (tidak yatim)', relChecks.every((r: any) => r?.customerId === dupA.id));
    check('tag union tanpa duplikat join', (await db.customerTag.count({ where: { customerId: dupA.id, tagId: tag.id } })) === 1);
    check('lead konflik: lead survivor dipertahankan', (await db.lead.count({ where: { customerId: dupA.id } })) === 1);
    check('favorit pindah + bentrok user sama dilepas',
      (await db.recordFavorite.count({ where: { organizationId: ORG, recordType: 'CUSTOMER', recordId: dupA.id } })) === 2 &&
      (await db.recordFavorite.count({ where: { organizationId: ORG, recordType: 'CUSTOMER', recordId: dupB.id } })) === 0);
    const survValues = await getCustomerCustomValues(db, ORG, dupA.id);
    check('custom value: survivor menang + field baru pindah',
      survValues.find((v) => v.key === 'segmen_pasar')?.value === 'Retail' &&
      survValues.find((v) => v.key === 'omzet')?.value === 999);
    const mergeLog = await db.customerMergeLog.findFirst({ where: { organizationId: ORG, survivorId: dupA.id } });
    check('audit merge tercatat', !!mergeLog && mergeLog.mergedCustomerId === dupB.id);
    const mergeAgain = await mergeCustomers(db, ORG, USER, dupA.id, dupB.id);
    check('merge ulang duplikat hilang = 404 jujur', !mergeAgain.ok && mergeAgain.status === 404);

    // Hapus company melepas pelanggan.
    const delCompany = await deleteCompany(db, ORG, (c1 as any).company.id);
    const custAAfter = await db.customer.findFirst({ where: { id: custA.id } });
    check('hapus company melepas pelanggan (tidak ikut terhapus)', delCompany.ok && custAAfter.companyId === null);

    // ---------- 7. Wiring API/UI + izin ----------
    check('API companies izin CRM_VIEW/EDIT',
      src('app/api/crm/companies/route.ts').includes("requirePermission('CRM_VIEW')") &&
      src('app/api/crm/companies/route.ts').includes("requirePermission('CRM_EDIT')"));
    check('API definisi field izin SETTINGS_MANAGE',
      src('app/api/crm/custom-fields/route.ts').includes("requirePermission('SETTINGS_MANAGE')"));
    check('API impor+merge izin CRM_EDIT',
      src('app/api/customers/import/route.ts').includes("requirePermission('CRM_EDIT')") &&
      src('app/api/customers/merge/route.ts').includes("requirePermission('CRM_EDIT')"));
    check('UI panel Fase 3 terpasang di CRM',
      src('components/crm/CrmClient.tsx').includes('Gabung Duplikat') &&
      src('components/crm/CrmClient.tsx').includes('Impor CSV') &&
      src('components/crm/CrmFase3Panels.tsx').includes('Pratinjau'));
    const migration = src('prisma/tenant/migrations/20261211190000_crm_fase3_company_custom_import_merge_identity/migration.sql');
    check('migrasi: backfill company + meta keluar phone',
      migration.includes('INSERT INTO "Company"') && migration.includes('"channelIdentity" = substr("phone", 6)'));
  } finally {
    // Bersihkan data uji kedua org.
    for (const org of [ORG, ORG2]) {
      await db.customer.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.company.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.customerCustomFieldDef.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.customerImportBatch.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.customerMergeLog.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.recordFavorite.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.tag.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.campaign.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.leadStage.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.dealStage.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.activity.deleteMany({ where: { organizationId: org } }).catch(() => {});
    }
    await masterPrisma.$disconnect().catch(() => {});
  }

  console.log(`\nFase 3 CRM: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
