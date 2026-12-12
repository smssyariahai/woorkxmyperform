/**
 * Verifikasi Fase 3 Inbox (porting Chatwoot, 2026-12-11) — service-level
 * di DB tenant WOORK.ID staging dengan organizationId uji terisolasi
 * (data asli tidak disentuh; dihapus di finally) + mock AI/Graph/WA.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase3-inbox.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import {
  listEligibleAgents, listInboxTeams, maybeAutoAssign, removeInboxTeam,
  roundRobinAssign, saveInboxTeam,
} from '../lib/inbox/assignment';
import {
  createAutomationRule, deleteAutomationRule, listAutomationRules,
  runAutomationRules, updateAutomationRule,
} from '../lib/inbox/automation';
import { processIncomingMessage } from '../lib/inbox/incoming';
import { maybeChannelAiReply } from '../lib/inbox/ai-channel';
import { assignConversation } from '../lib/inbox/conversations';
import { validateAssignmentSettings } from '../lib/inbox/assignment-meta';
import { validateAutomationRule } from '../lib/inbox/automation-meta';
import { createConversationNote } from '../lib/crm/notes';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-fase3-${stamp}`;
const ORG2 = `uji-fase3b-${stamp}`;
let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const userIds: string[] = [];
  let roleId = '', roleNoInboxId = '', permCreated = false, permId = '';
  const mkUser = async (key: string, name: string, status = 'ACTIVE') => {
    const id = `${key}-${stamp}`;
    await db.user.create({ data: { id, name, email: `${id}@uji.local`, status } });
    userIds.push(id);
    return id;
  };
  const mkConv = async (channelType = 'WHATSAPP', phone = `62812${stamp}`) => {
    const customer = await db.customer.create({
      data: { organizationId: ORG, name: `Pelanggan ${stamp} ${Math.random()}`, phone, source: channelType, stage: 'Baru' },
    });
    return db.conversation.create({
      data: { organizationId: ORG, customerId: customer.id, channelType, status: 'NEW', assignedTo: 'WOO' },
      include: { customer: true },
    });
  };

  try {
    // ---------- Seed agen ----------
    let perm = await db.permission.findFirst({ where: { key: 'INBOX_REPLY' } });
    if (!perm) { perm = await db.permission.create({ data: { key: 'INBOX_REPLY', module: 'Inbox' } }); permCreated = true; }
    permId = perm.id;
    const role = await db.role.create({ data: { organizationId: ORG, name: `AgenUji-${stamp}` } });
    roleId = role.id;
    await db.rolePermission.create({ data: { roleId, permissionId: permId } });
    const roleNo = await db.role.create({ data: { organizationId: ORG, name: `TanpaInbox-${stamp}` } });
    roleNoInboxId = roleNo.id;

    const A = await mkUser('agen-a', 'Agen A');
    const B = await mkUser('agen-b', 'Agen B');
    const C = await mkUser('agen-c', 'Agen C');
    const D = await mkUser('agen-d', 'Agen D Tanpa Izin');
    const E = await mkUser('agen-e', 'Agen E Menolak');
    const F = await mkUser('agen-f', 'Agen F Penuh');
    const G = await mkUser('agen-g', 'Agen G Modul Dicabut');
    const H = await mkUser('agen-h', 'Agen H Nonaktif');
    const I = await mkUser('agen-i', 'Agen I User Nonaktif', 'INACTIVE');
    const member = (userId: string, r = roleId, status = 'ACTIVE') =>
      db.membership.create({ data: { userId, organizationId: ORG, roleId: r, status } });
    for (const u of [A, B, C, E, F, G, I]) await member(u);
    await member(D, roleNoInboxId);
    await member(H, roleId, 'INACTIVE');
    const gMember = await db.membership.findFirst({ where: { organizationId: ORG, userId: G } });
    await db.userModuleAccess.create({ data: { membershipId: gMember.id, moduleKey: 'chat', allowed: false, access: 'NONE' } });
    await db.inboxAgentAvailability.create({ data: { organizationId: ORG, userId: E, accepting: false } });
    await db.inboxAgentAvailability.create({ data: { organizationId: ORG, userId: F, accepting: true, maxActive: 1 } });
    const fConv = await mkConv();
    await db.conversation.update({ where: { id: fConv.id }, data: { assignedTo: 'TEAM', assigneeId: F, status: 'IN_PROGRESS' } });

    // ---------- 1. Eligible + round-robin adil/persisten ----------
    const eligible = await listEligibleAgents(db, ORG, {});
    const eligibleIds = eligible.map((a: any) => a.userId);
    check('Eligible hanya A,B,C (izin/modul/menolak/kapasitas/nonaktif dilewati)',
      JSON.stringify(eligibleIds) === JSON.stringify([A, B, C]), eligibleIds.join(','));

    check('Validasi setting assignment invalid ditolak',
      validateAssignmentSettings({ autoAssignFallback: 'X' }) === null &&
      validateAssignmentSettings({ autoAssignPoolUserIds: [1] }) === null);

    await db.inboxSettings.create({
      data: { organizationId: ORG, schedule: {}, autoAssignEnabled: true, autoAssignPoolUserIds: [A, B, C] },
    });
    const picks: string[] = [];
    for (let i = 0; i < 6; i++) {
      const conv = await mkConv();
      const r = await maybeAutoAssign(db, ORG, conv.id);
      picks.push(r.assigned ? r.userId : `gagal:${r.reason}`);
    }
    check('Round-robin adil bergiliran A,B,C,A,B,C',
      JSON.stringify(picks) === JSON.stringify([A, B, C, A, B, C]), picks.join(','));
    const settingsRow = await db.inboxSettings.findUnique({ where: { organizationId: ORG } });
    check('Kursor round-robin persisten = 6', settingsRow.autoAssignCursor === 6, String(settingsRow.autoAssignCursor));

    const manualConv = await mkConv();
    await db.conversation.update({ where: { id: manualConv.id }, data: { assignedTo: 'TEAM', assigneeId: B, assignmentSource: 'MANUAL', status: 'IN_PROGRESS' } });
    const manualResult = await maybeAutoAssign(db, ORG, manualConv.id);
    const manualAfter = await db.conversation.findUnique({ where: { id: manualConv.id } });
    check('Assignment manual tidak ditimpa round-robin',
      !manualResult.assigned && manualAfter.assigneeId === B);

    // Nonaktif -> tidak assign; tidak ada agen -> fallback
    await db.inboxSettings.update({ where: { organizationId: ORG }, data: { autoAssignEnabled: false } });
    const offConv = await mkConv();
    check('Auto-assign nonaktif tidak menugaskan', !(await maybeAutoAssign(db, ORG, offConv.id)).assigned);
    await db.inboxSettings.update({ where: { organizationId: ORG }, data: { autoAssignEnabled: true, autoAssignPoolUserIds: [E], autoAssignFallback: 'WOO' } });
    const noAgentConv = await mkConv();
    const noAgent = await maybeAutoAssign(db, ORG, noAgentConv.id);
    const noAgentAfter = await db.conversation.findUnique({ where: { id: noAgentConv.id } });
    check('Tidak ada agen + fallback WOO tetap Woo',
      !noAgent.assigned && noAgentAfter.assignedTo === 'WOO' && !noAgentAfter.assigneeId);
    await db.inboxSettings.update({ where: { organizationId: ORG }, data: { autoAssignFallback: 'TEAM' } });
    const queueConv = await mkConv();
    await maybeAutoAssign(db, ORG, queueConv.id);
    const queueAfter = await db.conversation.findUnique({ where: { id: queueConv.id } });
    check('Tidak ada agen + fallback TEAM masuk antrean tim',
      queueAfter.assignedTo === 'TEAM' && !queueAfter.assigneeId);
    await db.inboxSettings.update({ where: { organizationId: ORG }, data: { autoAssignEnabled: false, autoAssignPoolUserIds: [], autoAssignFallback: 'WOO' } });

    // ---------- 2. Tim inbox ----------
    const teamResult = await saveInboxTeam(db, ORG, { name: `CS Uji ${stamp}`, memberUserIds: [A, B] });
    check('Buat tim inbox + anggota', teamResult.ok && teamResult.team.members.length === 2);
    const teamId = teamResult.ok ? teamResult.team.id : '';
    const badMember = await saveInboxTeam(db, ORG, { name: `Tim Jahat ${stamp}`, memberUserIds: [`bukan-anggota-${stamp}`] });
    check('Tim dengan bukan anggota aktif ditolak', !badMember.ok);
    const otherOrgTeam = await saveInboxTeam(db, ORG2, { id: teamId, name: 'Bajak', memberUserIds: [] });
    check('Isolasi tenant: ubah tim kantor lain ditolak', !otherOrgTeam.ok);
    check('Isolasi tenant: daftar tim kantor lain kosong', (await listInboxTeams(db, ORG2)).length === 0);

    const teamConv = await mkConv();
    const assignTeam = await assignConversation(db, {
      organizationId: ORG, conversationId: teamConv.id,
      target: { kind: 'team', teamId }, actorId: A, actorName: 'Agen A',
    });
    check('Assign ke tim round-robin ke anggota + konteks tim tercatat',
      assignTeam.ok && [A, B].includes(assignTeam.conversation.assigneeId) &&
      assignTeam.conversation.assignedTeamId === teamId);

    const emptyTeam = await saveInboxTeam(db, ORG, { name: `Tim Kosong ${stamp}`, memberUserIds: [E] });
    const emptyTeamId = emptyTeam.ok ? emptyTeam.team.id : '';
    const queueTeamConv = await mkConv();
    const assignQueue = await assignConversation(db, {
      organizationId: ORG, conversationId: queueTeamConv.id,
      target: { kind: 'team', teamId: emptyTeamId }, actorId: A, actorName: 'Agen A',
    });
    check('Assign tim tanpa agen tersedia = antrean jujur (tanpa assignee)',
      assignQueue.ok && !assignQueue.conversation.assigneeId &&
      assignQueue.conversation.assignedTeamId === emptyTeamId &&
      assignQueue.systemBody.includes('belum ada agen'));
    // Agen mengambil alih antrean -> assignee individual
    const takeover = await assignConversation(db, {
      organizationId: ORG, conversationId: queueTeamConv.id,
      target: { kind: 'agent', userId: C }, actorId: C, actorName: 'Agen C',
    });
    check('Ambil alih antrean tim mencatat assignee individual',
      takeover.ok && takeover.conversation.assigneeId === C && takeover.conversation.assignmentSource === 'MANUAL');

    const removed = await removeInboxTeam(db, ORG, emptyTeamId);
    const deptAfter = await db.department.findUnique({ where: { id: emptyTeamId } });
    check('Hapus tim inbox hanya lepas tanda, departemen tetap ada',
      removed && !!deptAfter && deptAfter.isInboxTeam === false);

    // ---------- 3. Aturan otomasi ----------
    check('Validasi aturan invalid ditolak',
      validateAutomationRule({ name: 'x', triggerType: 'KEYWORD', triggerValue: 'a', actions: [{ type: 'jahat' }] }) === null &&
      validateAutomationRule({ name: 'x', triggerType: 'STATUS_CHANGED', triggerValue: 'OPEN', actions: [{ type: 'add_tag', tagName: 'y' }] }) === null);

    const waSent: string[] = [];
    const waDeps = { sendWaText: async (_o: string, _t: any, text: string) => { waSent.push(text); return { ok: true, messageId: 'wa-uji' }; } };

    const rule1 = await createAutomationRule(db, ORG, A, {
      name: `Harga ${stamp}`, priority: 1, triggerType: 'KEYWORD', triggerValue: 'harga',
      actions: [
        { type: 'add_tag', tagName: `Prospek-${stamp}` },
        { type: 'assign_team', teamId },
        { type: 'reply', text: 'Halo {{nama}}, harga kami kirim ya.' },
      ],
      cooldownMinutes: 60,
    });
    check('Buat aturan keyword assign+label+balas', rule1.ok);
    const ruleTag = await createAutomationRule(db, ORG, A, {
      name: `LabelProspek ${stamp}`, priority: 2, triggerType: 'TAG_ADDED', triggerValue: `Prospek-${stamp}`,
      actions: [{ type: 'reply', text: 'Balasan dari trigger label.' }], cooldownMinutes: 0,
    });
    check('Buat aturan trigger label', ruleTag.ok);

    const autoConv = await mkConv();
    await db.conversationMessage.create({ data: { conversationId: autoConv.id, senderType: 'CUSTOMER', body: 'Berapa harga?' } });
    const run1 = await runAutomationRules(db, {
      organizationId: ORG, conversationId: autoConv.id, triggerType: 'KEYWORD',
      value: 'Berapa harga?', eventKey: `msg:uji1-${stamp}`, deps: waDeps,
    });
    const autoAfter = await db.conversation.findUnique({ where: { id: autoConv.id }, include: { tags: { include: { tag: true } } } });
    check('Keyword: label terpasang + assign tim + balasan terkirim',
      run1.replied && autoAfter.tags.some((t: any) => t.tag.name === `Prospek-${stamp}`) &&
      [A, B].includes(autoAfter.assigneeId) && waSent.length === 1 && waSent[0].includes('Halo Pelanggan'));
    check('Anti-loop: label dari aksi aturan tidak memicu aturan label',
      waSent.length === 1);
    const logs1 = await db.inboxAutomationLog.findMany({ where: { organizationId: ORG, conversationId: autoConv.id } });
    check('Log eksekusi tercatat EXECUTED', logs1.some((l: any) => l.status === 'EXECUTED'));

    const dup = await runAutomationRules(db, {
      organizationId: ORG, conversationId: autoConv.id, triggerType: 'KEYWORD',
      value: 'Berapa harga?', eventKey: `msg:uji1-${stamp}`, deps: waDeps,
    });
    check('Idempotensi: kejadian sama tidak dieksekusi ulang', !dup.replied && waSent.length === 1);
    const cool = await runAutomationRules(db, {
      organizationId: ORG, conversationId: autoConv.id, triggerType: 'KEYWORD',
      value: 'harga lagi', eventKey: `msg:uji2-${stamp}`, deps: waDeps,
    });
    check('Cooldown: keyword beruntun dilewati', !cool.replied && waSent.length === 1);

    // Trigger label manual + status manual
    const tagConv = await mkConv();
    const tagRun = await runAutomationRules(db, {
      organizationId: ORG, conversationId: tagConv.id, triggerType: 'TAG_ADDED',
      value: `Prospek-${stamp}`, eventKey: `tag:uji-${stamp}`, deps: waDeps,
    });
    check('Trigger label manual membalas', tagRun.replied && waSent.length === 2);

    const ruleStatus = await createAutomationRule(db, ORG, A, {
      name: `Selesai ${stamp}`, triggerType: 'STATUS_CHANGED', triggerValue: 'RESOLVED',
      actions: [{ type: 'add_tag', tagName: `Tuntas-${stamp}` }], cooldownMinutes: 0,
    });
    const statusConv = await mkConv();
    await db.conversation.update({ where: { id: statusConv.id }, data: { status: 'RESOLVED' } });
    await runAutomationRules(db, {
      organizationId: ORG, conversationId: statusConv.id, triggerType: 'STATUS_CHANGED',
      value: 'RESOLVED', eventKey: `status:uji-${stamp}`, deps: waDeps,
    });
    const statusTags = await db.conversationTag.findMany({ where: { conversationId: statusConv.id }, include: { tag: true } });
    check('Trigger status memasang label', ruleStatus.ok && statusTags.some((t: any) => t.tag.name === `Tuntas-${stamp}`));

    // Kondisi kanal + handover + gagal kirim jujur + prioritas balasan
    const ruleFbOnly = await createAutomationRule(db, ORG, A, {
      name: `FB saja ${stamp}`, triggerType: 'KEYWORD', triggerValue: 'promo',
      conditionChannel: 'FACEBOOK', actions: [{ type: 'reply', text: 'Promo FB' }], cooldownMinutes: 0,
    });
    const promoConv = await mkConv('WHATSAPP');
    const promoRun = await runAutomationRules(db, {
      organizationId: ORG, conversationId: promoConv.id, triggerType: 'KEYWORD',
      value: 'promo dong', eventKey: `msg:promo-${stamp}`, deps: waDeps,
    });
    check('Kondisi kanal tidak cocok dilewati', ruleFbOnly.ok && !promoRun.replied);

    const handoverConv = await mkConv();
    await db.conversation.update({ where: { id: handoverConv.id }, data: { botEnabled: false } });
    const handoverRun = await runAutomationRules(db, {
      organizationId: ORG, conversationId: handoverConv.id, triggerType: 'KEYWORD',
      value: 'harga?', eventKey: `msg:ho-${stamp}`, deps: waDeps,
    });
    check('Handover manusia (bot OFF): balasan aturan dilewati', !handoverRun.replied);

    const failDeps = { sendWaText: async () => ({ ok: false, error: 'WA putus uji' }) };
    const failConv = await mkConv();
    const failRun = await runAutomationRules(db, {
      organizationId: ORG, conversationId: failConv.id, triggerType: 'TAG_ADDED',
      value: `Prospek-${stamp}`, eventKey: `tag:gagal-${stamp}`, deps: failDeps,
    });
    const failMsg = await db.conversationMessage.findFirst({
      where: { conversationId: failConv.id, senderType: 'WOO' }, orderBy: { createdAt: 'desc' },
    });
    check('Balasan aturan gagal terkirim jujur di metadata + log',
      failRun.replied && String(failMsg.metadata).includes('WA putus uji') &&
      (await db.inboxAutomationLog.count({ where: { organizationId: ORG, conversationId: failConv.id, detail: { contains: 'gagal' } } })) > 0);

    // CRUD + isolasi aturan
    const ruleId = rule1.ok ? rule1.rule.id : '';
    check('Isolasi tenant: aturan kantor lain kosong', (await listAutomationRules(db, ORG2)).length === 0);
    check('Isolasi tenant: ubah/hapus aturan kantor lain gagal',
      !(await updateAutomationRule(db, ORG2, ruleId, { isActive: false })).ok &&
      !(await deleteAutomationRule(db, ORG2, ruleId)));
    const toggled = await updateAutomationRule(db, ORG, ruleId, { isActive: false });
    check('Toggle aturan nonaktif', toggled.ok && toggled.rule.isActive === false);
    await updateAutomationRule(db, ORG, ruleId, { isActive: true });

    // Catatan internal tidak memicu apa pun
    const noteConv = await mkConv();
    const logBefore = await db.inboxAutomationLog.count({ where: { organizationId: ORG } });
    const msgBefore = await db.conversationMessage.count({ where: { conversationId: noteConv.id } });
    await createConversationNote(db, { organizationId: ORG, conversationId: noteConv.id, authorId: A, body: `harga catatan internal ${stamp}` });
    check('Catatan internal tidak membuat pesan / tidak memicu otomasi',
      (await db.conversationMessage.count({ where: { conversationId: noteConv.id } })) === msgBefore &&
      (await db.inboxAutomationLog.count({ where: { organizationId: ORG } })) === logBefore);

    // ---------- 4. Urutan incoming: automation > BotFlow/AI > auto-responder > auto-assign ----------
    let waBotCalls = 0;
    const orderConv = await mkConv();
    const orderMsg = await db.conversationMessage.create({ data: { conversationId: orderConv.id, senderType: 'CUSTOMER', body: 'harga?' } });
    const orderResult = await processIncomingMessage(db, {
      organizationId: ORG, conversationId: orderConv.id, channelType: 'WHATSAPP',
      text: 'harga?', messageId: orderMsg.id, customerMessageCount: 1,
      runWaBots: async () => { waBotCalls++; return true; }, deps: waDeps,
    });
    check('Urutan: balasan automation menekan BotFlow/AI + auto-responder',
      orderResult.automationReplied && waBotCalls === 0 && !orderResult.autoReplied);

    const botConv = await mkConv();
    const botMsg = await db.conversationMessage.create({ data: { conversationId: botConv.id, senderType: 'CUSTOMER', body: 'halo' } });
    const botResult = await processIncomingMessage(db, {
      organizationId: ORG, conversationId: botConv.id, channelType: 'WHATSAPP',
      text: 'halo', messageId: botMsg.id, customerMessageCount: 1,
      runWaBots: async () => true, deps: waDeps,
    });
    check('Urutan: BotFlow/AI menangani menekan auto-responder',
      botResult.botHandled && !botResult.autoReplied);

    // Auto-responder sambutan + auto-assign sesudahnya
    const allDay = Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map((d) => [d, { enabled: true, start: '00:00', end: '23:59' }]));
    await db.inboxSettings.update({
      where: { organizationId: ORG },
      data: { enabled: true, schedule: allDay, welcomeEnabled: true, welcomeMessage: 'Selamat datang uji', awayEnabled: true, awayMessage: 'Di luar jam uji', autoAssignEnabled: true, autoAssignPoolUserIds: [A, B, C] },
    });
    const welcomeConv = await mkConv();
    const welcomeMsg = await db.conversationMessage.create({ data: { conversationId: welcomeConv.id, senderType: 'CUSTOMER', body: 'halo' } });
    const welcomeResult = await processIncomingMessage(db, {
      organizationId: ORG, conversationId: welcomeConv.id, channelType: 'WHATSAPP',
      text: 'halo', messageId: welcomeMsg.id, customerMessageCount: 1,
      runWaBots: async () => false, deps: waDeps,
    });
    const welcomeAfter = await db.conversation.findUnique({ where: { id: welcomeConv.id } });
    check('Urutan: auto-responder sambutan lalu auto-assign round-robin',
      welcomeResult.autoReplied && welcomeResult.autoAssigned && [A, B, C].includes(welcomeAfter.assigneeId) &&
      welcomeAfter.assignmentSource === 'AUTO');
    await db.inboxSettings.update({ where: { organizationId: ORG }, data: { enabled: false, autoAssignEnabled: false } });

    // ---------- 5. AI Facebook + Instagram (mock) ----------
    await db.botConfig.create({ data: { organizationId: ORG, isEnabled: true, creditBalance: 100000 } });
    const fbChannel = await db.channel.create({ data: { organizationId: ORG, type: 'FACEBOOK', name: 'FB Uji', status: 'CONNECTED' } });
    const fbAccount = await db.channelAccount.create({
      data: { organizationId: ORG, channelId: fbChannel.id, externalId: `page-${stamp}`, status: 'CONNECTED', credentials: JSON.stringify({ pageAccessToken: 'token-rahasia-uji' }), connectedAt: new Date() },
    });
    const igChannel = await db.channel.create({ data: { organizationId: ORG, type: 'INSTAGRAM', name: 'IG Uji', status: 'CONNECTED' } });
    const igAccount = await db.channelAccount.create({
      data: { organizationId: ORG, channelId: igChannel.id, externalId: `ig-${stamp}`, status: 'CONNECTED', credentials: JSON.stringify({ systemUserToken: 'token-ig-rahasia', igId: `ig-${stamp}` }), connectedAt: new Date() },
    });
    let finalizeCount = 0, refundCount = 0, chatCalls = 0;
    const aiDeps: any = {
      getConfig: async () => ({ enabled: true, baseUrl: 'https://uji.local', apiKey: 'x', model: 'model-uji', systemPrompt: 'Kamu Woo.', pricePerReply: 100 }),
      chat: async () => { chatCalls++; return { ok: true, text: 'Jawaban AI uji.' }; },
      reserve: async () => ({ usageId: `usage-${stamp}-${chatCalls}`, balanceAfter: 99900 }),
      finalize: async () => { finalizeCount++; },
      refund: async () => { refundCount++; },
      sendFb: async () => ({ ok: true, messageId: 'mid.uji' }),
      sendIg: async (creds: any) => ({ ok: !!creds.systemUserToken && !!creds.igId, messageId: 'ig.uji' }),
    };
    const mkMetaConv = async (channelType: string, accountId: string) => {
      const conv = await mkConv(channelType, `meta:psid-${stamp}-${Math.random()}`);
      await db.conversation.update({ where: { id: conv.id }, data: { channelAccountId: accountId } });
      return conv;
    };

    await runWithTenant(WOORK_CODE, async () => {
      const fbOff = await mkMetaConv('FACEBOOK', fbAccount.id);
      const offResult = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: fbOff.id, text: 'halo', idempotencyKey: `uji-off-${stamp}`, deps: aiDeps,
      });
      check('AI FB default MATI (opt-in eksplisit)', !offResult.handled && offResult.reason === 'channel-ai-off');

      await db.inboxSettings.update({ where: { organizationId: ORG }, data: { aiFacebookEnabled: true, aiInstagramEnabled: true } });
      const fbConv = await mkMetaConv('FACEBOOK', fbAccount.id);
      const fbResult = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: fbConv.id, text: 'info produk?', idempotencyKey: `uji-fb-${stamp}`, deps: aiDeps,
      });
      const fbMsg = await db.conversationMessage.findFirst({ where: { conversationId: fbConv.id, senderType: 'WOO' } });
      check('AI FB mock sukses: terkirim via outbound + metadata AI + finalisasi',
        fbResult.handled && fbResult.kind === 'replied' && finalizeCount === 1 &&
        String(fbMsg.metadata).includes('"aiBot":true') && String(fbMsg.metadata).includes('facebook') &&
        !String(fbMsg.metadata).includes('token-rahasia'));

      const fbFailConv = await mkMetaConv('FACEBOOK', fbAccount.id);
      const fbFail = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: fbFailConv.id, text: 'info?', idempotencyKey: `uji-fbfail-${stamp}`,
        deps: { ...aiDeps, sendFb: async () => ({ ok: false, error: '(#10) App Review uji' }) },
      });
      const fbFailMsg = await db.conversationMessage.findFirst({ where: { conversationId: fbFailConv.id, senderType: 'WOO' } });
      check('AI FB gagal kirim jujur + kredit refund',
        fbFail.handled && fbFail.kind === 'send-failed' && refundCount === 1 &&
        String(fbFailMsg.metadata).includes('App Review'));

      const escConv = await mkMetaConv('FACEBOOK', fbAccount.id);
      const chatBefore = chatCalls;
      const esc = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: escConv.id, text: 'saya mau bicara dengan admin manusia', idempotencyKey: `uji-esc-${stamp}`, deps: aiDeps,
      });
      const escAfter = await db.conversation.findUnique({ where: { id: escConv.id } });
      check('Eskalasi AI ke manusia: antrean tim + status NEW, tanpa panggilan AI',
        esc.handled && esc.kind === 'escalated' && chatCalls === chatBefore &&
        escAfter.assignedTo === 'TEAM' && !escAfter.assigneeId && escAfter.status === 'NEW');

      const manualFb = await mkMetaConv('FACEBOOK', fbAccount.id);
      await db.conversation.update({ where: { id: manualFb.id }, data: { assignedTo: 'TEAM', assigneeId: A, assignmentSource: 'MANUAL' } });
      const manualAi = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: manualFb.id, text: 'halo', idempotencyKey: `uji-manual-${stamp}`, deps: aiDeps,
      });
      check('AI FB diam saat dipegang manusia (manual)', !manualAi.handled && manualAi.reason === 'assigned-to-agent');

      const igConv = await mkMetaConv('INSTAGRAM', igAccount.id);
      const igResult = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: igConv.id, text: 'halo ig', idempotencyKey: `uji-ig-${stamp}`, deps: aiDeps,
      });
      const igMsg = await db.conversationMessage.findFirst({ where: { conversationId: igConv.id, senderType: 'WOO' } });
      check('AI IG mock jalur kode (kredensial Unified diteruskan, sentVia instagram)',
        igResult.handled && igResult.kind === 'replied' && String(igMsg.metadata).includes('instagram') &&
        !String(igMsg.metadata).includes('token-ig'));

      // Di luar jam kerja: AI diam (auto-responder away yang menjawab)
      const closed = Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map((d) => [d, { enabled: false, start: '08:00', end: '17:00' }]));
      await db.inboxSettings.update({ where: { organizationId: ORG }, data: { enabled: true, schedule: closed } });
      const nightConv = await mkMetaConv('FACEBOOK', fbAccount.id);
      const night = await maybeChannelAiReply(db, {
        organizationId: ORG, conversationId: nightConv.id, text: 'halo malam', idempotencyKey: `uji-night-${stamp}`, deps: aiDeps,
      });
      check('AI FB diam di luar jam kerja', !night.handled && night.reason === 'outside-business-hours');
      await db.inboxSettings.update({ where: { organizationId: ORG }, data: { enabled: false } });
    });

    // ---------- 6. Asersi sumber wiring ----------
    const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
    check('Wiring WA + Meta memakai orkestrasi incoming',
      read('lib/wa/manager.ts').includes('processIncomingMessage') &&
      read('app/api/webhooks/meta/route.ts').includes('processIncomingMessage'));
    check('Wiring trigger label/status manual + assign tim',
      read('app/api/conversations/[id]/tags/route.ts').includes('TAG_ADDED') &&
      read('app/api/conversations/[id]/route.ts').includes('STATUS_CHANGED') &&
      read('app/api/conversations/[id]/assign/route.ts').includes('teamId'));
    check('Catatan internal tidak masuk jalur otomasi/kirim',
      !read('app/api/conversations/[id]/notes/route.ts').includes('automation') &&
      !read('app/api/conversations/[id]/notes/route.ts').includes('processIncomingMessage'));
    check('UI kartu assignment + aturan di Saluran, menu ⋮',
      read('components/channels/ChannelsClient.tsx').includes('AssignmentCard') &&
      read('components/channels/ChannelsClient.tsx').includes('AutomationRulesCard') &&
      read('components/channels/AutomationRulesCard.tsx').includes('ActionMenu'));
    check('API setting/tim/aturan berizin SETTINGS_MANAGE',
      read('app/api/inbox/assignment-settings/route.ts').includes("requirePermission('SETTINGS_MANAGE')") &&
      read('app/api/inbox/teams/route.ts').includes("requirePermission('SETTINGS_MANAGE')") &&
      read('app/api/inbox/automation-rules/route.ts').includes("requirePermission('SETTINGS_MANAGE')"));
  } finally {
    // Cleanup data uji
    const convs = await db.conversation.findMany({ where: { organizationId: ORG }, select: { id: true, customerId: true } });
    await db.inboxAutomationLog.deleteMany({ where: { organizationId: { in: [ORG, ORG2] } } }).catch(() => {});
    await db.inboxAutomationRule.deleteMany({ where: { organizationId: { in: [ORG, ORG2] } } }).catch(() => {});
    await db.note.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.conversation.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.customer.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.tag.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.channelAccount.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.channel.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.inboxAgentAvailability.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.inboxSettings.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.botConfig.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    const memberships = await db.membership.findMany({ where: { organizationId: ORG }, select: { id: true } });
    await db.userModuleAccess.deleteMany({ where: { membershipId: { in: memberships.map((m: any) => m.id) } } }).catch(() => {});
    await db.membership.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.department.deleteMany({ where: { organizationId: { in: [ORG, ORG2] } } }).catch(() => {});
    if (roleId) await db.rolePermission.deleteMany({ where: { roleId } }).catch(() => {});
    await db.role.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    if (permCreated && permId) await db.permission.deleteMany({ where: { id: permId } }).catch(() => {});
    await db.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    await masterPrisma.$disconnect().catch(() => {});
  }
  console.log(`\nHasil Fase 3 Inbox: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
