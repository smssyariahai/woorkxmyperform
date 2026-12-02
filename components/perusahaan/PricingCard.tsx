'use client';

// PricingCard customer-facing (Fase 6 Company Management 2.1) — kartu paket
// dari data AKTUAL master (GET /api/public/pricing). Satu-satunya sumber
// harga: lib/pricing-client.ts (priceForCycle / computePackageTotal) yang
// membaca kolom monthlyPrice/yearlyPrice katalog — TIDAK ada logika harga
// baru di sini. Dipakai tab Paket /perusahaan + wizard publik.
import { useState } from 'react';
import { formatIDR } from '@/lib/modular';
import {
  computePackageTotal,
  priceForCycle,
  type BillingCycle,
  type PricingCatalog,
  type PricingModuleRow,
  type PricingStorageTier,
  type PricingUserTier,
} from '@/lib/pricing-client';

/* ------------------------------------------------------------------ */
/* Toggle Bulanan / Tahunan (pola /register & OfficeWizard)            */
/* ------------------------------------------------------------------ */

export function BillingCycleToggle({
  value,
  onChange,
}: {
  value: BillingCycle;
  onChange: (c: BillingCycle) => void;
}) {
  return (
    <div className="inline-flex rounded-input border border-line p-1" role="group" aria-label="Siklus pembayaran">
      {(['MONTHLY', 'YEARLY'] as const).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          aria-pressed={value === c}
          className={`rounded-[8px] px-3 py-1.5 text-[13px] font-semibold transition-colors ${
            value === c ? 'bg-brand text-white shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          {c === 'MONTHLY' ? 'Bulanan' : 'Tahunan'}
        </button>
      ))}
    </div>
  );
}

/** Hemat tahunan vs 12x bulanan (hanya bila datanya memang lebih murah). */
export function yearlySavingsLabel(
  row: { monthlyPrice: number | null; yearlyPrice: number | null },
): string | null {
  if (row.monthlyPrice === null || row.yearlyPrice === null) return null;
  const twelve = row.monthlyPrice * 12;
  if (row.yearlyPrice >= twelve) return null;
  const pct = Math.round(((twelve - row.yearlyPrice) / twelve) * 100);
  return `Hemat ${pct}% vs bulanan`;
}

/* ------------------------------------------------------------------ */
/* PricingCard — satu tier (pengguna / storage) sebagai kartu          */
/* ------------------------------------------------------------------ */

export interface PricingCardProps {
  title: string;
  subtitle?: string;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  isCustomPrice?: boolean;
  cycle: BillingCycle;
  features: string[];
  /** Detail tambahan (ditampilkan saat "Lihat detail"). */
  details?: string[];
  isCurrent?: boolean;
  isSelected?: boolean;
  selectLabel?: string;
  /** Tombol pilih nonaktif (mis. storage tidak memenuhi minimum). */
  selectDisabled?: boolean;
  onSelect?: () => void;
  /** Mode bandingkan: checkbox "Bandingkan" + state-nya. */
  compareChecked?: boolean;
  onCompareChange?: (checked: boolean) => void;
}

export function PricingCard({
  title,
  subtitle,
  monthlyPrice,
  yearlyPrice,
  isCustomPrice,
  cycle,
  features,
  details,
  isCurrent,
  isSelected,
  selectLabel,
  selectDisabled,
  onSelect,
  compareChecked,
  onCompareChange,
}: PricingCardProps) {
  const [showDetail, setShowDetail] = useState(false);
  const amount = priceForCycle({ monthlyPrice, yearlyPrice }, cycle);
  const custom = isCustomPrice || amount === null;
  const savings = yearlySavingsLabel({ monthlyPrice, yearlyPrice });

  return (
    <div
      className={`flex flex-col rounded-card border p-4 ${
        isSelected
          ? 'border-brand bg-brand/5 ring-1 ring-brand'
          : 'border-line bg-white dark:bg-slate-900'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p>}
        </div>
        {isCurrent && <span className="badge-green shrink-0">Dipakai</span>}
      </div>

      <p className="mt-3">
        {custom ? (
          <span className="text-[16px] font-bold text-ink">Harga khusus</span>
        ) : (
          <>
            <span className="text-[20px] font-bold text-ink">{formatIDR(amount as number)}</span>
            <span className="text-[13px] text-muted">
              /{cycle === 'YEARLY' ? 'tahun' : 'bulan'}
            </span>
          </>
        )}
      </p>
      {cycle === 'YEARLY' && savings && !custom && (
        <p className="mt-0.5 text-[12px] font-semibold text-emerald-600">{savings}</p>
      )}
      {custom && (
        <p className="mt-0.5 text-[12px] text-muted">Harga dinegosiasikan dengan Master.</p>
      )}

      <ul className="mt-3 space-y-1.5 text-[13px] text-ink">
        {features.map((f) => (
          <li key={f} className="flex gap-2">
            <span aria-hidden className="text-emerald-600">✓</span>
            <span>{f}</span>
          </li>
        ))}
      </ul>

      {details && details.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowDetail((v) => !v)}
            className="text-[13px] font-semibold text-brand hover:underline"
            aria-expanded={showDetail}
          >
            {showDetail ? 'Sembunyikan detail' : 'Lihat detail'}
          </button>
          {showDetail && (
            <ul className="mt-2 space-y-1.5 border-t border-line pt-2 text-[13px] text-muted">
              {details.map((d) => (
                <li key={d} className="flex gap-2">
                  <span aria-hidden>•</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {onSelect && (
          <button
            type="button"
            onClick={onSelect}
            disabled={isCurrent || selectDisabled}
            className={isSelected ? 'btn-primary !py-2 text-[13px]' : 'btn-secondary !py-2 text-[13px]'}
          >
            {isCurrent ? 'Paket aktif' : isSelected ? 'Dipilih' : (selectLabel ?? 'Pilih paket')}
          </button>
        )}
        {onCompareChange && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-muted">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#087BFF]"
              checked={compareChecked ?? false}
              onChange={(e) => onCompareChange(e.target.checked)}
            />
            Bandingkan
          </label>
        )}
      </div>
    </div>
  );
}

export function userTierFeatures(t: PricingUserTier): string[] {
  const f: string[] = [];
  f.push(t.maxUsers !== null ? `S.d. ${t.maxUsers} pengguna` : 'Pengguna tanpa batas');
  f.push(`Storage minimum ${t.minStorageGb} GB`);
  return f;
}

export function storageTierFeatures(t: PricingStorageTier): string[] {
  return [
    t.capacityGb !== null ? `Kapasitas ${t.capacityGb} GB` : 'Kapasitas di atas 2 TB',
  ];
}

/* ------------------------------------------------------------------ */
/* Tabel bandingkan tier pengguna (maks 3)                             */
/* ------------------------------------------------------------------ */

export function PackageCompareTable({
  tiers,
  cycle,
}: {
  tiers: PricingUserTier[];
  cycle: BillingCycle;
}) {
  if (tiers.length < 2) return null;
  const rows: { label: string; value: (t: PricingUserTier) => string }[] = [
    {
      label: 'Harga',
      value: (t) => {
        const a = priceForCycle(t, cycle);
        if (t.isCustomPrice || a === null) return 'Harga khusus';
        return `${formatIDR(a)}/${cycle === 'YEARLY' ? 'tahun' : 'bulan'}`;
      },
    },
    {
      label: 'Batas pengguna',
      value: (t) => (t.maxUsers !== null ? `S.d. ${t.maxUsers} pengguna` : 'Tanpa batas'),
    },
    {
      label: 'Storage minimum',
      value: (t) => `${t.minStorageGb} GB`,
    },
  ];
  return (
    <div className="overflow-x-auto rounded-card border border-line">
      <table className="w-full min-w-[480px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line bg-canvas">
            <th className="px-3 py-2 font-semibold text-muted">Perbandingan</th>
            {tiers.map((t) => (
              <th key={t.id} className="px-3 py-2 font-bold text-ink">{t.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-line last:border-0">
              <td className="px-3 py-2 text-muted">{r.label}</td>
              {tiers.map((t) => (
                <td key={t.id} className="px-3 py-2 font-medium text-ink">{r.value(t)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ringkasan total paket (dasar + PPN + total) — dipakai wizard +      */
/* tab Paket saat mengajukan perubahan.                                 */
/* ------------------------------------------------------------------ */

export function PackageTotalCard({
  catalog,
  userTierId,
  storageTierId,
  moduleKeys,
  billingCycle,
}: {
  catalog: PricingCatalog;
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: BillingCycle;
}) {
  const total = computePackageTotal(catalog, { userTierId, storageTierId, moduleKeys, billingCycle });
  const hasSelection = Boolean(userTierId || storageTierId || moduleKeys.length > 0);
  if (!hasSelection) {
    return (
      <p className="text-sm text-muted">Pilih tier pengguna dan tier storage untuk melihat total harga.</p>
    );
  }
  return (
    <div className="rounded-input bg-canvas px-3 py-2 text-[13px]">
      {total.custom && (
        <p className="font-semibold text-ink">Harga khusus (hubungi Master) — total akan dinegosiasikan.</p>
      )}
      {total.items.map((it) => (
        <p key={it.label} className="mt-1 flex justify-between text-muted">
          <span>{it.label}</span>
          <span>{it.amount === null ? 'Harga khusus' : formatIDR(it.amount)}</span>
        </p>
      ))}
      <p className="mt-1 flex justify-between text-muted">
        <span>PPN ({Math.round((catalog.settings.ppnRateBps ?? 1100) / 100)}%)</span>
        <span>{formatIDR(total.ppn)}</span>
      </p>
      <p className="mt-1 flex justify-between border-t border-line pt-1 font-bold text-ink">
        <span>Total {billingCycle === 'YEARLY' ? 'per tahun' : 'per bulan'}</span>
        <span>{formatIDR(total.total)}</span>
      </p>
    </div>
  );
}

/** Modul sebagai daftar harga (dipakai tab Paket + wizard). */
export function ModulePriceList({
  modules,
  cycle,
  selected,
  onToggle,
}: {
  modules: PricingModuleRow[];
  cycle: BillingCycle;
  selected?: string[];
  onToggle?: (key: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      {modules.map((m) => {
        const amount = priceForCycle(m, cycle);
        const checked = selected?.includes(m.moduleKey) ?? false;
        return (
          <p key={m.moduleKey} className="flex items-center justify-between gap-3 text-[13px]">
            <span className="flex items-center gap-2 text-ink">
              {onToggle && (
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#087BFF]"
                  checked={checked}
                  onChange={() => onToggle(m.moduleKey)}
                />
              )}
              {m.name}
            </span>
            <span className="shrink-0 text-muted">
              {amount === null ? 'Harga khusus' : `${formatIDR(amount)}/${cycle === 'YEARLY' ? 'thn' : 'bln'}`}
            </span>
          </p>
        );
      })}
    </div>
  );
}
