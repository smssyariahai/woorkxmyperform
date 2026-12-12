// CSAT WhatsApp Fase 4 — definisi + validasi murni (client-safe).
//
// Urutan keputusan yang didefinisikan eksplisit:
// 1. Survei HANYA bila kantor opt-in (InboxSettings.csatEnabled,
//    default MATI), percakapan WhatsApp baru bertransisi ke RESOLVED,
//    pelanggan punya nomor WA valid dan tidak opt-out.
// 2. Cooldown per pelanggan (csatCooldownDays, default 7): survei
//    SENT/ANSWERED/FAILED terakhir dalam cooldown = lewati (SKIPPED
//    tidak dibuat beruntun; alasan dikembalikan ke pemanggil/log).
//    Resolved berulang tidak spam.
// 3. CSAT adalah pesan transaksional penutup: tetap dikirim walau di
//    luar jam kerja dan walau botEnabled=false (agen yang menyelesaikan
//    justru pemicunya). Handover tidak dibatalkan oleh CSAT.
// 4. Jendela jawab csatWindowHours (default 72 jam). Di dalam jendela,
//    balasan rating 1-5 ditangkap SEBELUM otomasi/BotFlow/AI/auto-
//    responder. Balasan non-rating TIDAK terjebak: diteruskan ke
//    orkestrasi normal dan survei tetap menunggu sampai kedaluwarsa.
// 5. Setelah rating tercatat, ucapan terima kasih singkat dikirim;
//    kegagalannya tidak membatalkan skor.

export const DEFAULT_CSAT_QUESTION =
  'Terima kasih sudah menghubungi kami. Bagaimana penilaian Anda untuk layanan kami? Balas dengan angka 1 (sangat tidak puas) sampai 5 (sangat puas).';

export interface CsatSettingsValue {
  csatEnabled: boolean;
  csatQuestion: string;
  csatCooldownDays: number;
  csatWindowHours: number;
}

export function defaultCsatSettings(): CsatSettingsValue {
  return {
    csatEnabled: false,
    csatQuestion: DEFAULT_CSAT_QUESTION,
    csatCooldownDays: 7,
    csatWindowHours: 72,
  };
}

export function csatSettingsFromRow(row: any | null | undefined): CsatSettingsValue {
  if (!row) return defaultCsatSettings();
  return {
    csatEnabled: row.csatEnabled === true,
    csatQuestion:
      typeof row.csatQuestion === 'string' && row.csatQuestion.trim()
        ? row.csatQuestion
        : DEFAULT_CSAT_QUESTION,
    csatCooldownDays: Number.isInteger(row.csatCooldownDays) ? row.csatCooldownDays : 7,
    csatWindowHours: Number.isInteger(row.csatWindowHours) ? row.csatWindowHours : 72,
  };
}

/** Validasi setting CSAT dari klien. Null bila invalid. */
export function validateCsatSettings(input: unknown): CsatSettingsValue | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (typeof raw.csatEnabled !== 'boolean') return null;
  let question = DEFAULT_CSAT_QUESTION;
  if (raw.csatQuestion !== undefined && raw.csatQuestion !== null && raw.csatQuestion !== '') {
    if (typeof raw.csatQuestion !== 'string') return null;
    question = raw.csatQuestion.trim();
    if (!question || question.length > 1000) return null;
  }
  const cooldown = raw.csatCooldownDays === undefined ? 7 : Number(raw.csatCooldownDays);
  if (!Number.isInteger(cooldown) || cooldown < 1 || cooldown > 90) return null;
  const windowHours = raw.csatWindowHours === undefined ? 72 : Number(raw.csatWindowHours);
  if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > 720) return null;
  return {
    csatEnabled: raw.csatEnabled,
    csatQuestion: question,
    csatCooldownDays: cooldown,
    csatWindowHours: windowHours,
  };
}

/**
 * Parse balasan rating: "5", "5/5", "4 terima kasih", "⭐⭐⭐⭐".
 * Angka di tengah kalimat ("saya pesan 5") BUKAN rating. Null bila
 * bukan rating — pemanggil meneruskan pesan ke orkestrasi normal.
 */
export function parseCsatRating(
  text: string,
): { score: number; comment: string | null } | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const stars = t.match(/^(⭐|★|\*)+$/u);
  if (stars) {
    const count = [...t].filter((c) => c === '⭐' || c === '★' || c === '*').length;
    return count >= 1 && count <= 5 ? { score: count, comment: null } : null;
  }
  const m = t.match(/^([1-5])(?:\s*\/\s*5)?(?:\s*[-–—:,.]?\s*(.*))?$/s);
  if (!m) return null;
  const rest = (m[2] ?? '').trim();
  // Sisa yang diawali angka lain ("5 3") bukan rating yang jelas.
  if (/^\d/.test(rest)) return null;
  return { score: Number(m[1]), comment: rest ? rest.slice(0, 1000) : null };
}
