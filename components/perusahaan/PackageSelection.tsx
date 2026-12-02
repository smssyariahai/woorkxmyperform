'use client';

// Pemilih paket bersama (Fase 6) — dipakai wizard publik (langkah Paket)
// + tab Paket /perusahaan (form "Ajukan Perubahan Paket"). Satu sumber UI
// pemilihan paket: kartu tier pengguna + kartu tier storage + modul +
// toggle siklus + total live (PPN). TIDAK mengubah paket — hasilnya hanya
// nilai pilihan; yang menyimpan/menerapkan adalah pemanggil (wizard:
// pendaftaran; tab Paket: permintaan ke Master).
import { useState } from 'react';
import {
  BillingCycleToggle,
  ModulePriceList,
  PackageCompareTable,
  PackageTotalCard,
  PricingCard,
  storageTierFeatures,
  userTierFeatures,
} from './PricingCard';
import type {
  BillingCycle,
  PricingCatalog,
} from '@/lib/pricing-client';

export interface PackageSelectionValue {
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: BillingCycle;
}

export function PackageSelection({
  catalog,
  value,
  onChange,
  currentUserTierName,
  currentStorageTierName,
  errors,
}: {
  catalog: PricingCatalog;
  value: PackageSelectionValue;
  onChange: (v: PackageSelectionValue) => void;
  currentUserTierName?: string | null;
  currentStorageTierName?: string | null;
  errors?: Record<string, string>;
}) {
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const patch = (p: Partial<PackageSelectionValue>) => onChange({ ...value, ...p });
  const toggleModule = (key: string) =>
    patch({
      moduleKeys: value.moduleKeys.includes(key)
        ? value.moduleKeys.filter((k) => k !== key)
        : [...value.moduleKeys, key],
    });
  const toggleCompare = (id: string, checked: boolean) =>
    setCompareIds((cur) => {
      if (checked) return [...new Set([...cur, id])].slice(0, 3);
      return cur.filter((x) => x !== id);
    });
  const compareTiers = catalog.userTiers.filter((t) => compareIds.includes(t.id));
  const minStorage =
    catalog.userTiers.find((t) => t.id === value.userTierId)?.minStorageGb ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-bold text-ink">Siklus pembayaran</h3>
        <BillingCycleToggle
          value={value.billingCycle}
          onChange={(c) => patch({ billingCycle: c })}
        />
      </div>

      <div>
        <h3 className="text-[14px] font-bold text-ink">Tier Pengguna</h3>
        {errors?.userTierId && <p className="mt-1 text-[12px] text-danger">{errors.userTierId}</p>}
        <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.userTiers.map((t) => (
            <PricingCard
              key={t.id}
              title={t.name}
              subtitle={t.maxUsers !== null ? `S.d. ${t.maxUsers} pengguna` : 'Pengguna tanpa batas'}
              monthlyPrice={t.monthlyPrice}
              yearlyPrice={t.yearlyPrice}
              isCustomPrice={t.isCustomPrice}
              cycle={value.billingCycle}
              features={userTierFeatures(t)}
              details={[
                `Storage minimum ${t.minStorageGb} GB — pilih tier storage minimal sebesar ini di bawah.`,
                'Harga sudah termasuk acuan PPN (lihat total di bawah).',
              ]}
              isCurrent={currentUserTierName === t.name}
              isSelected={value.userTierId === t.id}
              onSelect={() => patch({ userTierId: t.id })}
              compareChecked={compareIds.includes(t.id)}
              onCompareChange={(checked) => toggleCompare(t.id, checked)}
            />
          ))}
        </div>
        {compareTiers.length >= 2 && (
          <div className="mt-3">
            <PackageCompareTable tiers={compareTiers} cycle={value.billingCycle} />
          </div>
        )}
      </div>

      <div>
        <h3 className="text-[14px] font-bold text-ink">Tier Storage</h3>
        {minStorage > 0 && (
          <p className="mt-0.5 text-[12.5px] text-muted">
            Tier pengguna yang dipilih mensyaratkan storage minimal {minStorage} GB.
          </p>
        )}
        {errors?.storageTierId && <p className="mt-1 text-[12px] text-danger">{errors.storageTierId}</p>}
        <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.storageTiers.map((t) => {
            const disabled = t.capacityGb !== null && t.capacityGb < minStorage;
            return (
              <PricingCard
                key={t.id}
                title={t.name}
                subtitle={t.capacityGb !== null ? `${t.capacityGb} GB` : 'Di atas 2 TB'}
                monthlyPrice={t.monthlyPrice}
                yearlyPrice={t.yearlyPrice}
                isCustomPrice={t.isCustomPrice}
                cycle={value.billingCycle}
                features={storageTierFeatures(t)}
                details={disabled ? [`Tidak memenuhi storage minimum ${minStorage} GB untuk tier ini.`] : undefined}
                isCurrent={currentStorageTierName === t.name}
                isSelected={value.storageTierId === t.id}
                onSelect={() => patch({ storageTierId: t.id })}
                selectDisabled={disabled}
                selectLabel={disabled ? 'Tidak memenuhi minimum' : undefined}
              />
            );
          })}
        </div>
      </div>

      <div>
        <h3 className="text-[14px] font-bold text-ink">Modul</h3>
        {errors?.moduleKeys && <p className="mt-1 text-[12px] text-danger">{errors.moduleKeys}</p>}
        <div className="mt-2 rounded-card border border-line p-4">
          <ModulePriceList
            modules={catalog.modules}
            cycle={value.billingCycle}
            selected={value.moduleKeys}
            onToggle={toggleModule}
          />
        </div>
      </div>

      <div>
        <h3 className="text-[14px] font-bold text-ink">Total harga</h3>
        <div className="mt-2">
          <PackageTotalCard
            catalog={catalog}
            userTierId={value.userTierId}
            storageTierId={value.storageTierId}
            moduleKeys={value.moduleKeys}
            billingCycle={value.billingCycle}
          />
        </div>
      </div>
    </div>
  );
}
