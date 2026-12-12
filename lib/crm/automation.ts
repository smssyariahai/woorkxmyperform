// Eksekusi otomasi CRM Fase 4 + CRUD aturan + log.
// Kegagalan aturan TIDAK menggagalkan operasi utama: pemanggil
// membungkus runCrmAutomationRules dengan catch, dan fungsi ini
// sendiri mencatat FAILED per aturan lalu lanjut ke aturan berikut.
import {
  validateCrmAutomationRule,
  type CrmAutomationAction,
  type CrmAutomationConditions,
  type CrmAutomationRuleValue,
  type CrmAutomationTrigger,
} from './automation-meta';
import { isAssignableMember } from './assignment';
import { isValidWaPhone } from '../inbox/csat';
import { refreshCustomerNextFollowUp } from './followups';
import type { OutboundDeps } from '../inbox/outbound';

export const AUTOMATION_FOLLOWUP_MARKER = '[Otomasi CRM]';

export function toCrmRuleDto(row: any) {
  return {
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    priority: row.priority,
    triggerType: row.triggerType,
    conditions: row.conditions ?? {},
    actions: row.actions ?? [],
    cooldownMinutes: row.cooldownMinutes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listCrmAutomationRules(client: any, organizationId: string) {
  const rows = await client.crmAutomationRule.findMany({
    where: { organizationId },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toCrmRuleDto);
}

export type CrmRuleResult =
  | { ok: true; rule: ReturnType<typeof toCrmRuleDto> }
  | { ok: false; error: 'NOT_FOUND' | 'INVALID' };

export async function createCrmAutomationRule(
  client: any,
  args: { organizationId: string; createdById: string; input: unknown },
): Promise<CrmRuleResult> {
  const value = validateCrmAutomationRule(args.input);
  if (!value) return { ok: false, error: 'INVALID' };
  const row = await client.crmAutomationRule.create({
    data: { organizationId: args.organizationId, createdById: args.createdById, ...value },
  });
  return { ok: true, rule: toCrmRuleDto(row) };
}

export async function updateCrmAutomationRule(
  client: any,
  args: { organizationId: string; id: string; input: unknown },
): Promise<CrmRuleResult> {
  const existing = await client.crmAutomationRule.findFirst({
    where: { id: args.id, organizationId: args.organizationId },
  });
  if (!existing) return { ok: false, error: 'NOT_FOUND' };
  // Toggle cepat: { isActive } saja.
  const raw = (args.input ?? {}) as Record<string, unknown>;
  if (Object.keys(raw).length === 1 && typeof raw.isActive === 'boolean') {
    const row = await client.crmAutomationRule.update({
      where: { id: existing.id },
      data: { isActive: raw.isActive },
    });
    return { ok: true, rule: toCrmRuleDto(row) };
  }
  const value = validateCrmAutomationRule(args.input);
  if (!value) return { ok: false, error: 'INVALID' };
  const row = await client.crmAutomationRule.update({
    where: { id: existing.id },
    data: value,
  });
  return { ok: true, rule: toCrmRuleDto(row) };
}

export async function deleteCrmAutomationRule(
  client: any,
  args: { organizationId: string; id: string },
): Promise<{ ok: boolean }> {
  const existing = await client.crmAutomationRule.findFirst({
    where: { id: args.id, organizationId: args.organizationId },
    select: { id: true },
  });
  if (!existing) return { ok: false };
  await client.crmAutomationRule.delete({ where: { id: existing.id } });
  return { ok: true };
}

export async function listCrmAutomationLogs(
  client: any,
  organizationId: string,
  take = 100,
) {
  const rows = await client.crmAutomationLog.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(take, 1), 200),
  });
  const ruleIds = [...new Set(rows.map((r: any) => r.ruleId).filter(Boolean))];
  const customerIds = [...new Set(rows.map((r: any) => r.customerId).filter(Boolean))];
  const [rules, customers] = await Promise.all([
    ruleIds.length
      ? client.crmAutomationRule.findMany({
          where: { id: { in: ruleIds }, organizationId },
          select: { id: true, name: true },
        })
      : [],
    customerIds.length
      ? client.customer.findMany({
          where: { id: { in: customerIds }, organizationId },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const ruleName = new Map(rules.map((r: any) => [r.id, r.name]));
  const customerName = new Map(customers.map((c: any) => [c.id, c.name]));
  return rows.map((r: any) => ({
    ...r,
    ruleName: r.ruleId ? ruleName.get(r.ruleId) ?? 'Aturan terhapus' : null,
    customerName: r.customerId ? customerName.get(r.customerId) ?? null : null,
  }));
}

async function conditionsMatch(
  client: any,
  organizationId: string,
  customer: any,
  conditions: CrmAutomationConditions,
  contextStage?: string | null,
): Promise<boolean> {
  if (conditions.stage) {
    const leadStageName = customer.lead?.stage?.name ?? null;
    const stages = [customer.stage, leadStageName, contextStage].filter(Boolean);
    if (!stages.includes(conditions.stage)) return false;
  }
  if (conditions.ownerId) {
    const owner = customer.ownerId ?? customer.lead?.ownerId ?? null;
    if (conditions.ownerId === 'none' ? owner !== null : owner !== conditions.ownerId) return false;
  }
  if (conditions.tagName) {
    const names = (customer.tags ?? []).map((t: any) => t.tag?.name?.toLowerCase());
    if (!names.includes(conditions.tagName.toLowerCase())) return false;
  }
  if (conditions.source) {
    if (!(customer.source ?? '').toLowerCase().includes(conditions.source.toLowerCase())) return false;
  }
  if (conditions.minDealValue !== undefined) {
    const deal = await client.deal.findFirst({
      where: {
        organizationId,
        customerId: customer.id,
        status: 'OPEN',
        value: { gte: conditions.minDealValue },
      },
      select: { id: true },
    });
    if (!deal) return false;
  }
  return true;
}

async function executeAction(
  client: any,
  args: {
    organizationId: string;
    customer: any;
    action: CrmAutomationAction;
    ruleName: string;
    deps?: OutboundDeps;
    now: Date;
    followUpFromAutomation: boolean;
  },
): Promise<string> {
  const { organizationId, customer, action, now } = args;
  switch (action.type) {
    case 'assign_owner': {
      const member = await isAssignableMember(client, organizationId, action.userId);
      if (!member) throw new Error('Pemilik tujuan bukan anggota aktif kantor.');
      await client.customer.update({ where: { id: customer.id }, data: { ownerId: action.userId } });
      if (customer.lead?.id) {
        await client.lead.update({ where: { id: customer.lead.id }, data: { ownerId: action.userId } });
      }
      customer.ownerId = action.userId;
      return 'pemilik ditugaskan';
    }
    case 'notify': {
      let userIds: string[] = [];
      if (action.userId) {
        if (!(await isAssignableMember(client, organizationId, action.userId))) {
          throw new Error('Penerima notifikasi bukan anggota aktif kantor.');
        }
        userIds = [action.userId];
      } else if (action.teamId) {
        const dept = await client.department.findFirst({
          where: { id: action.teamId, organizationId },
          select: { id: true },
        });
        if (!dept) throw new Error('Tim tujuan tidak ditemukan di kantor ini.');
        const members = await client.membership.findMany({
          where: { organizationId, departmentId: action.teamId, status: 'ACTIVE' },
          select: { userId: true },
          take: 100,
        });
        userIds = members.map((m: any) => m.userId);
        if (userIds.length === 0) throw new Error('Tim tujuan tidak punya anggota aktif.');
      }
      const body =
        action.message?.replace(/\{\{\s*nama\s*\}\}/gi, customer.name) ??
        `Otomasi CRM “${args.ruleName}” berjalan untuk ${customer.name}.`;
      for (const userId of userIds) {
        await client.notification.create({
          data: {
            organizationId,
            userId,
            type: 'CRM_AUTOMATION',
            title: `Otomasi CRM: ${args.ruleName}`,
            body,
          },
        });
      }
      return `notifikasi ke ${userIds.length} pengguna`;
    }
    case 'send_template': {
      const template = await client.replyTemplate.findFirst({
        where: { id: action.templateId, organizationId, isActive: true },
      });
      if (!template) throw new Error('Template tidak ditemukan / nonaktif.');
      if (customer.waOptOut) throw new Error('Pelanggan opt-out WhatsApp.');
      if (!isValidWaPhone(customer.phone)) throw new Error('Nomor WhatsApp pelanggan tidak valid.');
      const text = template.body.replace(
        /\{\{\s*nama\s*\}\}/gi,
        (customer.name || 'Bapak/Ibu').trim() || 'Bapak/Ibu',
      );
      const send =
        args.deps?.sendWaText ??
        (async (orgId: string, to: any, body: string) => {
          const { sendText } = await import('../wa/manager');
          return sendText(orgId, to, body);
        });
      const res = await send(
        organizationId,
        { phone: customer.phone, waLid: customer.waLid ?? null },
        text,
      ).catch((e: any) => ({ ok: false, error: e?.message }));
      // Jejak thread bila percakapan WA ada (status kirim jujur).
      const conv = await client.conversation.findFirst({
        where: { organizationId, customerId: customer.id, channelType: 'WHATSAPP' },
        orderBy: { lastMessageAt: 'desc' },
        select: { id: true },
      });
      if (conv) {
        await client.conversationMessage.create({
          data: {
            conversationId: conv.id,
            senderType: 'WOO',
            body: text.slice(0, 4000),
            metadata: JSON.stringify({
              crmAutomation: true,
              templateId: template.id,
              sentVia: res.ok ? 'whatsapp' : 'whatsapp_failed',
              ...(res.ok ? {} : { error: res.error ?? 'Gagal mengirim template.' }),
            }),
            createdAt: now,
          },
        });
        await client.conversation.update({
          where: { id: conv.id },
          data: { lastMessageAt: now },
        });
      }
      if (!res.ok) throw new Error(res.error ?? 'Gagal mengirim template WhatsApp.');
      return 'template WhatsApp terkirim';
    }
    case 'create_followup': {
      if (args.followUpFromAutomation) {
        throw new Error('Follow-up hasil otomasi tidak membuat follow-up berantai.');
      }
      const assignedToId = action.assignedToId ?? customer.ownerId ?? null;
      if (assignedToId && !(await isAssignableMember(client, organizationId, assignedToId))) {
        throw new Error('Penanggung jawab follow-up bukan anggota aktif kantor.');
      }
      const fu = await client.followUp.create({
        data: {
          organizationId,
          customerId: customer.id,
          assignedToId,
          scheduledAt: new Date(now.getTime() + action.days * 86_400_000),
          notes: `${AUTOMATION_FOLLOWUP_MARKER} ${action.notes ?? args.ruleName}`.slice(0, 500),
        },
      });
      await refreshCustomerNextFollowUp(client, customer.id).catch(() => null);
      return `follow-up dibuat (${fu.id})`;
    }
  }
}

export interface CrmAutomationRunResult {
  executedRuleIds: string[];
  skippedRuleIds: string[];
  failedRuleIds: string[];
}

/**
 * Jalankan aturan aktif untuk satu kejadian. eventKey wajib unik per
 * kejadian (mis. `lead-wa:<customerId>`, `stage:<leadId>:<stage>:<ts>`,
 * `followup-due:<followUpId>`) — pemanggilan ulang kejadian yang sama
 * tidak mengeksekusi ulang.
 */
export async function runCrmAutomationRules(
  client: any,
  args: {
    organizationId: string;
    triggerType: CrmAutomationTrigger;
    customerId: string;
    eventKey: string;
    /** Stage tujuan (trigger STAGE_CHANGED) untuk kondisi stage. */
    contextStage?: string | null;
    /** true bila follow-up pemicu dibuat otomasi (anti-rantai). */
    followUpFromAutomation?: boolean;
    /** Kedalaman otomasi pemanggil; >=1 ditolak (anti-loop). */
    depth?: number;
    deps?: OutboundDeps;
    now?: Date;
  },
): Promise<CrmAutomationRunResult> {
  const out: CrmAutomationRunResult = { executedRuleIds: [], skippedRuleIds: [], failedRuleIds: [] };
  if (!client.crmAutomationRule || (args.depth ?? 0) >= 1) return out;
  const now = args.now ?? new Date();
  const rules = await client.crmAutomationRule.findMany({
    where: { organizationId: args.organizationId, isActive: true, triggerType: args.triggerType },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });
  if (rules.length === 0) return out;
  const customer = await client.customer.findFirst({
    where: { id: args.customerId, organizationId: args.organizationId },
    include: {
      tags: { include: { tag: true } },
      lead: { include: { stage: true } },
    },
  });
  if (!customer) return out;

  for (const rule of rules) {
    const log = async (status: string, detail: string) => {
      await client.crmAutomationLog
        .create({
          data: {
            organizationId: args.organizationId,
            ruleId: rule.id,
            customerId: customer.id,
            triggerType: args.triggerType,
            status,
            detail: detail.slice(0, 1000),
            eventKey: args.eventKey,
            createdAt: now,
          },
        })
        .catch(() => null);
    };
    try {
      const conditions = (rule.conditions ?? {}) as CrmAutomationConditions;
      if (!(await conditionsMatch(client, args.organizationId, customer, conditions, args.contextStage))) {
        continue; // kondisi tidak cocok bukan skip yang perlu dilog per kejadian
      }
      const duplicate = await client.crmAutomationLog.findFirst({
        where: { ruleId: rule.id, eventKey: args.eventKey },
        select: { id: true },
      });
      if (duplicate) {
        out.skippedRuleIds.push(rule.id);
        continue;
      }
      if (rule.cooldownMinutes > 0) {
        const since = new Date(now.getTime() - rule.cooldownMinutes * 60_000);
        const recent = await client.crmAutomationLog.findFirst({
          where: {
            ruleId: rule.id,
            customerId: customer.id,
            status: 'EXECUTED',
            createdAt: { gte: since },
          },
          select: { id: true },
        });
        if (recent) {
          await log('SKIPPED', `Cooldown ${rule.cooldownMinutes} menit masih berlaku.`);
          out.skippedRuleIds.push(rule.id);
          continue;
        }
      }
      const actions = (rule.actions ?? []) as CrmAutomationAction[];
      const details: string[] = [];
      let failed: string | null = null;
      for (const action of actions) {
        try {
          details.push(
            await executeAction(client, {
              organizationId: args.organizationId,
              customer,
              action,
              ruleName: rule.name,
              deps: args.deps,
              now,
              followUpFromAutomation: !!args.followUpFromAutomation,
            }),
          );
        } catch (e: any) {
          failed = e?.message ?? 'Aksi gagal.';
          details.push(`gagal: ${failed}`);
          break;
        }
      }
      if (failed) {
        await log('FAILED', details.join('; '));
        out.failedRuleIds.push(rule.id);
      } else {
        await log('EXECUTED', details.join('; ') || 'tanpa aksi');
        out.executedRuleIds.push(rule.id);
      }
    } catch (e: any) {
      await log('FAILED', e?.message ?? 'Eksekusi gagal.');
      out.failedRuleIds.push(rule.id);
    }
  }
  return out;
}

/**
 * Trigger FOLLOWUP_DUE untuk cron calendar-reminders: follow-up PENDING
 * jatuh tempo yang belum pernah memicu otomasi (eventKey per follow-up).
 * Batas batch agar cron ringan; idempoten lewat eventKey.
 */
export async function processDueCrmAutomation(
  client: any,
  now: Date = new Date(),
  opts?: { take?: number; deps?: OutboundDeps },
): Promise<{ due: number; executed: number }> {
  if (!client.crmAutomationRule) return { due: 0, executed: 0 };
  const active = await client.crmAutomationRule.count({
    where: { isActive: true, triggerType: 'FOLLOWUP_DUE' },
  }).catch(() => 0);
  if (!active) return { due: 0, executed: 0 };
  const rows = await client.followUp.findMany({
    where: { status: 'PENDING', scheduledAt: { lte: now } },
    orderBy: { scheduledAt: 'asc' },
    take: opts?.take ?? 100,
    select: { id: true, organizationId: true, customerId: true, notes: true },
  });
  let executed = 0;
  for (const fu of rows) {
    const res = await runCrmAutomationRules(client, {
      organizationId: fu.organizationId,
      triggerType: 'FOLLOWUP_DUE',
      customerId: fu.customerId,
      eventKey: `followup-due:${fu.id}`,
      followUpFromAutomation: (fu.notes ?? '').startsWith(AUTOMATION_FOLLOWUP_MARKER),
      deps: opts?.deps,
      now,
    }).catch(() => ({ executedRuleIds: [] as string[] }));
    executed += res.executedRuleIds.length;
  }
  return { due: rows.length, executed };
}
