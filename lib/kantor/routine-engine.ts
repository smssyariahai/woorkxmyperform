// WOORK VIRTUAL OFFICE — Daily Routine Engine (Fase 2).
//
// Engine terpusat penjadwalan harian AI-Agent (spec §5, sudah dikunci user
// 2026-12-02): masuk/briefing/kerja/istirahat/salat/personal/pulang/
// after-work/residence — per tenant, configurable (AgentWorkSchedule),
// timezone-aware. MURNI (tanpa timer in-memory, tanpa state global):
// aktivitas yang diharapkan adalah fungsi deterministik dari
// (agentId, tanggal lokal, jadwal tenant, jam) — tahan VM reset ~2 jam
// sekali, dan semua client sepakat karena memakai input yang sama.
//
// Aturan pakai-ulang (Fase 2.2): gate jam kerja default TETAP
// lib/kantor/work-hours.ts (isWorkHours/isBreakHours) — fungsi
// isWorkHoursAt/isBreakHoursAt di sini mendelegasikan ke helper itu
// selama jadwal tenant == default Fase 1 (08:10-12:00 & 13:00-17:00,
// istirahat 12:00-13:00); hanya bila tenant mengubah jamnya perhitungan
// memakai kolom jadwalnya sendiri.
//
// Prioritas (lib/kantor/priority.ts): engine ini HANYA menurunkan
// aktivitas rutinitas untuk agent TANPA tugas aktif dan TANPA sesi
// salat/briefing — tugas & sesi didahulukan oleh pemanggil (snapshot /
// scheduler) dan mengembalikan null bila rutinitas tidak boleh override.
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { isBreakHours, isWorkHours } from './work-hours';
import { combineDateTime, dateKeyInZone, tzOffsetHours } from './prayer';
import { parseHHMM } from './briefing';
import type { KantorStation, KantorStationState } from './types';

// ---------------------------------------------------------------------------
// Jadwal default §5 (kontrak Fase 2 — dipakai juga agen scene & UI)
// ---------------------------------------------------------------------------

export const DEFAULT_ROUTINE_SCHEDULE = {
  workDays: [1, 2, 3, 4, 5],
  workStart: '08:10',
  workEnd: '17:00',
  breakStart: '12:00',
  breakEnd: '13:00',
  briefingTime: '08:00',
  briefingDurationMin: 10,
  sleepTime: '22:00',
  wakeTime: '06:00',
  timezone: 'Asia/Jakarta',
} as const;

export const DEFAULT_ROUTINE_BEHAVIOR = {
  workstationFirst: true,
  allowPersonalBreak: true,
  allowWaterBreak: true,
  allowRandomRecreationWorkHours: false,
  restroomPerDayMin: 1,
  restroomPerDayMax: 3,
  restroomDurationMin: 2,
  restroomDurationMax: 5,
  waterBreakDurationMin: 1,
  waterBreakDurationMax: 3,
} as const;

export const DEFAULT_ROUTINE_PRAYER = {
  enabled: true,
  groupCount: 2,
  groupSize: 8,
  fridayPrayer: false,
} as const;

export const DEFAULT_ROUTINE_AFTER_WORK = {
  residenceRoutine: true,
  recreation: true,
} as const;

/** Waypoint §5 yang tidak punya kolom jadwal (tetap): pagi di Residence
 *  s.d. 07:30, persiapan/perjalanan 07:30-07:55, kumpul 07:55-briefing. */
export const MORNING_END = '07:30';
export const TRAVEL_END = '07:55';
/** Persiapan pulang 17:00-17:15 (workEnd + 15 mnt, tetap bila workEnd diubah). */
export const GOING_HOME_MINUTES = 15;

export interface RoutineSchedule {
  workDays: number[];
  workStart: string;
  workEnd: string;
  breakStart: string;
  breakEnd: string;
  briefingTime: string;
  briefingDurationMin: number;
  sleepTime: string;
  wakeTime: string;
  timezone: string;
}

export interface RoutineBehavior {
  workstationFirst: boolean;
  allowPersonalBreak: boolean;
  allowWaterBreak: boolean;
  allowRandomRecreationWorkHours: boolean;
  restroomPerDayMin: number;
  restroomPerDayMax: number;
  restroomDurationMin: number;
  restroomDurationMax: number;
  waterBreakDurationMin: number;
  waterBreakDurationMax: number;
}

export interface RoutinePrayerConfig {
  enabled: boolean;
  groupCount: number;
  groupSize: number;
  fridayPrayer: boolean;
}

export interface RoutineAfterWork {
  residenceRoutine: boolean;
  recreation: boolean;
}

/** Bentuk API GET/PUT /api/kantor/routine (kontrak Fase 2). */
export interface RoutineSettings {
  schedule: RoutineSchedule;
  behavior: RoutineBehavior;
  prayer: RoutinePrayerConfig;
  afterWork: RoutineAfterWork;
}

// ---------------------------------------------------------------------------
// Jam lokal tenant (Intl — tanpa dependensi tanggal)
// ---------------------------------------------------------------------------

/** Menit sejak tengah malam (waktu lokal `timezone`) untuk `date`. */
export function minutesOfDay(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value);
    if (p.type === 'minute') minute = Number(p.value);
  }
  return hour * 60 + minute;
}

/** Hari dalam minggu waktu lokal (0=Minggu..6=Sabtu) untuk `date`. */
export function weekdayOf(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);
  let y = 1970;
  let m = 1;
  let d = 1;
  for (const p of parts) {
    if (p.type === 'year') y = Number(p.value);
    if (p.type === 'month') m = Number(p.value);
    if (p.type === 'day') d = Number(p.value);
  }
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** "HH:MM" -> menit sejak tengah malam (atau null bila tidak valid). */
export function hhmmToMinutes(value: string): number | null {
  const parsed = parseHHMM(value);
  return parsed ? parsed.hour * 60 + parsed.minute : null;
}

/** Menit -> "HH:MM". */
export function minutesToHhmm(total: number): string {
  const m = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "YYYY-MM-DD" + N hari (aritmetika tanggal UTC, tanpa DST). */
export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

/** Instan UTC dari menit-ke-`minutes` pada tanggal lokal `dateKey`. */
export function instantAtMinutes(dateKey: string, minutes: number, timezone: string): Date {
  return combineDateTime(dateKey, minutesToHhmm(minutes), tzOffsetHours(timezone));
}

// ---------------------------------------------------------------------------
// Gate jam kerja / istirahat berbasis jadwal tenant (Fase 2.2)
// ---------------------------------------------------------------------------

function scheduleIsDefault(s: RoutineSchedule): boolean {
  return (
    s.workStart === DEFAULT_ROUTINE_SCHEDULE.workStart &&
    s.workEnd === DEFAULT_ROUTINE_SCHEDULE.workEnd &&
    s.breakStart === DEFAULT_ROUTINE_SCHEDULE.breakStart &&
    s.breakEnd === DEFAULT_ROUTINE_SCHEDULE.breakEnd
  );
}

/** True bila `date` jatuh pada jam kerja menurut jadwal tenant. */
export function isWorkHoursAt(date: Date, schedule: RoutineSchedule): boolean {
  if (scheduleIsDefault(schedule)) return isWorkHours(date, schedule.timezone);
  const m = minutesOfDay(date, schedule.timezone);
  const ws = hhmmToMinutes(schedule.workStart) ?? 490;
  const bs = hhmmToMinutes(schedule.breakStart) ?? 720;
  const be = hhmmToMinutes(schedule.breakEnd) ?? 780;
  const we = hhmmToMinutes(schedule.workEnd) ?? 1020;
  return (m >= ws && m < bs) || (m >= be && m < we);
}

/** True bila `date` jatuh pada jam istirahat siang menurut jadwal tenant. */
export function isBreakHoursAt(date: Date, schedule: RoutineSchedule): boolean {
  if (scheduleIsDefault(schedule)) return isBreakHours(date, schedule.timezone);
  const m = minutesOfDay(date, schedule.timezone);
  const bs = hhmmToMinutes(schedule.breakStart) ?? 720;
  const be = hhmmToMinutes(schedule.breakEnd) ?? 780;
  return m >= bs && m < be;
}

/** True bila `date` jatuh pada hari kerja tenant (workDays 1=Senin..7=Minggu). */
export function isWorkDayAt(date: Date, schedule: RoutineSchedule): boolean {
  const jsDay = weekdayOf(date, schedule.timezone); // 0=Minggu..6=Sabtu
  const day = jsDay === 0 ? 7 : jsDay; // 1=Senin..7=Minggu
  return schedule.workDays.includes(day);
}

// ---------------------------------------------------------------------------
// Hash deterministik (FNV-1a 32-bit) — seed jadwal personal per agent+tanggal
// ---------------------------------------------------------------------------

/** Hash string -> bilangan 32-bit tak-negatif (stabil antar proses/restart). */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Istirahat personal: restroom (1-3x/hari, 2-5 mnt) + water break (1-3 mnt)
// ---------------------------------------------------------------------------

export interface PersonalBreakWindow {
  kind: 'restroom' | 'water';
  /** Menit sejak tengah malam (waktu lokal tenant). */
  startMin: number;
  endMin: number;
}

/**
 * Rencana istirahat personal satu hari — DETERMINISTIK dari
 * (agentId, tanggal lokal, behavior, jadwal): semua client + scheduler
 * menghitung jendela yang sama tanpa perlu menyimpan apa pun, dan tahan
 * restart (tidak ada state in-memory). Jendela disebar merata sepanjang
 * jam kerja (bukan menumpuk di satu jam); water break digeser bila
 * bertabrakan dengan restroom.
 */
export function planPersonalBreaks(
  agentId: string,
  dateKey: string,
  behavior: RoutineBehavior,
  schedule: RoutineSchedule,
): PersonalBreakWindow[] {
  const windows: PersonalBreakWindow[] = [];
  const ws = hhmmToMinutes(schedule.workStart) ?? 490;
  const bs = hhmmToMinutes(schedule.breakStart) ?? 720;
  const be = hhmmToMinutes(schedule.breakEnd) ?? 780;
  const we = hhmmToMinutes(schedule.workEnd) ?? 1020;
  const morningLen = Math.max(0, bs - ws);
  const afternoonLen = Math.max(0, we - be);
  const total = morningLen + afternoonLen;
  if (total <= 0) return windows;

  /** Menit-ke-t dalam timeline kerja gabungan -> menit jam (lewati istirahat). */
  const toClock = (t: number): number => (t < morningLen ? ws + t : be + (t - morningLen));
  /** Batas akhir blok kerja yang memuat menit jam `clockMin`. */
  const blockEnd = (clockMin: number): number => (clockMin < bs ? bs : we);

  if (behavior.allowPersonalBreak) {
    const min = Math.max(0, behavior.restroomPerDayMin);
    const max = Math.max(min, behavior.restroomPerDayMax);
    const count = min + (hashSeed(`${agentId}|${dateKey}|restroom-count`) % (max - min + 1));
    for (let i = 0; i < count; i++) {
      const center = Math.floor(((i + 0.5) * total) / count);
      const jitter = (hashSeed(`${agentId}|${dateKey}|restroom-jitter-${i}`) % 21) - 10;
      const t = Math.min(Math.max(center + jitter, 5), Math.max(5, total - 5));
      const start = toClock(t);
      const durMin = Math.max(1, behavior.restroomDurationMin);
      const durMax = Math.max(durMin, behavior.restroomDurationMax);
      const dur = durMin + (hashSeed(`${agentId}|${dateKey}|restroom-dur-${i}`) % (durMax - durMin + 1));
      windows.push({ kind: 'restroom', startMin: start, endMin: Math.min(start + dur, blockEnd(start)) });
    }
  }

  if (behavior.allowWaterBreak) {
    // Satu water break per paruh hari (pagi + siang), 1-3 mnt.
    const halves: Array<{ base: number; len: number; tag: string }> = [
      { base: ws, len: morningLen, tag: 'water-morning' },
      { base: be, len: afternoonLen, tag: 'water-afternoon' },
    ];
    for (const half of halves) {
      if (half.len < 10) continue;
      const durMin = Math.max(1, behavior.waterBreakDurationMin);
      const durMax = Math.max(durMin, behavior.waterBreakDurationMax);
      const dur = durMin + (hashSeed(`${agentId}|${dateKey}|${half.tag}-dur`) % (durMax - durMin + 1));
      let start = half.base + 5 + (hashSeed(`${agentId}|${dateKey}|${half.tag}`) % Math.max(1, half.len - 10));
      // Geser +10 mnt (maks 3x) bila bertabrakan dengan restroom.
      for (let attempt = 0; attempt < 3; attempt++) {
        const clash = windows.some((w) => start < w.endMin && start + dur > w.startMin);
        if (!clash) break;
        start += 10;
      }
      const end = Math.min(start + dur, half.base + half.len);
      if (start >= half.base + half.len) continue;
      if (windows.some((w) => start < w.endMin && end > w.startMin)) continue;
      windows.push({ kind: 'water', startMin: start, endMin: end });
    }
  }

  return windows.sort((a, b) => a.startMin - b.startMin);
}

/** Jendela personal break yang memuat menit `minute` (atau null). */
export function personalBreakAt(
  windows: PersonalBreakWindow[],
  minute: number,
): PersonalBreakWindow | null {
  return windows.find((w) => minute >= w.startMin && minute < w.endMin) ?? null;
}

// ---------------------------------------------------------------------------
// Makan siang (istirahat 12:00-13:00): seleksi terkontrol per agent+tanggal
// ---------------------------------------------------------------------------

export interface LunchPlan {
  startMin: number;
  endMin: number;
  room: 'Lounge' | 'Garden';
  roomPosition: 'dining' | 'garden';
}

/**
 * Slot makan siang: mulai 12:00/12:15/12:30 (hash — supaya tidak semua
 * agent makan serentak), durasi 30 mnt, tempat dining (Lounge) atau
 * taman (Garden) per hash. Di luar slot, istirahat = 'Resting'.
 */
export function planLunch(agentId: string, dateKey: string, schedule: RoutineSchedule): LunchPlan {
  const bs = hhmmToMinutes(schedule.breakStart) ?? 720;
  const be = hhmmToMinutes(schedule.breakEnd) ?? 780;
  const offset = (hashSeed(`${agentId}|${dateKey}|lunch-offset`) % 3) * 15;
  const startMin = bs + offset;
  const endMin = Math.min(startMin + 30, be);
  const garden = hashSeed(`${agentId}|${dateKey}|lunch-place`) % 2 === 1;
  return {
    startMin,
    endMin,
    room: garden ? 'Garden' : 'Lounge',
    roomPosition: garden ? 'garden' : 'dining',
  };
}

// ---------------------------------------------------------------------------
// Resolusi aktivitas yang diharapkan (pure — tanpa DB)
// ---------------------------------------------------------------------------

export interface RoutineEvalInput {
  now: Date;
  agentId: string;
  schedule: RoutineSettings;
  /** Agent punya tugas aktif (QUEUED/RUNNING/WAITING_APPROVAL) — tugas menang. */
  hasActiveTask: boolean;
  /** Agent peserta sesi salat yang sedang berjalan. */
  inPrayerSession: boolean;
  /** Agent peserta sesi briefing yang sedang berjalan. */
  inBriefingSession: boolean;
  /** Agent punya sesi istirahat (SCHEDULE/MANUAL) yang sedang RESTING. */
  hasRestSession: boolean;
}

export interface ResolvedRoutineActivity {
  state: KantorStationState;
  room: KantorStation['room'];
  roomPosition: KantorStation['roomPosition'];
  /** Alasan singkat (untuk log + API activity). */
  reason: string;
  /** Kapan aktivitas ini berakhir (null bila terbuka). */
  endsAt: Date | null;
}

function deskRoom(): { room: KantorStation['room']; roomPosition: KantorStation['roomPosition'] } {
  // Pemanggil (snapshot) menyempurnakan ruangan dari divisi agent
  // (Workspace / Tech Cluster / exec-desk) seperti state Working.
  return { room: 'Workspace', roomPosition: 'desk' };
}

/**
 * Aktivitas rutinitas yang diharapkan untuk satu agent pada `now`.
 * Mengembalikan null bila rutinitas TIDAK boleh override: agent punya
 * tugas aktif (prioritas tugas — lihat lib/kantor/priority.ts) atau
 * sedang dalam sesi salat/briefing (override sesi didahulukan).
 */
export function resolveRoutineActivity(input: RoutineEvalInput): ResolvedRoutineActivity | null {
  const { now, agentId, schedule: s, hasActiveTask, inPrayerSession, inBriefingSession, hasRestSession } = input;
  if (hasActiveTask || inPrayerSession || inBriefingSession) return null;

  const tz = s.schedule.timezone;
  const minute = minutesOfDay(now, tz);
  const dateKey = dateKeyInZone(now, tzOffsetHours(tz));
  const sleepMin = hhmmToMinutes(s.schedule.sleepTime) ?? 1320;
  const wakeMin = hhmmToMinutes(s.schedule.wakeTime) ?? 360;
  const workDay = isWorkDayAt(now, s.schedule);

  // -- 22:00-06:00: tidur di Residence (hanya bila ada sesi istirahat;
  // tanpa sesi agent tetap di Residence, terjaga). --
  const inSleepWindow = minute >= sleepMin || minute < wakeMin;
  if (inSleepWindow) {
    const wakeAt = minute >= sleepMin ? instantAtMinutes(shiftDateKey(dateKey, 1), wakeMin, tz) : instantAtMinutes(dateKey, wakeMin, tz);
    if (hasRestSession) {
      return { state: 'Sleeping', room: 'Residence', roomPosition: 'residence-bed', reason: 'Jadwal tidur 22:00-06:00 (sesi istirahat berjalan)', endsAt: wakeAt };
    }
    return { state: 'AtResidence', room: 'Residence', roomPosition: 'residence-bed', reason: 'Jam tidur — di mess (tanpa sesi istirahat)', endsAt: wakeAt };
  }

  const morningEnd = hhmmToMinutes(MORNING_END) ?? 450;
  const travelEnd = hhmmToMinutes(TRAVEL_END) ?? 475;
  const briefingMin = hhmmToMinutes(s.schedule.briefingTime) ?? 480;
  const briefingEnd = briefingMin + Math.max(1, s.schedule.briefingDurationMin);
  const workStartMin = hhmmToMinutes(s.schedule.workStart) ?? 490;
  const workEndMin = hhmmToMinutes(s.schedule.workEnd) ?? 1020;

  // -- Hari libur: pagi di Residence, selebihnya waktu luang. --
  if (!workDay) {
    if (minute < morningEnd) {
      return { state: 'AtResidence', room: 'Residence', roomPosition: 'residence-bed', reason: 'Hari libur — aktivitas pagi di mess', endsAt: instantAtMinutes(dateKey, morningEnd, tz) };
    }
    return { state: 'AfterWork', room: 'Lounge', roomPosition: 'lounge-seat', reason: 'Hari libur — waktu luang', endsAt: instantAtMinutes(dateKey, sleepMin, tz) };
  }

  // -- 06:00-07:30: aktivitas pagi di Residence. --
  if (minute < morningEnd) {
    return { state: 'AtResidence', room: 'Residence', roomPosition: 'residence-bed', reason: 'Aktivitas pagi di mess (06:00-07:30)', endsAt: instantAtMinutes(dateKey, morningEnd, tz) };
  }

  // -- 07:30-07:55: persiapan/perjalanan ke kantor. --
  if (minute < travelEnd) {
    return { state: 'Returning', ...deskRoom(), reason: 'Persiapan/perjalanan ke kantor (07:30-07:55)', endsAt: instantAtMinutes(dateKey, travelEnd, tz) };
  }

  // -- 07:55-08:00: kumpul di ruang meeting (briefing mulai 08:00;
  // peserta sesi sudah di-override ke Briefing oleh pemanggil). --
  if (minute < briefingMin) {
    return { state: 'Returning', room: 'Meeting Room', roomPosition: 'meeting-area', reason: 'Kumpul di ruang meeting sebelum briefing', endsAt: instantAtMinutes(dateKey, briefingMin, tz) };
  }

  // -- 08:00-08:10: jendela briefing; bukan peserta -> ke workstation. --
  if (minute < briefingEnd) {
    return { state: 'Available', ...deskRoom(), reason: 'Jendela briefing — bukan peserta, standby di workstation', endsAt: instantAtMinutes(dateKey, briefingEnd, tz) };
  }

  // -- Antara akhir briefing dan mulai kerja (hanya bila jadwal diubah
  // dari default 08:10): standby di workstation. --
  if (minute < workStartMin) {
    return { state: 'Available', ...deskRoom(), reason: 'Sebelum jam kerja — standby di workstation', endsAt: instantAtMinutes(dateKey, workStartMin, tz) };
  }

  // -- Jam kerja: istirahat personal deterministik, selebihnya standby. --
  if (isWorkHoursAt(now, s.schedule)) {
    const breaks = planPersonalBreaks(agentId, dateKey, s.behavior, s.schedule);
    const hit = personalBreakAt(breaks, minute);
    if (hit?.kind === 'restroom' && s.behavior.allowPersonalBreak) {
      return { state: 'Restroom', room: 'Restroom', roomPosition: 'restroom', reason: `Ke toilet (${hit.endMin - hit.startMin} mnt, terjadwal)`, endsAt: instantAtMinutes(dateKey, hit.endMin, tz) };
    }
    if (hit?.kind === 'water' && s.behavior.allowWaterBreak) {
      return { state: 'Drinking', room: 'Lounge', roomPosition: 'pantry', reason: `Minum (${hit.endMin - hit.startMin} mnt, terjadwal)`, endsAt: instantAtMinutes(dateKey, hit.endMin, tz) };
    }
    const bs = hhmmToMinutes(s.schedule.breakStart) ?? 720;
    const endMin = minute < bs ? bs : workEndMin;
    return { state: 'Available', ...deskRoom(), reason: 'Jam kerja — standby di workstation', endsAt: instantAtMinutes(dateKey, endMin, tz) };
  }

  // -- Istirahat siang 12:00-13:00: slot makan siang lalu istirahat. --
  if (isBreakHoursAt(now, s.schedule)) {
    const lunch = planLunch(agentId, dateKey, s.schedule);
    const be = hhmmToMinutes(s.schedule.breakEnd) ?? 780;
    if (minute >= lunch.startMin && minute < lunch.endMin) {
      return { state: 'Lunch', room: lunch.room, roomPosition: lunch.roomPosition, reason: `Makan siang (${lunch.roomPosition === 'dining' ? 'di pantry' : 'di taman'}, terjadwal)`, endsAt: instantAtMinutes(dateKey, lunch.endMin, tz) };
    }
    return { state: 'Resting', room: 'Lounge', roomPosition: 'lounge-seat', reason: 'Istirahat siang', endsAt: instantAtMinutes(dateKey, be, tz) };
  }

  // -- 17:00-17:15: persiapan pulang. --
  if (minute < workEndMin + GOING_HOME_MINUTES) {
    return { state: 'GoingHome', ...deskRoom(), reason: 'Persiapan pulang (17:00-17:15)', endsAt: instantAtMinutes(dateKey, workEndMin + GOING_HOME_MINUTES, tz) };
  }

  // -- 17:15-22:00: waktu luang (setelah kerja). --
  return { state: 'AfterWork', room: 'Lounge', roomPosition: 'lounge-seat', reason: 'Waktu luang setelah kerja (17:15-22:00)', endsAt: instantAtMinutes(dateKey, sleepMin, tz) };
}

// ---------------------------------------------------------------------------
// Pengaturan tenant (DB) — baca/buat default + update
// ---------------------------------------------------------------------------

function parseWorkDays(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    const days = raw.filter((x): x is number => typeof x === 'number' && x >= 1 && x <= 7);
    if (days.length > 0) return [...new Set(days)].sort((a, b) => a - b);
  }
  return [...DEFAULT_ROUTINE_SCHEDULE.workDays];
}

function rowToSettings(
  row: {
    workDays: unknown;
    workStart: string;
    workEnd: string;
    breakStart: string;
    breakEnd: string;
    briefingTime: string;
    briefingDurationMin: number;
    sleepTime: string;
    wakeTime: string;
    timezone: string;
    workstationFirst: boolean;
    allowPersonalBreak: boolean;
    allowWaterBreak: boolean;
    allowRandomRecreationWorkHours: boolean;
    restroomPerDayMin: number;
    restroomPerDayMax: number;
    restroomDurationMin: number;
    restroomDurationMax: number;
    waterBreakDurationMin: number;
    waterBreakDurationMax: number;
    prayerGroupCount: number;
    prayerGroupSize: number;
    fridayPrayer: boolean;
    afterWorkResidenceRoutine: boolean;
    afterWorkRecreation: boolean;
  },
  prayerEnabled: boolean,
): RoutineSettings {
  return {
    schedule: {
      workDays: parseWorkDays(row.workDays),
      workStart: row.workStart,
      workEnd: row.workEnd,
      breakStart: row.breakStart,
      breakEnd: row.breakEnd,
      briefingTime: row.briefingTime,
      briefingDurationMin: row.briefingDurationMin,
      sleepTime: row.sleepTime,
      wakeTime: row.wakeTime,
      timezone: row.timezone,
    },
    behavior: {
      workstationFirst: row.workstationFirst,
      allowPersonalBreak: row.allowPersonalBreak,
      allowWaterBreak: row.allowWaterBreak,
      allowRandomRecreationWorkHours: row.allowRandomRecreationWorkHours,
      restroomPerDayMin: row.restroomPerDayMin,
      restroomPerDayMax: row.restroomPerDayMax,
      restroomDurationMin: row.restroomDurationMin,
      restroomDurationMax: row.restroomDurationMax,
      waterBreakDurationMin: row.waterBreakDurationMin,
      waterBreakDurationMax: row.waterBreakDurationMax,
    },
    prayer: {
      enabled: prayerEnabled,
      groupCount: row.prayerGroupCount,
      groupSize: row.prayerGroupSize,
      fridayPrayer: row.fridayPrayer,
    },
    afterWork: {
      residenceRoutine: row.afterWorkResidenceRoutine,
      recreation: row.afterWorkRecreation,
    },
  };
}

/**
 * Baca pengaturan rutinitas org; buat default §5 bila belum ada.
 * `prayer.enabled` dibaca dari PrayerTimeSettings (TANPA auto-create —
 * lokasi salat tenant belum terkonfirmasi; bila belum ada barisnya,
 * dianggap aktif sesuai default kontrak).
 */
export async function getRoutineSettings(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<RoutineSettings> {
  let row = await client.agentWorkSchedule.findUnique({ where: { organizationId } });
  if (!row) {
    row = await client.agentWorkSchedule.create({ data: { organizationId } });
  }
  const prayerRow = await client.prayerTimeSettings.findUnique({
    where: { organizationId },
    select: { isEnabled: true },
  });
  return rowToSettings(row, prayerRow?.isEnabled ?? true);
}

/** Patch parsial (sudah divalidasi route) -> kolom datar AgentWorkSchedule. */
export interface RoutinePatch {
  schedule?: Partial<RoutineSchedule>;
  behavior?: Partial<RoutineBehavior>;
  prayer?: Partial<Omit<RoutinePrayerConfig, 'enabled'>>;
  afterWork?: Partial<RoutineAfterWork>;
}

export async function updateRoutineSettings(
  client: TenantPrismaClient,
  organizationId: string,
  patch: RoutinePatch,
): Promise<RoutineSettings> {
  await getRoutineSettings(client, organizationId);
  const data: Record<string, unknown> = {};
  if (patch.schedule) {
    const sc = patch.schedule;
    if (sc.workDays !== undefined) data.workDays = sc.workDays;
    if (sc.workStart !== undefined) data.workStart = sc.workStart;
    if (sc.workEnd !== undefined) data.workEnd = sc.workEnd;
    if (sc.breakStart !== undefined) data.breakStart = sc.breakStart;
    if (sc.breakEnd !== undefined) data.breakEnd = sc.breakEnd;
    if (sc.briefingTime !== undefined) data.briefingTime = sc.briefingTime;
    if (sc.briefingDurationMin !== undefined) data.briefingDurationMin = sc.briefingDurationMin;
    if (sc.sleepTime !== undefined) data.sleepTime = sc.sleepTime;
    if (sc.wakeTime !== undefined) data.wakeTime = sc.wakeTime;
    if (sc.timezone !== undefined) data.timezone = sc.timezone;
  }
  if (patch.behavior) {
    const b = patch.behavior;
    if (b.workstationFirst !== undefined) data.workstationFirst = b.workstationFirst;
    if (b.allowPersonalBreak !== undefined) data.allowPersonalBreak = b.allowPersonalBreak;
    if (b.allowWaterBreak !== undefined) data.allowWaterBreak = b.allowWaterBreak;
    if (b.allowRandomRecreationWorkHours !== undefined) data.allowRandomRecreationWorkHours = b.allowRandomRecreationWorkHours;
    if (b.restroomPerDayMin !== undefined) data.restroomPerDayMin = b.restroomPerDayMin;
    if (b.restroomPerDayMax !== undefined) data.restroomPerDayMax = b.restroomPerDayMax;
    if (b.restroomDurationMin !== undefined) data.restroomDurationMin = b.restroomDurationMin;
    if (b.restroomDurationMax !== undefined) data.restroomDurationMax = b.restroomDurationMax;
    if (b.waterBreakDurationMin !== undefined) data.waterBreakDurationMin = b.waterBreakDurationMin;
    if (b.waterBreakDurationMax !== undefined) data.waterBreakDurationMax = b.waterBreakDurationMax;
  }
  if (patch.prayer) {
    if (patch.prayer.groupCount !== undefined) data.prayerGroupCount = patch.prayer.groupCount;
    if (patch.prayer.groupSize !== undefined) data.prayerGroupSize = patch.prayer.groupSize;
    if (patch.prayer.fridayPrayer !== undefined) data.fridayPrayer = patch.prayer.fridayPrayer;
  }
  if (patch.afterWork) {
    if (patch.afterWork.residenceRoutine !== undefined) data.afterWorkResidenceRoutine = patch.afterWork.residenceRoutine;
    if (patch.afterWork.recreation !== undefined) data.afterWorkRecreation = patch.afterWork.recreation;
  }
  if (Object.keys(data).length > 0) {
    await client.agentWorkSchedule.update({ where: { organizationId }, data });
  }
  return getRoutineSettings(client, organizationId);
}
