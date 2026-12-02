// Hitung harga paket — CLIENT-SAFE (tanpa Prisma; dipakai PricingCard,
// PackageTab, wizard publik, RegistrationForm).
// Sumber harga SATU: GET /api/public/pricing (lib/pricing-catalog.ts di
// server). Harga tahunan memakai kolom yearlyPrice apa adanya (bukan 10x)
// — sama seperti computeBasePrice di server. PPN dari settings katalog.
export interface PricingUserTier {
  id: string;
  name: string;
  maxUsers: number | null;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  isCustomPrice: boolean;
  minStorageGb: number;
  sortOrder?: number;
}

export interface PricingStorageTier {
  id: string;
  name: string;
  capacityGb: number | null;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  isCustomPrice: boolean;
  sortOrder?: number;
}

export interface PricingModuleRow {
  id?: string;
  moduleKey: string;
  name: string;
  monthlyPrice: number;
  yearlyPrice: number;
}

export interface PricingCatalog {
  userTiers: PricingUserTier[];
  storageTiers: PricingStorageTier[];
  modules: PricingModuleRow[];
  settings: { ppnRateBps: number; invoiceValidityHours?: number; trialEnabled: boolean };
}

export type BillingCycle = 'MONTHLY' | 'YEARLY';

export function priceForCycle(
  row: { monthlyPrice: number | null; yearlyPrice: number | null },
  cycle: BillingCycle,
): number | null {
  return cycle === 'YEARLY' ? row.yearlyPrice : row.monthlyPrice;
}

export interface PackageTotalItem {
  label: string;
  /** null = harga khusus (dinego dengan Master), tidak masuk total. */
  amount: number | null;
}

export interface PackageTotal {
  items: PackageTotalItem[];
  base: number;
  ppn: number;
  total: number;
  custom: boolean;
}

export function computePackageTotal(
  catalog: PricingCatalog,
  sel: {
    userTierId: string;
    storageTierId: string;
    moduleKeys: string[];
    billingCycle: BillingCycle;
  },
): PackageTotal {
  const items: PackageTotalItem[] = [];
  let base = 0;
  let custom = false;
  const push = (label: string, amount: number | null) => {
    items.push({ label, amount });
    if (amount === null) custom = true;
    else base += amount;
  };
  const userTier = catalog.userTiers.find((t) => t.id === sel.userTierId);
  if (userTier) push(userTier.name, priceForCycle(userTier, sel.billingCycle));
  const storageTier = catalog.storageTiers.find((t) => t.id === sel.storageTierId);
  if (storageTier) push(storageTier.name, priceForCycle(storageTier, sel.billingCycle));
  for (const key of sel.moduleKeys) {
    const m = catalog.modules.find((x) => x.moduleKey === key);
    if (m) push(m.name, priceForCycle(m, sel.billingCycle));
  }
  const ppn = Math.round((base * (catalog.settings.ppnRateBps ?? 1100)) / 10000);
  return { items, base, ppn, total: base + ppn, custom };
}

/** Label harga satu baris katalog untuk siklus yang dipilih. */
export function priceLabel(
  row: { monthlyPrice: number | null; yearlyPrice: number | null; isCustomPrice?: boolean },
  cycle: BillingCycle,
): string {
  const amount = priceForCycle(row, cycle);
  if (row.isCustomPrice || amount === null) return 'Harga khusus';
  const formatted = `Rp${amount.toLocaleString('id-ID')}`;
  return cycle === 'YEARLY' ? `${formatted}/thn` : `${formatted}/bln`;
}
