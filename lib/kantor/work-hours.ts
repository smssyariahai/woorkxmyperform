// Gate jam kerja — Fase 1 rutinitas harian AI-Agent (spec §5).
//
// Jadwal default (sudah dikunci user 2026-12-02, bisa diubah per tenant di
// Fase 2+ — file ini HANYA gate berbasis jam, BUKAN routine engine):
//   08:00–08:10  Morning Briefing (bukan jam kerja — ditangani sesi briefing)
//   08:10–12:00  kerja/standby
//   12:00–13:00  istirahat + salat
//   13:00–17:00  kerja/standby
//   17:00–22:00  aktivitas bebas (bukan jam kerja)
//   22:00–06:00  istirahat di Staff Residence (bukan jam kerja)
//
// Timezone-aware via Intl.DateTimeFormat (tanpa dependensi tanggal):
// jam lokal tenant dihitung dari `date` + `timezone` (default Asia/Jakarta).

export const DEFAULT_WORK_TIMEZONE = 'Asia/Jakarta';

/** Menit sejak tengah malam (waktu lokal `timezone`) untuk `date`. */
function minutesOfDay(date: Date, timezone: string): number {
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

const WORK_START_MORNING = 8 * 60 + 10; // 08:10 — selesai Morning Briefing
const WORK_END_MORNING = 12 * 60; // 12:00
const WORK_START_AFTERNOON = 13 * 60; // 13:00
const WORK_END_AFTERNOON = 17 * 60; // 17:00

/** True bila `date` jatuh pada jam kerja (08:10–12:00 atau 13:00–17:00). */
export function isWorkHours(date: Date, timezone: string = DEFAULT_WORK_TIMEZONE): boolean {
  const m = minutesOfDay(date, timezone);
  return (m >= WORK_START_MORNING && m < WORK_END_MORNING) || (m >= WORK_START_AFTERNOON && m < WORK_END_AFTERNOON);
}

/** True bila `date` jatuh pada jam istirahat siang (12:00–13:00). */
export function isBreakHours(date: Date, timezone: string = DEFAULT_WORK_TIMEZONE): boolean {
  const m = minutesOfDay(date, timezone);
  return m >= WORK_END_MORNING && m < WORK_START_AFTERNOON;
}
