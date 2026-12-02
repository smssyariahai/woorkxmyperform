'use client';

// Tiga persetujuan terpisah (Fase 6 Company Management 2.1) — S&K, privasi,
// dan paket. Menggantikan 1 checkbox umum di /register (audit §2.6).
// Teks/tautan menunjuk ke halaman yang BENAR-BENAR ADA
// (/syarat-ketentuan, /kebijakan-privasi) — jangan ubah href tanpa
// memastikan halaman tujuannya ada. Dipakai /register + wizard publik.
import Link from 'next/link';

export interface ConsentsValue {
  terms: boolean;
  privacy: boolean;
  package: boolean;
}

export const EMPTY_CONSENTS: ConsentsValue = {
  terms: false,
  privacy: false,
  package: false,
};

export function allConsentsChecked(c: ConsentsValue): boolean {
  return c.terms && c.privacy && c.package;
}

function ConsentRow({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-input border border-line bg-canvas px-4 py-3 text-[13px] text-ink">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#087BFF]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

export function ConsentCheckboxes({
  value,
  onChange,
  packageSummary,
}: {
  value: ConsentsValue;
  onChange: (v: ConsentsValue) => void;
  /** Ringkasan paket yang dipilih, mis. "Tier 25 pengguna + Storage 100 GB, Bulanan". */
  packageSummary?: string;
}) {
  const patch = (p: Partial<ConsentsValue>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-2">
      <ConsentRow checked={value.terms} onChange={(v) => patch({ terms: v })}>
        <span>
          <span className="font-semibold">Saya menyetujui Syarat &amp; Ketentuan WOORK. </span>
          Saya telah membaca dan memahami{' '}
          <Link href="/syarat-ketentuan" target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
            Syarat &amp; Ketentuan
          </Link>{' '}
          yang berlaku untuk pendaftaran dan penggunaan layanan WOORK.
        </span>
      </ConsentRow>
      <ConsentRow checked={value.privacy} onChange={(v) => patch({ privacy: v })}>
        <span>
          <span className="font-semibold">Saya menyetujui Kebijakan Privasi WOORK. </span>
          Saya memahami bagaimana WOORK mengumpulkan, memakai, dan melindungi
          data perusahaan dan data pribadi saya sesuai{' '}
          <Link href="/kebijakan-privasi" target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
            Kebijakan Privasi
          </Link>
          .
        </span>
      </ConsentRow>
      <ConsentRow checked={value.package} onChange={(v) => patch({ package: v })}>
        <span>
          <span className="font-semibold">Saya menyetujui paket langganan yang dipilih. </span>
          {packageSummary ? (
            <>
              Saya memilih paket <span className="font-semibold">{packageSummary}</span> dan
              memahami harga, PPN, dan cara pembayaran (transfer bank dengan kode unik
              pada invoice yang diterbitkan setelah pendaftaran disetujui).
            </>
          ) : (
            <>
              Saya memahami harga, PPN, dan cara pembayaran paket yang dipilih (transfer
              bank dengan kode unik pada invoice yang diterbitkan setelah pendaftaran
              disetujui).
            </>
          )}
        </span>
      </ConsentRow>
    </div>
  );
}
