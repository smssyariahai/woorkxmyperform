// Pengaturan auto-assignment + AI kanal Meta (Fase 3 Inbox, 2026-12-11).
// Modul MURNI (client-safe): validasi setting di kolom tambahan
// InboxSettings. Semua default MATI — tenant lama tidak berubah.
//
// Ketersediaan agen: WOORK tidak punya presence online andal (User
// tanpa lastSeen), jadi ketersediaan EKSPLISIT per agen
// (InboxAgentAvailability: toggle menerima + kapasitas maksimum).
// Eligible round-robin = Membership ACTIVE + mirror User ACTIVE +
// izin INBOX_REPLY + akses modul chat tidak dicabut + menerima +
// di bawah kapasitas. Logika server: lib/inbox/assignment.ts.

export interface AssignmentSettingsValue {
  autoAssignEnabled: boolean;
  autoAssignTeamId: string | null;
  autoAssignPoolUserIds: string[];
  /** Bila tidak ada agen tersedia: WOO (tetap Woo) | TEAM (antrean tim). */
  autoAssignFallback: 'WOO' | 'TEAM';
  aiFacebookEnabled: boolean;
  aiInstagramEnabled: boolean;
}

export function defaultAssignmentSettings(): AssignmentSettingsValue {
  return {
    autoAssignEnabled: false,
    autoAssignTeamId: null,
    autoAssignPoolUserIds: [],
    autoAssignFallback: 'WOO',
    aiFacebookEnabled: false,
    aiInstagramEnabled: false,
  };
}

function cleanIds(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 200) return null;
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string' || !v.trim() || v.length > 100) return null;
    if (!out.includes(v.trim())) out.push(v.trim());
  }
  return out;
}

export function validateAssignmentSettings(input: unknown): AssignmentSettingsValue | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const d = defaultAssignmentSettings();
  const autoAssignEnabled = raw.autoAssignEnabled === undefined ? d.autoAssignEnabled : raw.autoAssignEnabled;
  const aiFacebookEnabled = raw.aiFacebookEnabled === undefined ? d.aiFacebookEnabled : raw.aiFacebookEnabled;
  const aiInstagramEnabled = raw.aiInstagramEnabled === undefined ? d.aiInstagramEnabled : raw.aiInstagramEnabled;
  const teamId = raw.autoAssignTeamId === undefined ? null : raw.autoAssignTeamId;
  const fallback = raw.autoAssignFallback === undefined ? d.autoAssignFallback : raw.autoAssignFallback;
  const pool = cleanIds(raw.autoAssignPoolUserIds);
  if (typeof autoAssignEnabled !== 'boolean') return null;
  if (typeof aiFacebookEnabled !== 'boolean' || typeof aiInstagramEnabled !== 'boolean') return null;
  if (teamId !== null && (typeof teamId !== 'string' || !teamId.trim() || teamId.length > 100)) return null;
  if (fallback !== 'WOO' && fallback !== 'TEAM') return null;
  if (!pool) return null;
  return {
    autoAssignEnabled,
    autoAssignTeamId: teamId ? String(teamId).trim() : null,
    autoAssignPoolUserIds: pool,
    autoAssignFallback: fallback,
    aiFacebookEnabled,
    aiInstagramEnabled,
  };
}

export function assignmentSettingsFromRow(row: any | null | undefined): AssignmentSettingsValue {
  if (!row) return defaultAssignmentSettings();
  return (
    validateAssignmentSettings({
      autoAssignEnabled: row.autoAssignEnabled ?? false,
      autoAssignTeamId: row.autoAssignTeamId ?? null,
      autoAssignPoolUserIds: row.autoAssignPoolUserIds ?? [],
      autoAssignFallback: row.autoAssignFallback ?? 'WOO',
      aiFacebookEnabled: row.aiFacebookEnabled ?? false,
      aiInstagramEnabled: row.aiInstagramEnabled ?? false,
    }) ?? defaultAssignmentSettings()
  );
}

export interface AgentAvailabilityValue {
  userId: string;
  accepting: boolean;
  maxActive: number | null;
}

export function validateAvailabilityList(input: unknown): AgentAvailabilityValue[] | null {
  if (!Array.isArray(input) || input.length > 200) return null;
  const out: AgentAvailabilityValue[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const r = item as Record<string, unknown>;
    if (typeof r.userId !== 'string' || !r.userId.trim() || seen.has(r.userId)) return null;
    if (typeof r.accepting !== 'boolean') return null;
    const max = r.maxActive === undefined ? null : r.maxActive;
    if (max !== null && (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 500)) return null;
    seen.add(r.userId);
    out.push({ userId: r.userId.trim(), accepting: r.accepting, maxActive: max });
  }
  return out;
}
