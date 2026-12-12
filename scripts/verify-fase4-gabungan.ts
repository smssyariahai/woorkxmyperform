/**
 * Verifikasi Fase 4 gabungan Inbox+CRM (2026-12-11) — service-level di
 * DB tenant WOORK.ID staging dengan organizationId uji terisolasi
 * (data asli tidak disentuh; dihapus di finally) + mock WA.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase4-gabungan.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import { parseReportRange, durationStats, formatDurationId } from '../lib/reports/range';
import { getInboxReport } from '../lib/reports/inbox';
import { getCrmReport, getCrmWidget } from '../lib/reports/crm';
import { maybeSendCsat, captureCsatReply, parseCsatRating } from '../lib/inbox/csat';
import { processIncomingMessage } from '../lib/inbox/incoming';
import { recordConversationStatus } from '../lib/inbox/status';
import { previewSegment, filterEligibleRecipients } from '../lib/crm/segments';
import {
  createCrmAutomationRule, updateCrmAutomationRule, deleteCrmAutomationRule,
  listCrmAutomationLogs, runCrmAutomationRules, processDueCrmAutomation,
} from '../lib/crm/automation';
import { summarizeCrmForAi } from '../lib/crm/ai-summary';
import { parseCommand } from '../lib/agents/intent';
import { AGENT_DEFINITIONS } from '../lib/agents/registry';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-fase4-${stamp}`;
const ORG2 = `uji-fase4b-${stamp}`;
let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const T0 = new Date('2026-12-10T02:00:00.000Z'); // 09:00 WIB
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const userIds: string[] = [];
  const mkUser = async (key: string, name: string) => {
    const id = `${key}-${stamp}`;
    await db.user.create({ data: { id, name, email: `${id}@uji.local`, status: 'ACTIVE' } });
    userIds.push(id);
    return id;
  };
  const mkCustomer = (org: string, data: any) =>
    db.customer.create({ data: { organizationId: org, stage: 'Baru', ...data } });

  try {
    // ---------- A. Fondasi rentang ----------
    const parsed = parseReportRange(new URLSearchParams('from=2026-12-01&to=2026-12-31&tz=Asia/Jakarta'));
    check('Rentang Jakarta: awal = 30 Nov 17:00 UTC, 31 hari',
      parsed.ok && parsed.range.start.toISOString() === '2026-11-30T17:00:00.000Z' && parsed.range.days === 31);
    const parsedWit = parseReportRange(new URLSearchParams('from=2026-12-01&to=2026-12-01&tz=Asia/Jayapura'));
    check('Rentang Jayapura offset +9',
      parsedWit.ok && parsedWit.range.start.toISOString() === '2026-11-30T15:00:00.000Z');
    check('Rentang invalid ditolak (tz asing, from>to, tanggal rusak, >366 hari)',
      !parseReportRange(new URLSearchParams('from=2026-12-01&to=2026-12-31&tz=UTC')).ok &&
      !parseReportRange(new URLSearchParams('from=2026-12-31&to=2026-12-01')).ok &&
      !parseReportRange(new URLSearchParams('from=2026-02-30&to=2026-03-01')).ok &&
      !parseReportRange(new URLSearchParams('from=2025-01-01&to=2026-12-31')).ok);
    const ds = durationStats([600, 1200]);
    check('Statistik durasi rata-rata/median + kosong = tidak tersedia',
      ds.avgSeconds === 900 && ds.medianSeconds === 900 &&
      durationStats([]).avgSeconds === null && formatDurationId(null) === 'Tidak tersedia');
    if (!parsed.ok) throw new Error('range fixture gagal');
    const range = parsed.range;

    // ---------- Seed agen ----------
    const A = await mkUser('agen-a4', 'Agen A4');
    const B = await mkUser('agen-b4', 'Agen B4');
    const role = await db.role.create({ data: { organizationId: ORG, name: `PeranUji4-${stamp}` } });
    for (const u of [A, B]) {
      await db.membership.create({ data: { userId: u, organizationId: ORG, roleId: role.id, status: 'ACTIVE' } });
    }
    const tag = await db.tag.create({ data: { organizationId: ORG, name: `VIP4-${stamp}` } });

    // ---------- B. Fixture laporan Inbox ----------
    const cust1 = await mkCustomer(ORG, { name: 'Pelanggan Satu', phone: '628120000001' });
    const conv1 = await db.conversation.create({
      data: {
        organizationId: ORG, customerId: cust1.id, channelType: 'WHATSAPP', status: 'RESOLVED',
        priority: 'NORMAL', assignedTo: 'TEAM', assigneeId: A, createdAt: at(-5),
        firstResponseAt: at(10), resolvedAt: at(60), lastMessageAt: at(60),
      },
    });
    await db.conversationTag.create({ data: { conversationId: conv1.id, tagId: tag.id } });
    await db.conversationMessage.createMany({
      data: [
        { conversationId: conv1.id, senderType: 'CUSTOMER', body: 'halo', createdAt: at(0) },
        { conversationId: conv1.id, senderType: 'AGENT', senderId: A, body: 'siap', createdAt: at(10) },
        { conversationId: conv1.id, senderType: 'SYSTEM', body: 'sistem', createdAt: at(11) },
      ],
    });
    await db.conversationStatusEvent.create({
      data: { organizationId: ORG, conversationId: conv1.id, fromStatus: 'IN_PROGRESS', toStatus: 'RESOLVED', actorId: A, createdAt: at(60) },
    });

    const cust2 = await mkCustomer(ORG, { name: 'Pelanggan Dua', phone: '628120000002' });
    const conv2 = await db.conversation.create({
      data: {
        organizationId: ORG, customerId: cust2.id, channelType: 'WHATSAPP', status: 'IN_PROGRESS',
        priority: 'HIGH', assignedTo: 'TEAM', assigneeId: B, createdAt: at(-5), lastMessageAt: at(20),
      },
    });
    await db.conversationMessage.createMany({
      data: [
        { conversationId: conv2.id, senderType: 'CUSTOMER', body: 'tanya', createdAt: at(0) },
        { conversationId: conv2.id, senderType: 'WOO', body: 'jawab woo', createdAt: at(20) },
      ],
    });

    const cust3 = await mkCustomer(ORG, { name: 'Pelanggan Tiga', phone: null, channelIdentity: 'psid-1', channelIdentityType: 'FACEBOOK' });
    const conv3 = await db.conversation.create({
      data: {
        organizationId: ORG, customerId: cust3.id, channelType: 'FACEBOOK', status: 'NEW',
        priority: 'URGENT', assignedTo: 'WOO', createdAt: at(-5), lastMessageAt: at(0),
      },
    });
    await db.conversationMessage.create({
      data: { conversationId: conv3.id, senderType: 'CUSTOMER', body: 'fb halo', createdAt: at(0) },
    });

    // Selesai lama tanpa resolvedAt = tidak tersedia, tidak dikarang.
    const cust4 = await mkCustomer(ORG, { name: 'Pelanggan Empat', phone: '628120000004' });
    const conv4 = await db.conversation.create({
      data: {
        organizationId: ORG, customerId: cust4.id, channelType: 'WHATSAPP', status: 'RESOLVED',
        assignedTo: 'WOO', createdAt: at(-5), lastMessageAt: at(30),
      },
    });
    await db.conversationMessage.create({
      data: { conversationId: conv4.id, senderType: 'CUSTOMER', body: 'lama', createdAt: at(0) },
    });

    const report = await getInboxReport(db, ORG, range, {});
    check('Volume percakapan kohort = 4', report.summary.conversationsCreated === 4, String(report.summary.conversationsCreated));
    check('Volume pesan masuk 4 / keluar 2 / sistem 1',
      report.summary.messagesIn === 4 && report.summary.messagesOut === 2 && report.summary.messagesSystem === 1,
      `${report.summary.messagesIn}/${report.summary.messagesOut}/${report.summary.messagesSystem}`);
    check('First response rata-rata 900 dtk dari 2 sampel',
      report.summary.firstResponse.avgSeconds === 900 && report.summary.firstResponse.sampleCount === 2,
      JSON.stringify(report.summary.firstResponse));
    check('First response belum dibalas = 2 (FB + selesai lama)',
      report.summary.firstResponseUnavailable === 2, String(report.summary.firstResponseUnavailable));
    check('Resolution rata-rata 3600 dtk, 1 sampel, selesai lama tidak tersedia',
      report.summary.resolution.avgSeconds === 3600 && report.summary.resolution.sampleCount === 1 &&
      report.summary.resolutionUnavailable >= 1,
      JSON.stringify(report.summary.resolution));
    check('Backlog 2 (1 Baru + 1 Proses), prioritas Tinggi/Mendesak',
      report.summary.backlogTotal === 2 &&
      report.backlogByPriority.find((p) => p.priority === 'HIGH')?.total === 1 &&
      report.backlogByPriority.find((p) => p.priority === 'URGENT')?.total === 1);
    check('Per kanal WA 3 percakapan, FB 1',
      report.byChannel.find((c) => c.channel === 'WHATSAPP')?.conversations === 3 &&
      report.byChannel.find((c) => c.channel === 'FACEBOOK')?.conversations === 1);
    check('Per agen A/B dengan nama mirror + FR masing-masing',
      report.byAgent.find((a) => a.agentId === A)?.firstResponseAvgSeconds === 600 &&
      report.byAgent.find((a) => a.agentId === B)?.firstResponseAvgSeconds === 1200);
    check('Per label VIP = 1', report.byLabel.find((l) => l.tagId === tag.id)?.conversations === 1);

    const filtered = await getInboxReport(db, ORG, range, { channel: 'FACEBOOK' });
    check('Filter kanal FB: 1 percakapan, pesan masuk 1',
      filtered.summary.conversationsCreated === 1 && filtered.summary.messagesIn === 1);
    const byAgentFilter = await getInboxReport(db, ORG, range, { agentId: A });
    check('Filter agen A: 1 percakapan', byAgentFilter.summary.conversationsCreated === 1);
    const byTagFilter = await getInboxReport(db, ORG, range, { tagId: tag.id });
    check('Filter label: 1 percakapan', byTagFilter.summary.conversationsCreated === 1);
    const emptyRange = parseReportRange(new URLSearchParams('from=2027-01-01&to=2027-01-31&tz=Asia/Jakarta'));
    const emptyReport = emptyRange.ok ? await getInboxReport(db, ORG, emptyRange.range, {}) : null;
    check('Rentang kosong: volume 0, durasi tidak tersedia (bukan 0 karangan)',
      !!emptyReport && emptyReport.summary.conversationsCreated === 0 &&
      emptyReport.summary.firstResponse.avgSeconds === null);
    const otherOrg = await getInboxReport(db, ORG2, range, {});
    check('Isolasi tenant laporan Inbox: org lain kosong',
      otherOrg.summary.conversationsCreated === 0 && otherOrg.summary.messagesIn === 0);

    // Transisi status mencatat event + resolvedAt, buka kembali mengosongkan.
    const trans = await recordConversationStatus(db, {
      organizationId: ORG, conversationId: conv2.id, toStatus: 'RESOLVED', actorId: B, now: at(90),
    });
    const conv2After = await db.conversation.findUnique({ where: { id: conv2.id } });
    check('Transisi RESOLVED mencatat resolvedAt + event',
      !!trans?.changed && conv2After.resolvedAt?.getTime() === at(90).getTime() &&
      (await db.conversationStatusEvent.count({ where: { conversationId: conv2.id, toStatus: 'RESOLVED' } })) === 1);
    await recordConversationStatus(db, {
      organizationId: ORG, conversationId: conv2.id, toStatus: 'NEW', source: 'CUSTOMER_MESSAGE', now: at(100),
    });
    const conv2Reopened = await db.conversation.findUnique({ where: { id: conv2.id } });
    check('Buka kembali mengosongkan resolvedAt', conv2Reopened.resolvedAt === null && conv2Reopened.status === 'NEW');

    // ---------- C. CSAT ----------
    check('Parse rating: 5, 4/5 + komentar, bintang; kalimat bukan rating',
      parseCsatRating('5')?.score === 5 &&
      parseCsatRating('4/5 terima kasih')?.comment === 'terima kasih' &&
      parseCsatRating('⭐⭐⭐')?.score === 3 &&
      parseCsatRating('saya pesan 5') === null &&
      parseCsatRating('halo') === null);

    await db.inboxSettings.create({
      data: { organizationId: ORG, schedule: {}, csatEnabled: false },
    });
    const sentTexts: string[] = [];
    const mockOk = { sendWaText: async (_o: string, _t: any, body: string) => { sentTexts.push(body); return { ok: true, messageId: 'wa-1' }; } };
    const disabled = await maybeSendCsat(db, { organizationId: ORG, conversationId: conv1.id, deps: mockOk, now: at(120) });
    check('CSAT opt-in mati = tidak kirim', !disabled.sent && disabled.reason === 'disabled' && sentTexts.length === 0);

    await db.inboxSettings.update({
      where: { organizationId: ORG },
      data: { csatEnabled: true, csatCooldownDays: 7, csatWindowHours: 72 },
    });
    const fbSkip = await maybeSendCsat(db, { organizationId: ORG, conversationId: conv3.id, deps: mockOk, now: at(120) });
    check('CSAT kanal Facebook dilewati', !fbSkip.sent && (fbSkip.reason === 'not_whatsapp' || fbSkip.reason === 'not_resolved'));

    const sent1 = await maybeSendCsat(db, { organizationId: ORG, conversationId: conv1.id, deps: mockOk, now: at(120) });
    check('CSAT terkirim mock + tersimpan SENT', sent1.sent && sentTexts.length === 1);
    const again = await maybeSendCsat(db, { organizationId: ORG, conversationId: conv1.id, deps: mockOk, now: at(121) });
    check('Resolved berulang tidak spam (pending/cooldown)', !again.sent && sentTexts.length === 1);

    // Rating ditangkap sebelum BotFlow/AI.
    let botCalled = false;
    const incoming = await processIncomingMessage(db, {
      organizationId: ORG, conversationId: conv1.id, channelType: 'WHATSAPP',
      text: '5 sangat membantu', messageId: `msg-csat-${stamp}`, customerMessageCount: 2,
      runWaBots: async () => { botCalled = true; return true; },
      deps: mockOk, now: at(130),
    });
    const survey1 = await db.csatSurvey.findFirst({ where: { organizationId: ORG, customerId: cust1.id } });
    check('Rating tertangkap sebelum bot, skor+komentar+agen tersimpan',
      incoming.csatCaptured && !botCalled && survey1?.status === 'ANSWERED' &&
      survey1?.score === 5 && survey1?.comment === 'sangat membantu' && survey1?.agentId === A);

    // Non-rating tidak terjebak; survei tetap menunggu lalu kedaluwarsa.
    await db.conversation.update({ where: { id: conv4.id }, data: { status: 'RESOLVED', resolvedAt: at(140) } });
    const sent4 = await maybeSendCsat(db, { organizationId: ORG, conversationId: conv4.id, deps: mockOk, now: at(141) });
    check('CSAT pelanggan empat terkirim', sent4.sent);
    let botCalled2 = false;
    const nonRating = await processIncomingMessage(db, {
      organizationId: ORG, conversationId: conv4.id, channelType: 'WHATSAPP',
      text: 'terima kasih banyak', messageId: `msg-nonrating-${stamp}`, customerMessageCount: 2,
      runWaBots: async () => { botCalled2 = true; return false; },
      deps: mockOk, now: at(150),
    });
    check('Balasan non-rating diteruskan ke bot (tidak terjebak)',
      !nonRating.csatCaptured && botCalled2);
    const expired = await captureCsatReply(db, {
      organizationId: ORG, conversationId: conv4.id, text: '5', deps: mockOk,
      now: new Date(at(141).getTime() + 73 * 3_600_000),
    });
    const survey4 = await db.csatSurvey.findFirst({ where: { organizationId: ORG, customerId: cust4.id } });
    check('Rating lewat jendela = EXPIRED, tidak tertangkap',
      !expired.captured && expired.reason === 'expired' && survey4?.status === 'EXPIRED');

    // Opt-out + gagal kirim jujur.
    const custOpt = await mkCustomer(ORG, { name: 'Opt Out', phone: '628120000005', waOptOut: true });
    const convOpt = await db.conversation.create({
      data: { organizationId: ORG, customerId: custOpt.id, channelType: 'WHATSAPP', status: 'RESOLVED', assignedTo: 'WOO', resolvedAt: at(160) },
    });
    const optSkip = await maybeSendCsat(db, { organizationId: ORG, conversationId: convOpt.id, deps: mockOk, now: at(161) });
    check('CSAT opt-out dilewati', !optSkip.sent && optSkip.reason === 'opt_out');

    const custFail = await mkCustomer(ORG, { name: 'Gagal Kirim', phone: '628120000006' });
    const convFail = await db.conversation.create({
      data: { organizationId: ORG, customerId: custFail.id, channelType: 'WHATSAPP', status: 'RESOLVED', assignedTo: 'WOO', resolvedAt: at(160) },
    });
    const mockFail = { sendWaText: async () => ({ ok: false, error: 'WA putus (mock)' }) };
    const failed = await maybeSendCsat(db, { organizationId: ORG, conversationId: convFail.id, deps: mockFail, now: at(161) });
    const surveyFail = await db.csatSurvey.findFirst({ where: { organizationId: ORG, customerId: custFail.id } });
    check('CSAT gagal kirim tercatat FAILED + error jujur',
      !failed.sent && failed.reason === 'send_failed' && surveyFail?.status === 'FAILED' && !!surveyFail?.error);

    const csatReport = await getInboxReport(db, ORG, range, {});
    check('Agregat CSAT laporan: terkirim>=2, dijawab 1, rata-rata 5',
      csatReport.csat.sent >= 2 && csatReport.csat.answered === 1 && csatReport.csat.avgScore === 5,
      JSON.stringify(csatReport.csat));

    // ---------- D. Segmen broadcast ----------
    const segOwner = A;
    const view = await db.savedView.create({
      data: {
        organizationId: ORG, ownerId: segOwner, module: 'CRM', name: `SegmenUji-${stamp}`,
        definition: { stage: 'Baru' },
      },
    });
    // Pelanggan Baru tambahan: opt-out, nomor invalid, duplikat nomor cust1.
    await mkCustomer(ORG, { name: 'Seg OptOut', phone: '628120000007', waOptOut: true });
    await mkCustomer(ORG, { name: 'Seg Invalid', phone: '123' });
    await mkCustomer(ORG, { name: 'Seg Duplikat', phone: '+62 812-0000-001' });
    const preview = await previewSegment(db, { organizationId: ORG, ownerId: segOwner, viewId: view.id });
    check('Pratinjau segmen: cocok, layak, opt-out/invalid/duplikat terhitung',
      !!preview && preview.totalMatched >= 6 && preview.excludedOptOut >= 1 &&
      preview.excludedInvalidPhone >= 1 && preview.excludedDuplicate >= 1 &&
      preview.eligibleCount === preview.recipients.length && preview.sample.length > 0,
      JSON.stringify(preview && { t: preview.totalMatched, e: preview.eligibleCount, o: preview.excludedOptOut, i: preview.excludedInvalidPhone, d: preview.excludedDuplicate }));
    const otherOwner = await previewSegment(db, { organizationId: ORG, ownerId: B, viewId: view.id });
    check('Segmen milik user lain tidak terlihat', otherOwner === null);
    const otherOrgSeg = await previewSegment(db, { organizationId: ORG2, ownerId: segOwner, viewId: view.id });
    check('Segmen lintas tenant tidak terlihat', otherOrgSeg === null);
    const manual = filterEligibleRecipients([
      { id: '1', name: 'A', phone: '08120000001' },
      { id: '2', name: 'B', phone: '628120000001' },
      { id: '3', name: 'C', phone: null },
      { id: '4', name: 'D', phone: '628120000009', waOptOut: true },
    ]);
    check('Saring manual: dedup format nomor + invalid + opt-out',
      manual.eligible.length === 1 && manual.excludedDuplicate === 1 &&
      manual.excludedInvalidPhone === 1 && manual.excludedOptOut === 1);

    // ---------- E. Otomasi CRM ----------
    const template = await db.replyTemplate.create({
      data: { organizationId: ORG, name: `TplUji-${stamp}`, body: 'Halo {{nama}}, terima kasih.', isActive: true },
    });
    const ruleLead = await createCrmAutomationRule(db, {
      organizationId: ORG, createdById: A,
      input: {
        name: 'Lead WA assign+notif', triggerType: 'LEAD_CREATED_WA', cooldownMinutes: 0,
        conditions: { source: 'WHATSAPP' },
        actions: [
          { type: 'assign_owner', userId: B },
          { type: 'notify', userId: A, message: 'Lead baru {{nama}}' },
        ],
      },
    });
    check('CRUD buat aturan otomasi CRM', ruleLead.ok);
    const custLead = await mkCustomer(ORG, { name: 'Lead WA Baru', phone: '628120000010', source: 'WHATSAPP' });
    const run1 = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'LEAD_CREATED_WA', customerId: custLead.id,
      eventKey: `lead-wa:${custLead.id}`, now: at(200),
    });
    const custLeadAfter = await db.customer.findUnique({ where: { id: custLead.id } });
    const notif = await db.notification.findFirst({ where: { organizationId: ORG, userId: A, type: 'CRM_AUTOMATION' } });
    check('Trigger lead WA: assign owner + notifikasi berjalan',
      run1.executedRuleIds.length === 1 && custLeadAfter.ownerId === B && !!notif);
    const runDup = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'LEAD_CREATED_WA', customerId: custLead.id,
      eventKey: `lead-wa:${custLead.id}`, now: at(201),
    });
    check('Idempoten: eventKey sama tidak eksekusi ulang',
      runDup.executedRuleIds.length === 0 && runDup.skippedRuleIds.length === 1);

    const ruleStage = await createCrmAutomationRule(db, {
      organizationId: ORG, createdById: A,
      input: {
        name: 'Stage proposal kirim template', triggerType: 'STAGE_CHANGED', cooldownMinutes: 1440,
        conditions: { stage: 'Proposal' },
        actions: [{ type: 'send_template', templateId: template.id }],
      },
    });
    check('Buat aturan stage+template', ruleStage.ok);
    const custStage = await mkCustomer(ORG, { name: 'Pelanggan Proposal', phone: '628120000011', stage: 'Proposal' });
    await db.conversation.create({
      data: { organizationId: ORG, customerId: custStage.id, channelType: 'WHATSAPP', status: 'IN_PROGRESS', assignedTo: 'WOO' },
    });
    const tplSent: string[] = [];
    const mockTpl = { sendWaText: async (_o: string, _t: any, body: string) => { tplSent.push(body); return { ok: true }; } };
    const runStage = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'STAGE_CHANGED', customerId: custStage.id,
      eventKey: `stage:${custStage.id}:1`, contextStage: 'Proposal', deps: mockTpl, now: at(210),
    });
    check('Trigger stage: template WA terkirim personal',
      runStage.executedRuleIds.length === 1 && tplSent[0]?.includes('Pelanggan Proposal'));
    const runStageCooldown = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'STAGE_CHANGED', customerId: custStage.id,
      eventKey: `stage:${custStage.id}:2`, contextStage: 'Proposal', deps: mockTpl, now: at(220),
    });
    check('Cooldown otomasi CRM menahan eksekusi kedua',
      runStageCooldown.skippedRuleIds.length === 1 && tplSent.length === 1);
    const runNoMatch = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'STAGE_CHANGED', customerId: custLead.id,
      eventKey: `stage:${custLead.id}:x`, contextStage: 'Baru', deps: mockTpl, now: at(230),
    });
    check('Kondisi stage tidak cocok: tidak berjalan', runNoMatch.executedRuleIds.length === 0);

    const ruleFu = await createCrmAutomationRule(db, {
      organizationId: ORG, createdById: A,
      input: {
        name: 'Follow-up jatuh tempo buat lanjutan', triggerType: 'FOLLOWUP_DUE', cooldownMinutes: 0,
        conditions: {}, actions: [{ type: 'create_followup', days: 2, notes: 'Lanjutan' }],
      },
    });
    check('Buat aturan follow-up', ruleFu.ok);
    const fuDue = await db.followUp.create({
      data: {
        organizationId: ORG, customerId: custLead.id, assignedToId: B,
        scheduledAt: at(240), status: 'PENDING', notes: 'awal',
      },
    });
    const dueRun = await processDueCrmAutomation(db, at(241));
    const fuCount = await db.followUp.count({ where: { organizationId: ORG, customerId: custLead.id } });
    check('Trigger follow-up jatuh tempo via cron helper: follow-up lanjutan dibuat',
      dueRun.executed >= 1 && fuCount >= 2, `executed=${dueRun.executed} fu=${fuCount}`);
    // Anti-rantai: follow-up hasil otomasi tidak membuat follow-up lagi.
    const fuAuto = await db.followUp.findFirst({
      where: { organizationId: ORG, customerId: custLead.id, notes: { startsWith: '[Otomasi CRM]' } },
    });
    const beforeChain = await db.followUp.count({ where: { organizationId: ORG, customerId: custLead.id } });
    const chainRun = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'FOLLOWUP_DUE', customerId: custLead.id,
      eventKey: `followup-due:${fuAuto.id}`, followUpFromAutomation: true, now: at(250),
    });
    const afterChain = await db.followUp.count({ where: { organizationId: ORG, customerId: custLead.id } });
    check('Anti-loop: follow-up hasil otomasi tidak berantai',
      chainRun.failedRuleIds.length >= 1 && afterChain === beforeChain);

    const ruleBad = await createCrmAutomationRule(db, {
      organizationId: ORG, createdById: A,
      input: {
        name: 'Assign bukan anggota', triggerType: 'LEAD_CREATED_WA', cooldownMinutes: 0,
        conditions: {}, actions: [{ type: 'assign_owner', userId: 'bukan-anggota-xyz' }],
      },
    });
    const custBad = await mkCustomer(ORG, { name: 'Lead Gagal', phone: '628120000012', source: 'WHATSAPP' });
    const runBad = await runCrmAutomationRules(db, {
      organizationId: ORG, triggerType: 'LEAD_CREATED_WA', customerId: custBad.id,
      eventKey: `lead-wa:${custBad.id}`, now: at(260),
    });
    const logs = await listCrmAutomationLogs(db, ORG);
    check('Aksi gagal tercatat FAILED + alasan, operasi utama tidak gagal',
      ruleBad.ok && runBad.failedRuleIds.length >= 1 &&
      logs.some((l: any) => l.status === 'FAILED' && /anggota aktif/.test(l.detail ?? '')));
    check('Log otomasi berisi EXECUTED/SKIPPED/FAILED',
      logs.some((l: any) => l.status === 'EXECUTED') &&
      logs.some((l: any) => l.status === 'SKIPPED') &&
      logs.some((l: any) => l.status === 'FAILED'));

    if (ruleLead.ok) {
      const toggled = await updateCrmAutomationRule(db, {
        organizationId: ORG, id: ruleLead.rule.id, input: { isActive: false },
      });
      check('Toggle aturan otomasi', toggled.ok && toggled.rule.isActive === false);
      const deleted = await deleteCrmAutomationRule(db, { organizationId: ORG, id: ruleLead.rule.id });
      check('Hapus aturan otomasi', deleted.ok);
    }
    const invalidRule = await createCrmAutomationRule(db, {
      organizationId: ORG, createdById: A,
      input: { name: 'X', triggerType: 'NGACO', actions: [] },
    });
    check('Aturan invalid ditolak', !invalidRule.ok);

    // ---------- F+G. Laporan CRM + AI ----------
    const leadStages: Record<string, any> = {};
    for (const [i, name] of ['Baru', 'Dihubungi', 'Proposal', 'Menang', 'Kalah'].entries()) {
      leadStages[name] = await db.leadStage.create({
        data: { organizationId: ORG, name, order: i },
      });
    }
    const dealStage = await db.dealStage.create({ data: { organizationId: ORG, name: 'Penawaran', order: 0 } });
    const custDeal = await mkCustomer(ORG, { name: 'Pelanggan Deal', phone: '628120000013', ownerId: A, stage: 'Proposal' });
    await db.lead.create({
      data: { organizationId: ORG, customerId: custDeal.id, stageId: leadStages.Proposal.id, ownerId: A, value: 5000000, createdAt: at(0) },
    });
    await db.deal.createMany({
      data: [
        { organizationId: ORG, customerId: custDeal.id, stageId: dealStage.id, title: 'Deal A', value: 10000000, ownerId: A, status: 'OPEN', createdAt: at(0) },
        { organizationId: ORG, customerId: custDeal.id, stageId: dealStage.id, title: 'Deal B', value: null, ownerId: B, status: 'OPEN', createdAt: at(0) },
        { organizationId: ORG, customerId: custDeal.id, stageId: dealStage.id, title: 'Deal Menang', value: 3000000, ownerId: A, status: 'WON', createdAt: at(0) },
      ],
    });
    await db.crmStageEvent.createMany({
      data: [
        { organizationId: ORG, customerId: custDeal.id, entityType: 'LEAD', fromStage: 'Baru', toStage: 'Dihubungi', createdAt: at(10) },
        { organizationId: ORG, customerId: custDeal.id, entityType: 'LEAD', fromStage: 'Dihubungi', toStage: 'Proposal', createdAt: at(20) },
        { organizationId: ORG, customerId: custLead.id, entityType: 'LEAD', fromStage: 'Proposal', toStage: 'Menang', createdAt: at(30) },
        { organizationId: ORG, customerId: custStage.id, entityType: 'DEAL', fromStage: 'status:OPEN', toStage: 'status:LOST', createdAt: at(40) },
      ],
    });
    await db.followUp.create({
      data: {
        organizationId: ORG, customerId: custDeal.id, assignedToId: A,
        scheduledAt: new Date(Date.now() - 86_400_000), status: 'PENDING', notes: 'terlambat uji',
      },
    });

    const crmReport = await getCrmReport(db, ORG, range, {});
    check('Nilai pipeline = deal OPEN bernilai (10jt), 2 deal, 1 tanpa nilai',
      crmReport.summary.pipelineValue === 10000000 && crmReport.summary.openDeals === 2 &&
      crmReport.summary.openDealsWithoutValue === 1,
      JSON.stringify(crmReport.summary));
    check('Lead per stage Proposal = 1 bernilai 5jt',
      crmReport.leadStages.find((s) => s.stage === 'Proposal')?.leads === 1 &&
      crmReport.leadStages.find((s) => s.stage === 'Proposal')?.value === 5000000);
    const convBD = crmReport.conversion.find((c) => c.fromStage === 'Baru' && c.toStage === 'Dihubungi');
    check('Konversi Baru→Dihubungi dari riwayat event',
      !!convBD && convBD.movedToNext === 1 && convBD.enteredFrom >= 1 && convBD.ratePercent !== null,
      JSON.stringify(convBD));
    check('Menang/kalah dalam rentang dari event = 1/1',
      crmReport.summary.wonInRange === 1 && crmReport.summary.lostInRange === 1);
    check('Per owner A: pipeline 10jt + deal menang',
      crmReport.byOwner.find((o) => o.ownerId === A)?.pipelineValue === 10000000 &&
      crmReport.byOwner.find((o) => o.ownerId === A)?.wonDeals === 1);
    check('Follow-up terlambat terhitung + teratas tampil',
      crmReport.summary.followUpOverdue >= 1 && crmReport.followUps.topOverdue.length >= 1);
    const widget = await getCrmWidget(db, ORG, range);
    check('Widget dashboard memakai fondasi sama',
      widget.pipelineValue === crmReport.summary.pipelineValue && widget.openDeals === 2);
    const crmOther = await getCrmReport(db, ORG2, range, {});
    check('Isolasi tenant laporan CRM', crmOther.summary.pipelineValue === 0 && crmOther.summary.totalLeads === 0);

    const ai = await summarizeCrmForAi(db, ORG, { focus: 'pipeline' });
    check('AI CRM data nyata: ringkasan memuat nilai pipeline + follow-up',
      !ai.kosong && ai.ringkasan.includes('10.000.000') && /terlambat/.test(ai.ringkasan),
      ai.ringkasan);
    const aiEmpty = await summarizeCrmForAi(db, ORG2, {});
    check('AI CRM data kosong jujur belum tersedia',
      aiEmpty.kosong && /belum tersedia/.test(aiEmpty.ringkasan));
    const intent = parseCommand('Aria, berapa nilai pipeline dan deal yang berjalan?');
    check('Intent pipeline memilih tool CRM yang dipegang agent lama',
      intent.toolKey === 'rekap_pelanggan' && intent.toolArgs.focus === 'deal');
    const intentFu = parseCommand('cek follow-up yang terlambat');
    check('Intent follow-up terlambat memilih tool CRM',
      intentFu.toolKey === 'rekap_pelanggan' && intentFu.toolArgs.focus === 'followup');
    check('Tool rekap_crm terdaftar di definisi agent Aria/Bima/Eko',
      AGENT_DEFINITIONS.filter((a) => a.tools.includes('rekap_crm')).length >= 3);
    const { TOOLS } = await import('../lib/agents/tools');
    const toolRes = await runWithTenant(WOORK_CODE, () =>
      TOOLS.rekap_crm.run(
        { organizationId: ORG, agentId: 'uji', agentName: 'Uji', taskId: 'uji' },
        { focus: 'pipeline' },
      ),
    );
    check('Tool rekap_crm langsung: data tenant nyata, scope organisasi ketat',
      toolRes.summary.includes('10.000.000') && (toolRes.data as any).nilai_pipeline === 10000000,
      toolRes.summary);

    // ---------- Wiring statis ----------
    const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
    const incomingSrc = read('lib/inbox/incoming.ts');
    check('CSAT ditangkap sebelum otomasi/BotFlow di orkestrasi',
      incomingSrc.indexOf('captureCsatReply(client') < incomingSrc.indexOf('runAutomationRules(client') &&
      incomingSrc.indexOf('captureCsatReply(client') < incomingSrc.indexOf('await args.runWaBots()'));
    check('Wiring resolved→CSAT, lead WA→otomasi, cron follow-up+CSAT expire',
      read('app/api/conversations/[id]/route.ts').includes('maybeSendCsat') &&
      read('lib/wa/manager.ts').includes('LEAD_CREATED_WA') &&
      read('scripts/calendar-reminders.ts').includes('processDueCrmAutomation') &&
      read('scripts/calendar-reminders.ts').includes('expireDueCsatSurveys'));
    check('API laporan/otomasi/segmen berizin benar',
      read('app/api/inbox/report/route.ts').includes("requirePermission('INBOX_VIEW')") &&
      read('app/api/crm/report/route.ts').includes("requirePermission('CRM_VIEW')") &&
      read('app/api/crm/automation-rules/route.ts').includes("requirePermission('SETTINGS_MANAGE')") &&
      read('app/api/campaigns/segments/route.ts').includes("requirePermission('BROADCAST_CREATE')"));
    check('UI laporan/otomasi/CSAT/segmen/widget terhubung',
      read('components/crm/CrmClient.tsx').includes('/crm/laporan') &&
      read('components/inbox/InboxClient.tsx').includes('/inbox/laporan') &&
      read('components/channels/ChannelsClient.tsx').includes('CsatCard') &&
      read('components/broadcast/BroadcastClient.tsx').includes('segmentViewId') &&
      read('app/(dashboard)/dashboard/page.tsx').includes('crmWidget'));
    check('Campaign segmen dievaluasi saat dibuat + saring kelayakan',
      read('app/api/campaigns/route.ts').includes('previewSegment') &&
      read('app/api/campaigns/route.ts').includes('filterEligibleRecipients'));
  } finally {
    for (const org of [ORG, ORG2]) {
      await db.crmAutomationLog.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.crmAutomationRule.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.crmStageEvent.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.savedView.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.notification.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.activity.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.conversation.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.customer.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.leadStage.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.dealStage.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.tag.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.replyTemplate.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.inboxSettings.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.membership.deleteMany({ where: { organizationId: org } }).catch(() => {});
      await db.role.deleteMany({ where: { organizationId: org } }).catch(() => {});
    }
    await db.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    await masterPrisma.$disconnect().catch(() => {});
  }
  console.log(`\nHasil Fase 4 gabungan: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
