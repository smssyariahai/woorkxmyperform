// Fondasi agregat laporan Fase 4 (Inbox + CRM dipakai bersama):
// rentang tanggal tervalidasi dengan zona waktu Indonesia eksplisit.
//
// Definisi bersama (ditampilkan juga di UI laporan):
// - Tanggal filter = hari kalender di zona waktu kantor
//   (Asia/Jakarta | Asia/Makassar | Asia/Jayapura), inklusif dua ujung:
//   [from 00:00 zona itu, to+1hari 00:00 zona itu).
// - Rentang maksimum 366 hari; from > to / tanggal rusak = invalid
//   (route menjawab 422, bukan diam-diam mengabaikan).
// - Tanpa parameter: 30 hari terakhir termasuk hari ini (zona kantor).
// Modul murni (tanpa DB) — aman diimpor client untuk label definisi.

export const REPORT_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type ReportTimezone = (typeof REPORT_TIMEZONES)[number];

/** Offset tetap zona Indonesia (tidak ada DST). */
const TZ_OFFSET_MINUTES: Record<ReportTimezone, number> = {
  'Asia/Jakarta': 7 * 60,
  'Asia/Makassar': 8 * 60,
  'Asia/Jayapura': 9 * 60,
};

export function isReportTimezone(v: unknown): v is ReportTimezone {
  return typeof v === 'string' && (REPORT_TIMEZONES as readonly string[]).includes(v);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateString(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Awal hari kalender `dateStr` di zona itu, sebagai instant UTC. */
export function startOfDayInTimezone(dateStr: string, tz: ReportTimezone): Date {
  const base = new Date(`${dateStr}T00:00:00.000Z`).getTime();
  return new Date(base - TZ_OFFSET_MINUTES[tz] * 60_000);
}

/** Tanggal kalender (YYYY-MM-DD) dari instant di zona itu. */
export function dateStringInTimezone(instant: Date, tz: ReportTimezone): string {
  return new Date(instant.getTime() + TZ_OFFSET_MINUTES[tz] * 60_000)
    .toISOString()
    .slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface ReportRange {
  /** YYYY-MM-DD inklusif. */
  from: string;
  to: string;
  timezone: ReportTimezone;
  /** Instant UTC awal `from` di zona kantor. */
  start: Date;
  /** Instant UTC awal hari setelah `to` (eksklusif). */
  endExclusive: Date;
  days: number;
}

export type ParseRangeResult =
  | { ok: true; range: ReportRange }
  | { ok: false; error: string };

/**
 * Parse query from/to/tz. tz tidak dikenal = invalid (eksplisit, bukan
 * fallback diam-diam). from/to harus berpasangan bila salah satu diisi.
 */
export function parseReportRange(
  sp: URLSearchParams,
  opts?: { now?: Date; defaultTimezone?: string },
): ParseRangeResult {
  const now = opts?.now ?? new Date();
  const tzRaw = sp.get('tz')?.trim() || opts?.defaultTimezone || 'Asia/Jakarta';
  if (!isReportTimezone(tzRaw)) {
    return { ok: false, error: 'Zona waktu tidak valid. Gunakan Asia/Jakarta, Asia/Makassar, atau Asia/Jayapura.' };
  }
  const tz = tzRaw;
  let from = sp.get('from')?.trim() || '';
  let to = sp.get('to')?.trim() || '';
  if (!from && !to) {
    to = dateStringInTimezone(now, tz);
    from = addDays(to, -29);
  } else if (!from || !to) {
    return { ok: false, error: 'Tanggal awal dan akhir harus diisi berpasangan.' };
  }
  if (!isValidDateString(from) || !isValidDateString(to)) {
    return { ok: false, error: 'Format tanggal harus YYYY-MM-DD dan tanggalnya nyata.' };
  }
  if (from > to) return { ok: false, error: 'Tanggal awal tidak boleh setelah tanggal akhir.' };
  const days =
    Math.round(
      (new Date(`${to}T00:00:00.000Z`).getTime() -
        new Date(`${from}T00:00:00.000Z`).getTime()) /
        86_400_000,
    ) + 1;
  if (days > 366) return { ok: false, error: 'Rentang laporan maksimal 366 hari.' };
  return {
    ok: true,
    range: {
      from,
      to,
      timezone: tz,
      start: startOfDayInTimezone(from, tz),
      endExclusive: startOfDayInTimezone(addDays(to, 1), tz),
      days,
    },
  };
}

/** Where Prisma untuk kolom DateTime dalam rentang. */
export function rangeWhere(range: ReportRange): { gte: Date; lt: Date } {
  return { gte: range.start, lt: range.endExclusive };
}

export interface DurationStats {
  /** Jumlah sampel yang benar-benar terukur. */
  sampleCount: number;
  /** Rata-rata detik; null bila tidak ada sampel (tidak tersedia). */
  avgSeconds: number | null;
  medianSeconds: number | null;
  minSeconds: number | null;
  maxSeconds: number | null;
}

/** Statistik durasi jujur: tanpa sampel = null semua, bukan 0 karangan. */
export function durationStats(secondsList: number[]): DurationStats {
  const xs = secondsList.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (xs.length === 0) {
    return { sampleCount: 0, avgSeconds: null, medianSeconds: null, minSeconds: null, maxSeconds: null };
  }
  const mid = Math.floor(xs.length / 2);
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return {
    sampleCount: xs.length,
    avgSeconds: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
    medianSeconds: Math.round(median),
    minSeconds: Math.round(xs[0]),
    maxSeconds: Math.round(xs[xs.length - 1]),
  };
}

/** Label durasi Indonesia ringkas; null = "Tidak tersedia". */
export function formatDurationId(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Tidak tersedia';
  if (seconds < 60) return `${Math.round(seconds)} dtk`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} mnt`;
  if (seconds < 86_400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return m ? `${h} jam ${m} mnt` : `${h} jam`;
  }
  const d = Math.floor(seconds / 86_400);
  const h = Math.round((seconds % 86_400) / 3600);
  return h ? `${d} hari ${h} jam` : `${d} hari`;
}

export const METRIC_DEFINITIONS = {
  inboxFirstResponse:
    'Waktu respons pertama: dari pesan pelanggan pertama sampai balasan pertama agen/Woo (pesan sistem dan pertanyaan CSAT tidak dihitung), untuk percakapan yang pesan pelanggan pertamanya dalam rentang.',
  inboxResolution:
    'Waktu penyelesaian: dari pesan pelanggan pertama sampai transisi terakhir ke Selesai yang tercatat. Percakapan selesai lama tanpa catatan waktu transisi ditampilkan tidak tersedia, tidak dihitung dari tebakan.',
  inboxBacklog:
    'Backlog: percakapan berstatus Baru/Proses saat laporan dibuat (bukan dalam rentang), mengikuti filter kanal/agen/label.',
  crmPipelineValue:
    'Nilai pipeline: jumlah nilai deal berstatus Berjalan (OPEN). Deal tanpa nilai dihitung jumlahnya, nilainya 0 dan ditandai terpisah.',
  crmConversion:
    'Konversi antar-stage: dari riwayat perubahan stage yang tercatat dalam rentang — berapa lead yang masuk stage ini dan berapa yang lanjut ke stage berikutnya. Riwayat lama hanya ada dari aktivitas yang terbukti; tanpa riwayat, konversi tidak tersedia.',
  csat:
    'CSAT: rata-rata skor 1-5 dari survei WhatsApp yang dijawab dalam rentang (berdasar waktu jawaban).',
} as const;
