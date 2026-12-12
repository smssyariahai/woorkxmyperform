// Otomasi CRM Fase 4 — validasi MURNI (client-safe).
// Trigger: LEAD_CREATED_WA (pelanggan/lead baru dari WhatsApp) |
// STAGE_CHANGED (stage lead/pelanggan berubah) | FOLLOWUP_DUE
// (follow-up jatuh tempo, diproses cron calendar-reminders).
// Kondisi opsional: stage, ownerId ('none' = tanpa pemilik), tagName,
// source (contains), minDealValue (ada deal OPEN >= nilai).
// Aksi: assign_owner | notify (user/tim) | send_template (ReplyTemplate
// via WhatsApp, {{nama}}) | create_followup.
// Anti-loop: eventKey idempoten per kejadian, cooldown per
// aturan+pelanggan, kedalaman otomasi maks 1 (aksi aturan tidak
// memicu aturan lain; follow-up hasil aturan ditandai dan tidak
// memicu aksi create_followup berantai tanpa batas).
import { CUSTOMER_STAGE_FILTER_VALUES, LEAD_STAGE_NAMES } from './pipeline';

export const CRM_AUTOMATION_TRIGGERS = [
  'LEAD_CREATED_WA',
  'STAGE_CHANGED',
  'FOLLOWUP_DUE',
] as const;
export type CrmAutomationTrigger = (typeof CRM_AUTOMATION_TRIGGERS)[number];

export const CRM_TRIGGER_LABEL: Record<string, string> = {
  LEAD_CREATED_WA: 'Lead baru dari WhatsApp',
  STAGE_CHANGED: 'Stage berubah',
  FOLLOWUP_DUE: 'Follow-up jatuh tempo',
};

export interface CrmAutomationConditions {
  stage?: string;
  ownerId?: string;
  tagName?: string;
  source?: string;
  minDealValue?: number;
}

export type CrmAutomationAction =
  | { type: 'assign_owner'; userId: string }
  | { type: 'notify'; userId?: string; teamId?: string; message?: string }
  | { type: 'send_template'; templateId: string }
  | { type: 'create_followup'; days: number; notes?: string; assignedToId?: string };

export interface CrmAutomationRuleValue {
  name: string;
  isActive: boolean;
  priority: number;
  triggerType: CrmAutomationTrigger;
  conditions: CrmAutomationConditions;
  actions: CrmAutomationAction[];
  cooldownMinutes: number;
}

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

export function validateCrmConditions(input: unknown): CrmAutomationConditions | null {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  const allowed = new Set(['stage', 'ownerId', 'tagName', 'source', 'minDealValue']);
  for (const k of Object.keys(r)) if (!allowed.has(k)) return null;
  const out: CrmAutomationConditions = {};
  if (r.stage !== undefined && r.stage !== null && r.stage !== '') {
    const stage = str(r.stage, 60);
    if (!stage) return null;
    const known = [...CUSTOMER_STAGE_FILTER_VALUES, ...LEAD_STAGE_NAMES];
    if (!known.includes(stage)) return null;
    out.stage = stage;
  }
  if (r.ownerId !== undefined && r.ownerId !== null && r.ownerId !== '') {
    const ownerId = str(r.ownerId, 100);
    if (!ownerId || (ownerId !== 'none' && !ID_RE.test(ownerId))) return null;
    out.ownerId = ownerId;
  }
  if (r.tagName !== undefined && r.tagName !== null && r.tagName !== '') {
    const tagName = str(r.tagName, 60);
    if (!tagName) return null;
    out.tagName = tagName;
  }
  if (r.source !== undefined && r.source !== null && r.source !== '') {
    const source = str(r.source, 100);
    if (!source) return null;
    out.source = source;
  }
  if (r.minDealValue !== undefined && r.minDealValue !== null && r.minDealValue !== '') {
    const v = Number(r.minDealValue);
    if (!Number.isFinite(v) || v < 0 || v > 1e15) return null;
    out.minDealValue = v;
  }
  return out;
}

function validateAction(raw: unknown): CrmAutomationAction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'assign_owner': {
      const userId = str(r.userId, 100);
      return userId && ID_RE.test(userId) ? { type: 'assign_owner', userId } : null;
    }
    case 'notify': {
      const userId = r.userId ? str(r.userId, 100) : undefined;
      const teamId = r.teamId ? str(r.teamId, 100) : undefined;
      if (r.userId && !userId) return null;
      if (r.teamId && !teamId) return null;
      if (!userId && !teamId) return null;
      const message = r.message ? str(r.message, 500) : undefined;
      if (r.message && !message) return null;
      return { type: 'notify', userId: userId ?? undefined, teamId: teamId ?? undefined, message: message ?? undefined };
    }
    case 'send_template': {
      const templateId = str(r.templateId, 100);
      return templateId && ID_RE.test(templateId) ? { type: 'send_template', templateId } : null;
    }
    case 'create_followup': {
      const days = Number(r.days ?? 1);
      if (!Number.isInteger(days) || days < 0 || days > 365) return null;
      const notes = r.notes ? str(r.notes, 500) : undefined;
      if (r.notes && !notes) return null;
      const assignedToId = r.assignedToId ? str(r.assignedToId, 100) : undefined;
      if (r.assignedToId && !assignedToId) return null;
      return { type: 'create_followup', days, notes: notes ?? undefined, assignedToId: assignedToId ?? undefined };
    }
    default:
      return null;
  }
}

export function validateCrmAutomationRule(input: unknown): CrmAutomationRuleValue | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  const name = str(r.name, 100);
  if (!name) return null;
  const isActive = r.isActive === undefined ? true : r.isActive;
  if (typeof isActive !== 'boolean') return null;
  const priority = r.priority === undefined ? 0 : Number(r.priority);
  if (!Number.isInteger(priority) || priority < 0 || priority > 999) return null;
  if (!(CRM_AUTOMATION_TRIGGERS as readonly string[]).includes(r.triggerType as string)) return null;
  const conditions = validateCrmConditions(r.conditions);
  if (!conditions) return null;
  if (!Array.isArray(r.actions) || r.actions.length === 0 || r.actions.length > 5) return null;
  const actions: CrmAutomationAction[] = [];
  for (const a of r.actions) {
    const v = validateAction(a);
    if (!v) return null;
    actions.push(v);
  }
  const cooldownMinutes = r.cooldownMinutes === undefined ? 1440 : Number(r.cooldownMinutes);
  if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0 || cooldownMinutes > 43200) return null;
  return {
    name,
    isActive,
    priority,
    triggerType: r.triggerType as CrmAutomationTrigger,
    conditions,
    actions,
    cooldownMinutes,
  };
}

export function describeCrmAction(a: CrmAutomationAction): string {
  switch (a.type) {
    case 'assign_owner': return 'Tugaskan pemilik';
    case 'notify': return a.teamId ? 'Notifikasi tim' : 'Notifikasi pengguna';
    case 'send_template': return 'Kirim template WhatsApp';
    case 'create_followup': return `Buat follow-up +${a.days} hari`;
  }
}
