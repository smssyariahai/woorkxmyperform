// Aturan otomasi inbox (Fase 3 Inbox, 2026-12-11) — validasi MURNI
// (client-safe). Trigger: KEYWORD (kata/frasa pada pesan masuk
// pelanggan) | TAG_ADDED (label dipasang manual) | STATUS_CHANGED
// (status diubah manual). Kondisi opsional: kanal/status/label.
// Aksi: assign_agent | assign_team | add_tag | set_status | reply
// (teks/template; {{nama}} diganti nama depan pelanggan).
//
// Anti-loop: aksi aturan (label/status/balasan) TIDAK memicu aturan
// lain — hanya kejadian eksternal/manual yang menjadi trigger, plus
// cooldown per aturan+percakapan dan idempotensi per kejadian.
// Eksekusi server: lib/inbox/automation.ts.

export const AUTOMATION_TRIGGERS = ['KEYWORD', 'TAG_ADDED', 'STATUS_CHANGED'] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_CHANNELS = ['WHATSAPP', 'FACEBOOK', 'INSTAGRAM', 'WEBSITE'] as const;
export const AUTOMATION_STATUSES = ['NEW', 'IN_PROGRESS', 'RESOLVED'] as const;

export type AutomationAction =
  | { type: 'assign_agent'; userId: string }
  | { type: 'assign_team'; teamId: string }
  | { type: 'add_tag'; tagName: string }
  | { type: 'set_status'; status: string }
  | { type: 'reply'; text: string; templateId?: string | null };

export interface AutomationRuleValue {
  name: string;
  isActive: boolean;
  priority: number;
  triggerType: AutomationTrigger;
  triggerValue: string;
  conditionChannel: string | null;
  conditionStatus: string | null;
  conditionTagName: string | null;
  actions: AutomationAction[];
  cooldownMinutes: number;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

function validateAction(raw: unknown): AutomationAction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'assign_agent': {
      const userId = str(r.userId, 100);
      return userId ? { type: 'assign_agent', userId } : null;
    }
    case 'assign_team': {
      const teamId = str(r.teamId, 100);
      return teamId ? { type: 'assign_team', teamId } : null;
    }
    case 'add_tag': {
      const tagName = str(r.tagName, 60);
      return tagName ? { type: 'add_tag', tagName } : null;
    }
    case 'set_status': {
      const status = typeof r.status === 'string' ? r.status.toUpperCase() : '';
      return (AUTOMATION_STATUSES as readonly string[]).includes(status)
        ? { type: 'set_status', status }
        : null;
    }
    case 'reply': {
      const text = str(r.text, 2000);
      if (!text) return null;
      const templateId = r.templateId === undefined || r.templateId === null ? null : str(r.templateId, 100);
      if (r.templateId !== undefined && r.templateId !== null && !templateId) return null;
      return { type: 'reply', text, templateId };
    }
    default:
      return null;
  }
}

export function validateAutomationRule(input: unknown): AutomationRuleValue | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  const name = str(r.name, 100);
  if (!name) return null;
  const isActive = r.isActive === undefined ? true : r.isActive;
  if (typeof isActive !== 'boolean') return null;
  const priority = r.priority === undefined ? 0 : r.priority;
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 999) return null;
  const triggerType = r.triggerType;
  if (!(AUTOMATION_TRIGGERS as readonly string[]).includes(triggerType as string)) return null;
  let triggerValue = str(r.triggerValue, 200);
  if (!triggerValue) return null;
  if (triggerType === 'STATUS_CHANGED') {
    triggerValue = triggerValue.toUpperCase();
    if (!(AUTOMATION_STATUSES as readonly string[]).includes(triggerValue)) return null;
  }
  const conditionChannel =
    r.conditionChannel === undefined || r.conditionChannel === null || r.conditionChannel === ''
      ? null
      : typeof r.conditionChannel === 'string' && (AUTOMATION_CHANNELS as readonly string[]).includes(r.conditionChannel)
        ? r.conditionChannel
        : undefined;
  if (conditionChannel === undefined) return null;
  const conditionStatus =
    r.conditionStatus === undefined || r.conditionStatus === null || r.conditionStatus === ''
      ? null
      : typeof r.conditionStatus === 'string' && (AUTOMATION_STATUSES as readonly string[]).includes(r.conditionStatus.toUpperCase())
        ? r.conditionStatus.toUpperCase()
        : undefined;
  if (conditionStatus === undefined) return null;
  const conditionTagName =
    r.conditionTagName === undefined || r.conditionTagName === null || r.conditionTagName === ''
      ? null
      : str(r.conditionTagName, 60);
  if (r.conditionTagName && !conditionTagName) return null;
  if (!Array.isArray(r.actions) || r.actions.length === 0 || r.actions.length > 5) return null;
  const actions: AutomationAction[] = [];
  for (const a of r.actions) {
    const v = validateAction(a);
    if (!v) return null;
    actions.push(v);
  }
  const cooldownMinutes = r.cooldownMinutes === undefined ? 60 : r.cooldownMinutes;
  if (
    typeof cooldownMinutes !== 'number' ||
    !Number.isInteger(cooldownMinutes) ||
    cooldownMinutes < 0 ||
    cooldownMinutes > 10080
  ) {
    return null;
  }
  return {
    name,
    isActive,
    priority,
    triggerType: triggerType as AutomationTrigger,
    triggerValue,
    conditionChannel,
    conditionStatus,
    conditionTagName,
    actions,
    cooldownMinutes,
  };
}

export const TRIGGER_LABEL: Record<string, string> = {
  KEYWORD: 'Kata kunci pesan masuk',
  TAG_ADDED: 'Label dipasang',
  STATUS_CHANGED: 'Status berubah',
};

export function describeAction(a: AutomationAction): string {
  switch (a.type) {
    case 'assign_agent': return 'Tugaskan ke agen';
    case 'assign_team': return 'Tugaskan ke tim';
    case 'add_tag': return `Pasang label “${a.tagName}”`;
    case 'set_status': return `Ubah status ke ${a.status}`;
    case 'reply': return 'Balas otomatis';
  }
}
