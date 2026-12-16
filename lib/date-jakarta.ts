// Batas hari Asia/Jakarta (WIB = UTC+7, tanpa DST) — B-14: filter
// "hari ini" tidak boleh bergantung zona waktu server (staging UTC,
// PC produksi bisa WIB — hasil berbeda untuk data yang sama).

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Awal hari ini (00:00 Asia/Jakarta) sebagai Date UTC. */
export function startOfTodayJakarta(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? 0);
  return new Date(
    Date.UTC(get('year'), get('month') - 1, get('day')) - WIB_OFFSET_MS,
  );
}

/** Akhir hari ini (23:59:59.999 Asia/Jakarta) sebagai Date UTC. */
export function endOfTodayJakarta(now = new Date()): Date {
  return new Date(startOfTodayJakarta(now).getTime() + 24 * 60 * 60 * 1000 - 1);
}
