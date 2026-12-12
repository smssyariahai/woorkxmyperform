// Jam kerja + sambutan/auto-responder Inbox Fase 2 (2026-12-11).
//
// Setting per kantor (model InboxSettings, tenant-only). Baris belum
// ada / enabled=false = fitur MATI total (perilaku lama utuh).
//
// ATURAN AUTO-REPLY (eksplisit, diuji di scripts/verify-fase2-inbox.ts):
// 1. Hanya dipicu pesan MASUK pelanggan (pemanggil: handler WA +
//    webhook Meta). Catatan internal, pesan sistem, dan pesan agen
//    tidak pernah memicu — catatan internal bahkan bukan
//    ConversationMessage (Fase 1), jadi mustahil masuk jalur ini.
// 2. Sambutan (welcome): HANYA pesan pelanggan pertama di percakapan
//    DAN sedang jam kerja. Di luar jam kerja: pesan di luar jam (away).
// 3. Anti-spam/cooldown: per percakapan, jenis yang sama maksimal
//    sekali per cooldownMinutes (default 720 = 12 jam, rentang
//    60..10080). Percobaan yang GAGAL terkirim tetap membakar
//    cooldown (metadata mencatat kegagalan jujur) agar WA/Meta yang
//    putus tidak memicu percobaan beruntun di tiap pesan masuk.
//    State persisten di Conversation.lastAutoReplyAt/Kind.
// 4. Hormati manusia: botEnabled=false (agen ambil alih / bot dimatikan
//    per percakapan) ATAU assigneeId terisi = tidak ada auto-reply.
// 5. Hormati bot/AI: pemanggil WA menjalankan BotFlow -> Bot AI dulu;
//    auto-responder hanya jalan bila keduanya TIDAK menangani pesan
//    ini (tidak ada balasan ganda). Kanal Meta tidak punya BotFlow/AI,
//    jadi auto-responder langsung berlaku di sana.
// 6. Pesan auto-reply disimpan sebagai pesan WOO dengan
//    metadata.autoReply='welcome'|'away' + sentVia jujur; kegagalan
//    kirim terlihat di thread seperti balasan agen yang gagal.
// Modul MURNI (tanpa akses DB/kirim) agar aman diimpor komponen client
// (BusinessHoursCard). Logika server maybeAutoReply ada di
// business-hours.ts yang me-re-export file ini.

export const INBOX_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type InboxTimezone = (typeof INBOX_TIMEZONES)[number];

export const WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export const WEEK_DAY_LABEL: Record<WeekDay, string> = {
  mon: 'Senin',
  tue: 'Selasa',
  wed: 'Rabu',
  thu: 'Kamis',
  fri: 'Jumat',
  sat: 'Sabtu',
  sun: 'Minggu',
};

export interface DaySchedule {
  enabled: boolean;
  start: string; // "HH:MM"
  end: string; // "HH:MM"; end <= start = melewati tengah malam
}

export type WeekSchedule = Record<WeekDay, DaySchedule>;

export interface InboxSettingsValue {
  enabled: boolean;
  timezone: string;
  schedule: WeekSchedule;
  welcomeEnabled: boolean;
  welcomeMessage: string;
  awayEnabled: boolean;
  awayMessage: string;
  cooldownMinutes: number;
}

export const DEFAULT_WELCOME_MESSAGE =
  'Halo, terima kasih sudah menghubungi kami. Pesan Anda sudah kami terima dan akan segera dibalas oleh tim kami.';
export const DEFAULT_AWAY_MESSAGE =
  'Halo, terima kasih sudah menghubungi kami. Saat ini kami di luar jam kerja. Pesan Anda sudah kami terima dan akan dibalas pada jam kerja berikutnya.';

export function defaultSchedule(): WeekSchedule {
  const work: DaySchedule = { enabled: true, start: '08:00', end: '17:00' };
  const off: DaySchedule = { enabled: false, start: '08:00', end: '17:00' };
  return {
    mon: { ...work },
    tue: { ...work },
    wed: { ...work },
    thu: { ...work },
    fri: { ...work },
    sat: { ...off },
    sun: { ...off },
  };
}

export function defaultInboxSettings(): InboxSettingsValue {
  return {
    enabled: false,
    timezone: 'Asia/Jakarta',
    schedule: defaultSchedule(),
    welcomeEnabled: true,
    welcomeMessage: DEFAULT_WELCOME_MESSAGE,
    awayEnabled: true,
    awayMessage: DEFAULT_AWAY_MESSAGE,
    cooldownMinutes: 720,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseSchedule(raw: unknown): WeekSchedule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = defaultSchedule();
  for (const day of WEEK_DAYS) {
    const d = (raw as Record<string, unknown>)[day];
    if (d === undefined) continue;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    const { enabled, start, end } = d as Record<string, unknown>;
    if (typeof enabled !== 'boolean') return null;
    if (typeof start !== 'string' || !TIME_RE.test(start)) return null;
    if (typeof end !== 'string' || !TIME_RE.test(end)) return null;
    if (start === end) return null; // rentang nol tidak masuk akal
    out[day] = { enabled, start, end };
  }
  return out;
}

/**
 * Validasi + normalisasi setting dari klien/DB. Null bila tidak valid.
 * Pesan dibatasi 1000 karakter; cooldown 60..10080 menit (1 jam..7 hari).
 */
export function validateInboxSettings(input: unknown): InboxSettingsValue | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const defaults = defaultInboxSettings();
  const enabled = raw.enabled === undefined ? defaults.enabled : raw.enabled;
  const timezone = raw.timezone === undefined ? defaults.timezone : raw.timezone;
  const welcomeEnabled =
    raw.welcomeEnabled === undefined ? defaults.welcomeEnabled : raw.welcomeEnabled;
  const awayEnabled = raw.awayEnabled === undefined ? defaults.awayEnabled : raw.awayEnabled;
  const welcomeMessage =
    raw.welcomeMessage === undefined || raw.welcomeMessage === null
      ? defaults.welcomeMessage
      : raw.welcomeMessage;
  const awayMessage =
    raw.awayMessage === undefined || raw.awayMessage === null
      ? defaults.awayMessage
      : raw.awayMessage;
  const cooldownMinutes =
    raw.cooldownMinutes === undefined ? defaults.cooldownMinutes : raw.cooldownMinutes;
  if (typeof enabled !== 'boolean') return null;
  if (typeof welcomeEnabled !== 'boolean' || typeof awayEnabled !== 'boolean') return null;
  if (typeof timezone !== 'string' || !(INBOX_TIMEZONES as readonly string[]).includes(timezone)) {
    return null;
  }
  if (typeof welcomeMessage !== 'string' || welcomeMessage.length > 1000) return null;
  if (typeof awayMessage !== 'string' || awayMessage.length > 1000) return null;
  if (
    typeof cooldownMinutes !== 'number' ||
    !Number.isInteger(cooldownMinutes) ||
    cooldownMinutes < 60 ||
    cooldownMinutes > 10080
  ) {
    return null;
  }
  const schedule = raw.schedule === undefined ? defaults.schedule : parseSchedule(raw.schedule);
  if (!schedule) return null;
  return {
    enabled,
    timezone,
    schedule,
    welcomeEnabled,
    welcomeMessage: welcomeMessage.trim(),
    awayEnabled,
    awayMessage: awayMessage.trim(),
    cooldownMinutes,
  };
}

/** Baris InboxSettings DB -> nilai tervalidasi (fallback default mati). */
export function settingsFromRow(row: any | null | undefined): InboxSettingsValue {
  if (!row) return defaultInboxSettings();
  return (
    validateInboxSettings({
      enabled: row.enabled,
      timezone: row.timezone,
      schedule: row.schedule,
      welcomeEnabled: row.welcomeEnabled,
      welcomeMessage: row.welcomeMessage ?? '',
      awayEnabled: row.awayEnabled,
      awayMessage: row.awayMessage ?? '',
      cooldownMinutes: row.cooldownMinutes,
    }) ?? defaultInboxSettings()
  );
}

const WEEKDAY_TO_KEY: Record<string, WeekDay> = {
  Mon: 'mon',
  Tue: 'tue',
  Wed: 'wed',
  Thu: 'thu',
  Fri: 'fri',
  Sat: 'sat',
  Sun: 'sun',
};

function localParts(timezone: string, date: Date): { day: WeekDay; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = WEEKDAY_TO_KEY[get('weekday')] ?? 'mon';
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return { day, minutes };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function previousDay(day: WeekDay): WeekDay {
  const i = WEEK_DAYS.indexOf(day);
  return WEEK_DAYS[(i + WEEK_DAYS.length - 1) % WEEK_DAYS.length];
}

/**
 * Sedang jam kerja? Batas: start inklusif, end eksklusif.
 * Rentang melewati tengah malam (end <= start, mis. 22:00-06:00)
 * dihitung dari jadwal hari mulai + ekornya di hari berikutnya.
 */
export function isWithinBusinessHours(settings: InboxSettingsValue, date: Date): boolean {
  const { day, minutes } = localParts(settings.timezone, date);
  const today = settings.schedule[day];
  if (today.enabled) {
    const start = toMinutes(today.start);
    const end = toMinutes(today.end);
    if (end > start) {
      if (minutes >= start && minutes < end) return true;
    } else if (minutes >= start) {
      return true; // bagian malam ini dari rentang overnight hari ini
    }
  }
  const yesterday = settings.schedule[previousDay(day)];
  if (yesterday.enabled) {
    const start = toMinutes(yesterday.start);
    const end = toMinutes(yesterday.end);
    if (end <= start && minutes < end) return true; // ekor overnight kemarin
  }
  return false;
}

export type AutoReplyKind = 'welcome' | 'away';

export interface AutoReplyDecisionInput {
  settings: InboxSettingsValue;
  now: Date;
  /** Pesan pelanggan pertama di percakapan ini. */
  isFirstCustomerMessage: boolean;
  conversation: {
    botEnabled: boolean;
    assigneeId: string | null;
    lastAutoReplyAt: Date | null;
    lastAutoReplyKind: string | null;
  };
  /** BotFlow/Bot AI sudah menangani pesan ini (WA). */
  handledByBot: boolean;
}

export function decideAutoReply(
  input: AutoReplyDecisionInput,
): { kind: AutoReplyKind; message: string } | { kind: null; reason: string } {
  const { settings, now, conversation } = input;
  if (!settings.enabled) return { kind: null, reason: 'disabled' };
  if (input.handledByBot) return { kind: null, reason: 'handled-by-bot' };
  if (!conversation.botEnabled) return { kind: null, reason: 'bot-off-human-handover' };
  if (conversation.assigneeId) return { kind: null, reason: 'assigned-to-agent' };

  const within = isWithinBusinessHours(settings, now);
  let kind: AutoReplyKind;
  let message: string;
  if (within) {
    if (!input.isFirstCustomerMessage) return { kind: null, reason: 'not-first-message' };
    if (!settings.welcomeEnabled) return { kind: null, reason: 'welcome-disabled' };
    kind = 'welcome';
    message = settings.welcomeMessage;
  } else {
    if (!settings.awayEnabled) return { kind: null, reason: 'away-disabled' };
    kind = 'away';
    message = settings.awayMessage;
  }
  if (!message.trim()) return { kind: null, reason: 'empty-message' };

  if (
    conversation.lastAutoReplyKind === kind &&
    conversation.lastAutoReplyAt &&
    now.getTime() - conversation.lastAutoReplyAt.getTime() < settings.cooldownMinutes * 60_000
  ) {
    return { kind: null, reason: 'cooldown' };
  }
  return { kind, message: message.trim() };
}

