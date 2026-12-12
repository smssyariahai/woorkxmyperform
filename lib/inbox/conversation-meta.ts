// Meta percakapan Fase 1 Inbox (2026-12-11) — konstanta murni bersama
// server (API) + client (UI thread/daftar). Status kanonis HANYA
// NEW/IN_PROGRESS/RESOLVED; OPEN/WAITING/CLOSED lama sudah di-backfill
// migrasi 20261211144500 dan tidak boleh ditulis lagi di mana pun.

export const CONVERSATION_STATUSES = ['NEW', 'IN_PROGRESS', 'RESOLVED'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const CONVERSATION_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type ConversationPriority = (typeof CONVERSATION_PRIORITIES)[number];

export const STATUS_LABEL: Record<string, string> = {
  NEW: 'Baru',
  IN_PROGRESS: 'Proses',
  RESOLVED: 'Selesai',
};

export const PRIORITY_LABEL: Record<string, string> = {
  LOW: 'Rendah',
  NORMAL: 'Normal',
  HIGH: 'Tinggi',
  URGENT: 'Mendesak',
};

export function isConversationStatus(v: unknown): v is ConversationStatus {
  return typeof v === 'string' && (CONVERSATION_STATUSES as readonly string[]).includes(v);
}

export function isConversationPriority(v: unknown): v is ConversationPriority {
  return typeof v === 'string' && (CONVERSATION_PRIORITIES as readonly string[]).includes(v);
}

/** Sedang ditunda (snooze) pada saat `now`? Lewat waktunya = bangun lagi. */
export function isSnoozed(
  snoozedUntil: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!snoozedUntil) return false;
  const t = snoozedUntil instanceof Date ? snoozedUntil.getTime() : Date.parse(snoozedUntil);
  return Number.isFinite(t) && t > now.getTime();
}
