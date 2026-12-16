/**
 * Umur sesi dari checkbox "Ingat saya" (Fase 5 audit UI/UX).
 *
 * Dulu checkbox itu mati: semua sesi berumur 30 hari apa pun pilihan
 * pengguna. Kini pilihan menentukan batas umur absolut sesi:
 *   - "Ingat saya" dicentang  -> 30 hari (perilaku lama).
 *   - Tidak dicentang         -> 12 jam, lalu wajib login lagi.
 * Batas disimpan sebagai klaim `sessionExpiresAt` di JWT saat login
 * dan ditegakkan callback jwt (menandai _expired, sama seperti
 * pencabutan tokenVersion Fase 2) — jadi cookie yang masih tersimpan
 * di browser tidak bisa dipakai melewati batas itu. Sesi lama tanpa
 * klaim ini tidak dibatasi (tidak ada logout massal saat fitur live).
 * Login Google tidak punya checkbox: memakai umur penuh 30 hari.
 */
export const REMEMBER_ME_MAX_AGE_SEC = 30 * 24 * 60 * 60;
export const DEFAULT_SESSION_MAX_AGE_SEC = 12 * 60 * 60;

/** Nilai form/credentials bisa boolean atau string "true"/"on". */
export function parseRememberMe(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === '1';
}

export function sessionMaxAgeSec(rememberMe: boolean): number {
  return rememberMe ? REMEMBER_ME_MAX_AGE_SEC : DEFAULT_SESSION_MAX_AGE_SEC;
}

/** Batas absolut (epoch ms) untuk sesi yang dimulai sekarang. */
export function sessionExpiresAt(rememberMe: boolean, nowMs: number = Date.now()): number {
  return nowMs + sessionMaxAgeSec(rememberMe) * 1000;
}

/** True bila klaim batas umur ada dan sudah terlewati. */
export function isSessionLifetimeExpired(
  expiresAt: unknown,
  nowMs: number = Date.now(),
): boolean {
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && nowMs > expiresAt;
}
