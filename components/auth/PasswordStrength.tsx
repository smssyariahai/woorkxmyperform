'use client';

// Indikator kekuatan kata sandi (Fase 6, Q9) — tanpa dependensi.
// Skor 0–4: panjang ≥8, huruf besar+huruf kecil, angka, simbol.
// Dipakai wizard publik + /register (opsional). Bukan penilai entropi
// penuh — hanya panduan cepat untuk pengguna.
export function passwordStrengthScore(pw: string): number {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  return score;
}

const LABELS = ['Sangat lemah', 'Lemah', 'Cukup', 'Kuat', 'Sangat kuat'];
const BAR_COLORS = [
  'bg-red-500',
  'bg-orange-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-emerald-600',
];

export function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  const score = passwordStrengthScore(password);
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full ${i < score ? BAR_COLORS[score] : 'bg-slate-200 dark:bg-slate-700'}`}
          />
        ))}
      </div>
      <p className="mt-1 text-[12px] text-muted">
        Kekuatan kata sandi: <span className="font-semibold text-ink">{LABELS[score]}</span>
        {score < 3 && ' — gunakan minimal 10 karakter dengan huruf besar, angka, dan simbol.'}
      </p>
    </div>
  );
}
