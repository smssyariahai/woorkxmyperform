// Eksekusi aturan otomasi inbox (Fase 3 Inbox, 2026-12-11).
//
// URUTAN pesan masuk (lib/inbox/incoming.ts): automation -> BotFlow
// (WA) -> AI Woo -> auto-responder jam kerja -> auto-assign.
// Aturan yang membalas menekan BotFlow/AI/auto-responder untuk pesan
// itu (tidak ada balasan ganda); aturan tanpa balasan tidak menekan.
//
// Keamanan eksekusi:
// - Urutan: priority kecil dulu, lalu createdAt. Balasan pertama
//   menang; assignment pertama menang (aksi sejenis berikutnya
//   dilewati dan dicatat).
// - Anti-loop: aksi aturan tidak pernah menjadi trigger aturan lain
//   (trigger hanya pesan masuk pelanggan / label & status MANUAL).
//   Catatan internal bukan ConversationMessage, tidak pernah memicu.
// - Cooldown per aturan+percakapan + idempotensi eventKey (webhook
//   dobel tidak mengeksekusi ulang kejadian yang sama).
// - Handover manusia: botEnabled=false -> aksi reply dilewati;
//   percakapan sudah beragen -> aksi assign dilewati (tidak merebut).
// - Kegagalan aksi dicatat jujur di InboxAutomationLog dan tidak
//   pernah menggagalkan ingest pesan / request pemicu.
import { ensureTag } from '../crm/tags';
import { isAssignableMember } from '../crm/assignment';
import { mergeMessageMetadata } from './attachment';
import { roundRobinAssign } from './assignment';
import { sendConversationText, type OutboundDeps } from './outbound';
import {
  validateAutomationRule,
  type AutomationAction,
  type AutomationRuleValue,
  type AutomationTrigger,
} from './automation-meta';

export interface AutomationEvent {
  organizationId: string;
  conversationId: string;
  triggerType: AutomationTrigger;
  /** Teks pesan masuk (KEYWORD) / nama label (TAG_ADDED) / status baru. */
  value: string;
  /** Idempotensi: id pesan masuk / penanda kejadian manual unik. */
  eventKey?: string;
  now?: Date;
  deps?: OutboundDeps;
}

export interface AutomationRunResult {
  replied: boolean;
  executedRuleIds: string[];
}

async function log(
  client: any,
  e: AutomationEvent,
  ruleId: string | null,
  status: 'EXECUTED' | 'SKIPPED' | 'FAILED',
  detail: string,
): Promise<void> {
  await client.inboxAutomationLog
    .create({
      data: {
        organizationId: e.organizationId,
        ruleId,
        conversationId: e.conversationId,
        triggerType: e.triggerType,
        status,
        detail: detail.slice(0, 500),
        eventKey: e.eventKey ?? null,
      },
    })
    .catch(() => {});
}

function triggerMatches(rule: any, e: AutomationEvent): boolean {
  if (rule.triggerType !== e.triggerType) return false;
  if (e.triggerType === 'KEYWORD') {
    return e.value.toLowerCase().includes(String(rule.triggerValue).toLowerCase());
  }
  if (e.triggerType === 'TAG_ADDED') {
    return e.value.trim().toLowerCase() === String(rule.triggerValue).trim().toLowerCase();
  }
  return e.value.toUpperCase() === String(rule.triggerValue).toUpperCase();
}

export async function runAutomationRules(
  client: any,
  e: AutomationEvent,
): Promise<AutomationRunResult> {
  const result: AutomationRunResult = { replied: false, executedRuleIds: [] };
  try {
    const rules = await client.inboxAutomationRule.findMany({
      where: { organizationId: e.organizationId, isActive: true, triggerType: e.triggerType },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const matching = rules.filter((r: any) => triggerMatches(r, e));
    if (matching.length === 0) return result;

    const conv = await client.conversation.findFirst({
      where: { id: e.conversationId, organizationId: e.organizationId },
      include: {
        customer: { select: { name: true, phone: true, waLid: true } },
        tags: { include: { tag: true } },
      },
    });
    if (!conv) return result;
    const now = e.now ?? new Date();
    let assignedByRule = false;

    for (const rule of matching) {
      const value = validateAutomationRule(rule);
      if (!value) {
        await log(client, e, rule.id, 'FAILED', `Definisi aturan “${rule.name}” tidak valid.`);
        continue;
      }
      // Kondisi
      if (value.conditionChannel && conv.channelType !== value.conditionChannel) {
        await log(client, e, rule.id, 'SKIPPED', 'Kondisi kanal tidak cocok.');
        continue;
      }
      if (value.conditionStatus && conv.status !== value.conditionStatus) {
        await log(client, e, rule.id, 'SKIPPED', 'Kondisi status tidak cocok.');
        continue;
      }
      if (
        value.conditionTagName &&
        !(conv.tags ?? []).some(
          (t: any) => t.tag.name.toLowerCase() === value.conditionTagName!.toLowerCase(),
        )
      ) {
        await log(client, e, rule.id, 'SKIPPED', 'Kondisi label tidak cocok.');
        continue;
      }
      // Idempotensi kejadian yang sama
      if (e.eventKey) {
        const dup = await client.inboxAutomationLog.findFirst({
          where: { ruleId: rule.id, eventKey: e.eventKey, status: 'EXECUTED' },
          select: { id: true },
        });
        if (dup) {
          await log(client, e, rule.id, 'SKIPPED', 'Kejadian sama sudah dieksekusi (idempoten).');
          continue;
        }
      }
      // Cooldown
      if (value.cooldownMinutes > 0) {
        const last = await client.inboxAutomationLog.findFirst({
          where: { ruleId: rule.id, conversationId: e.conversationId, status: 'EXECUTED' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        if (last && now.getTime() - new Date(last.createdAt).getTime() < value.cooldownMinutes * 60_000) {
          await log(client, e, rule.id, 'SKIPPED', 'Masih dalam jeda (cooldown) aturan.');
          continue;
        }
      }

      const notes: string[] = [];
      let anyExecuted = false;
      let anyFailed = false;
      for (const action of value.actions) {
        try {
          const outcome = await runAction(client, e, conv, rule, action, {
            alreadyReplied: result.replied,
            alreadyAssigned: assignedByRule,
          });
          notes.push(outcome.note);
          if (outcome.executed) anyExecuted = true;
          if (outcome.failed) anyFailed = true;
          if (outcome.replied) result.replied = true;
          if (outcome.assigned) assignedByRule = true;
          // Segarkan keadaan percakapan untuk aksi/aturan berikutnya.
          const fresh = await client.conversation.findFirst({
            where: { id: conv.id },
            select: { status: true, assigneeId: true, assignedTo: true, assignedTeamId: true, botEnabled: true },
          });
          if (fresh) Object.assign(conv, fresh);
        } catch (err) {
          anyFailed = true;
          notes.push(`Aksi ${action.type} gagal: ${(err as Error).message}`.slice(0, 200));
        }
      }
      await log(
        client,
        e,
        rule.id,
        anyFailed && !anyExecuted ? 'FAILED' : anyExecuted ? 'EXECUTED' : 'SKIPPED',
        notes.join('; ') || 'Tidak ada aksi dijalankan.',
      );
      if (anyExecuted) result.executedRuleIds.push(rule.id);
    }
  } catch (err) {
    console.error('[inbox] automation gagal:', (err as Error).message);
  }
  return result;
}

async function runAction(
  client: any,
  e: AutomationEvent,
  conv: any,
  rule: any,
  action: AutomationAction,
  state: { alreadyReplied: boolean; alreadyAssigned: boolean },
): Promise<{ executed: boolean; failed?: boolean; replied?: boolean; assigned?: boolean; note: string }> {
  switch (action.type) {
    case 'assign_agent': {
      if (state.alreadyAssigned) return { executed: false, note: 'Assign dilewati: aturan sebelumnya sudah menugaskan.' };
      if (conv.assigneeId) return { executed: false, note: 'Assign dilewati: percakapan sudah beragen.' };
      const member = await isAssignableMember(client, e.organizationId, action.userId);
      if (!member) return { executed: false, failed: true, note: 'Assign gagal: agen tujuan bukan anggota aktif.' };
      const claimed = await client.conversation.updateMany({
        where: { id: conv.id, organizationId: e.organizationId, assigneeId: null },
        data: { assignedTo: 'TEAM', assigneeId: action.userId, assignmentSource: 'AUTOMATION', status: 'IN_PROGRESS' },
      });
      if (claimed.count === 0) return { executed: false, note: 'Assign dilewati: percakapan sudah beragen.' };
      return { executed: true, assigned: true, note: 'Ditugaskan ke agen oleh aturan.' };
    }
    case 'assign_team': {
      if (state.alreadyAssigned) return { executed: false, note: 'Assign tim dilewati: aturan sebelumnya sudah menugaskan.' };
      if (conv.assigneeId) return { executed: false, note: 'Assign tim dilewati: percakapan sudah beragen.' };
      const team = await client.department.findFirst({
        where: { id: action.teamId, organizationId: e.organizationId, isInboxTeam: true },
        select: { id: true, name: true },
      });
      if (!team) return { executed: false, failed: true, note: 'Assign tim gagal: tim tidak ditemukan.' };
      const rr = await roundRobinAssign(client, {
        organizationId: e.organizationId,
        conversationId: conv.id,
        teamId: team.id,
        source: 'AUTOMATION',
      });
      return rr.assigned
        ? { executed: true, assigned: true, note: `Ditugaskan ke ${rr.name} (tim ${team.name}).` }
        : { executed: true, assigned: true, note: `Masuk antrean tim ${team.name} (belum ada agen tersedia).` };
    }
    case 'add_tag': {
      const tag = await ensureTag(client, e.organizationId, action.tagName);
      await client.conversationTag.createMany({
        data: [{ conversationId: conv.id, tagId: tag.id }],
        skipDuplicates: true,
      });
      return { executed: true, note: `Label “${tag.name}” dipasang.` };
    }
    case 'set_status': {
      const { recordConversationStatus } = await import('./status');
      const transition = await recordConversationStatus(client, {
        organizationId: e.organizationId,
        conversationId: conv.id,
        toStatus: action.status,
        source: 'AUTOMATION',
      });
      if (transition?.changed && action.status === 'RESOLVED') {
        const { maybeSendCsat } = await import('./csat');
        await maybeSendCsat(client, {
          organizationId: e.organizationId,
          conversationId: conv.id,
          deps: e.deps,
        }).catch(() => null);
      }
      return { executed: true, note: `Status diubah ke ${action.status}.` };
    }
    case 'reply': {
      if (state.alreadyReplied) return { executed: false, note: 'Balasan dilewati: sudah dibalas aturan lain.' };
      if (!conv.botEnabled) return { executed: false, note: 'Balasan dilewati: bot dimatikan (handover manusia).' };
      let text = action.text;
      if (action.templateId) {
        const tpl = await client.replyTemplate.findFirst({
          where: { id: action.templateId, organizationId: e.organizationId, isActive: true },
          select: { body: true },
        });
        if (!tpl) return { executed: false, failed: true, note: 'Balasan gagal: template tidak ditemukan/nonaktif.' };
        text = tpl.body;
      }
      const nama = (conv.customer?.name || 'Bapak/Ibu').trim().split(' ')[0] || 'Bapak/Ibu';
      text = text.replace(/\{\{\s*nama\s*\}\}/gi, nama);
      const saved = await client.conversationMessage.create({
        data: {
          conversationId: conv.id,
          senderType: 'WOO',
          body: text,
          metadata: JSON.stringify({ automationRuleId: rule.id }),
        },
      });
      await client.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date() } });
      const res = await sendConversationText(
        client,
        e.organizationId,
        { channelType: conv.channelType, channelAccountId: conv.channelAccountId ?? null, customer: conv.customer },
        text,
        e.deps,
      );
      await client.conversationMessage.update({
        where: { id: saved.id },
        data: {
          metadata: mergeMessageMetadata(saved.metadata, {
            ...(res.sentVia ? { sentVia: res.sentVia } : {}),
            ...(res.ok ? {} : { error: res.error }),
            ...(res.externalMessageId ? { externalMessageId: res.externalMessageId } : {}),
          }),
        },
      });
      try {
        const { publishMessage, publishConversation } = await import('../realtime');
        publishMessage(e.organizationId, {
          id: saved.id,
          conversationId: conv.id,
          senderType: 'WOO',
          sender: { name: 'Woo AI-Agent' },
          body: text,
          createdAt: new Date().toISOString(),
        });
        publishConversation(e.organizationId, conv.id);
      } catch {}
      return res.ok
        ? { executed: true, replied: true, note: 'Balasan otomatis terkirim.' }
        : { executed: true, replied: true, failed: true, note: `Balasan otomatis gagal terkirim: ${res.error}` };
    }
  }
}

// ---------- CRUD (dipakai route API; validasi + isolasi tenant) ----------

export async function listAutomationRules(client: any, organizationId: string): Promise<any[]> {
  return client.inboxAutomationRule.findMany({
    where: { organizationId },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
}

export async function createAutomationRule(
  client: any,
  organizationId: string,
  createdById: string,
  input: unknown,
): Promise<{ ok: true; rule: any } | { ok: false; error: string }> {
  const value: AutomationRuleValue | null = validateAutomationRule(input);
  if (!value) return { ok: false, error: 'Definisi aturan tidak valid.' };
  const refError = await validateActionRefs(client, organizationId, value);
  if (refError) return { ok: false, error: refError };
  const rule = await client.inboxAutomationRule.create({
    data: { organizationId, createdById, ...value, actions: value.actions as any },
  });
  return { ok: true, rule };
}

export async function updateAutomationRule(
  client: any,
  organizationId: string,
  id: string,
  input: unknown,
): Promise<{ ok: true; rule: any } | { ok: false; error: string; notFound?: boolean }> {
  const existing = await client.inboxAutomationRule.findFirst({ where: { id, organizationId } });
  if (!existing) return { ok: false, error: 'Aturan tidak ditemukan.', notFound: true };
  // Toggle saja: { isActive: boolean }
  const raw = (input ?? {}) as Record<string, unknown>;
  if (Object.keys(raw).length === 1 && typeof raw.isActive === 'boolean') {
    const rule = await client.inboxAutomationRule.update({
      where: { id },
      data: { isActive: raw.isActive },
    });
    return { ok: true, rule };
  }
  const value = validateAutomationRule(input);
  if (!value) return { ok: false, error: 'Definisi aturan tidak valid.' };
  const refError = await validateActionRefs(client, organizationId, value);
  if (refError) return { ok: false, error: refError };
  const rule = await client.inboxAutomationRule.update({
    where: { id },
    data: { ...value, actions: value.actions as any },
  });
  return { ok: true, rule };
}

export async function deleteAutomationRule(
  client: any,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const res = await client.inboxAutomationRule.deleteMany({ where: { id, organizationId } });
  return res.count > 0;
}

async function validateActionRefs(
  client: any,
  organizationId: string,
  value: AutomationRuleValue,
): Promise<string | null> {
  for (const a of value.actions) {
    if (a.type === 'assign_agent' && !(await isAssignableMember(client, organizationId, a.userId))) {
      return 'Agen tujuan bukan anggota aktif kantor ini.';
    }
    if (a.type === 'assign_team') {
      const team = await client.department.findFirst({
        where: { id: a.teamId, organizationId, isInboxTeam: true },
        select: { id: true },
      });
      if (!team) return 'Tim tujuan tidak ditemukan.';
    }
    if (a.type === 'reply' && a.templateId) {
      const tpl = await client.replyTemplate.findFirst({
        where: { id: a.templateId, organizationId },
        select: { id: true },
      });
      if (!tpl) return 'Template balasan tidak ditemukan.';
    }
  }
  return null;
}
