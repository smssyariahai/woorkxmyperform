// Indikator langkah pendaftaran — komponen bersama (Fase 7 tambahan,
// restyle stepper 2026-12-02). Dipakai RegistrationForm (/register,
// 4 langkah) DAN PublicCompanyWizard (5 langkah) supaya tampilannya
// konsisten — satu sumber, tanpa duplikasi markup.
//
// Tampilan (mengikuti referensi user):
// - Garis penghubung horizontal; lingkaran tepat di atas garis
//   (tengah-tengah tiap segmen); label kecil di BAWAH tiap lingkaran,
//   rata tengah, font medium — aktif = teks gelap, sisanya muted.
// - Langkah selesai = lingkaran biru isi + centang putih ✓ (bukan angka).
// - Langkah aktif = lingkaran biru + angka putih, menonjol (ring).
// - Langkah berikut = lingkaran abu-abu + angka.
// - Segmen garis sampai langkah aktif = biru, sesudahnya = abu-abu.
// - Label SELALU tampil, termasuk mobile (boleh wrap 2 baris).
// - Teks "Langkah X dari N" kecil di bawah stepper.
// - Hanya tampilan: nama/jumlah langkah + alur/validasi TIDAK diubah.
//   Bila onStepClick diberikan, lingkaran langkah yang sudah dicapai
//   menjadi tombol kembali (perilaku wizard lama dipertahankan).
'use client';

export function RegistrationStepper({
  steps,
  currentStep,
  onStepClick,
  maxReachableStep,
}: {
  steps: string[];
  /** Langkah aktif saat ini (1-based). */
  currentStep: number;
  /** Bila diberikan, lingkaran langkah yang sudah dicapai bisa diklik. */
  onStepClick?: (step: number) => void;
  /** Langkah terjauh yang boleh diklik (default: langkah aktif). */
  maxReachableStep?: number;
}) {
  const total = steps.length;
  const current = Math.min(Math.max(currentStep, 1), total);
  const reachable = maxReachableStep ?? current;
  // Garis berjalan dari tengah lingkaran pertama ke tengah lingkaran
  // terakhir: inset kiri/kanan = setengah lebar satu sel.
  const inset = `${50 / total}%`;
  // Segmen biru: dari awal garis sampai tengah lingkaran aktif.
  const blueWidth = total > 1 ? `${((current - 1) / (total - 1)) * 100}%` : '0%';

  return (
    <div>
      <div className="relative">
        {/* Garis penghubung (di belakang lingkaran). */}
        <div
          aria-hidden
          className="absolute top-4 h-0.5"
          style={{ left: inset, right: inset }}
        >
          <div className="absolute inset-0 bg-slate-200 dark:bg-slate-700" />
          <div
            className="absolute inset-y-0 left-0 bg-brand transition-all duration-300"
            style={{ width: blueWidth }}
          />
        </div>
        <ol className="relative flex">
          {steps.map((label, i) => {
            const n = i + 1;
            const done = n < current;
            const active = n === current;
            const clickable = !!onStepClick && n <= reachable;
            const circleClassName = `flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
              done
                ? 'bg-brand text-white'
                : active
                  ? 'bg-brand text-white ring-4 ring-brand/15'
                  : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-300'
            }`;
            const labelClassName = `mt-2 text-center text-[11px] font-medium leading-tight line-clamp-2 sm:text-xs ${
              active ? 'text-ink' : 'text-muted'
            }`;
            return (
              <li key={label} className="flex flex-1 flex-col items-center px-0.5">
                {clickable ? (
                  <button
                    type="button"
                    onClick={() => onStepClick?.(n)}
                    className={circleClassName}
                    aria-current={active ? 'step' : undefined}
                    aria-label={`Ke langkah ${n}: ${label}`}
                  >
                    {done ? '✓' : n}
                  </button>
                ) : (
                  <span
                    className={circleClassName}
                    aria-current={active ? 'step' : undefined}
                  >
                    {done ? '✓' : n}
                  </span>
                )}
                <span className={labelClassName}>{label}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <p className="mt-3 text-center text-[12px] text-muted">
        Langkah {current} dari {total}
      </p>
    </div>
  );
}
