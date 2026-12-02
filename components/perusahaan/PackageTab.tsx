'use client';

// Tab Paket (Fase 2 Company Management 2.1) — TAMPILAN SAJA (read-only).
// Data nyata: paket aktif tenant dari GET /api/perusahaan/profil +
// katalog dari GET /api/public/pricing. Perubahan paket (ganti tier /
// modul / siklus) adalah wewenang Administrator Pusat (via /admin) —
// di sini TIDAK ada tombol beli/ubah (PricingCard + CTA pembayaran
// adalah Fase 6).

import { useEffect, useState } from 'react';
import { formatIDR } from '@/lib/modular';
import { apiJson, type SubscriptionInfo } from './PerusahaanClient';

interface Catalog {
  userTiers: {
    id: string;
    name: string;
    maxUsers: number | null;
    monthlyPrice: number | null;
    yearlyPrice: number | null;
    isCustomPrice: boolean;
    minStorageGb: number;
  }[];
  storageTiers: {
    id: string;
    name: string;
    capacityGb: number | null;
    monthlyPrice: number | null;
    yearlyPrice: number | null;
    isCustomPrice: boolean;
  }[];
  modules: { moduleKey: string; name: string; monthlyPrice: number; yearlyPrice: number }[];
  settings: { ppnRateBps: number; trialEnabled: boolean };
}

const LIFECYCLE_LABEL: Record<string, string> = {
  TRIAL: 'Trial',
  AKTIF: 'Aktif',
  MENUNGGAK: 'Menunggak',
  SUSPENDED: 'Ditangguhkan',
  GRACE: 'Masa Tenggang',
  NONAKTIF: 'Nonaktif',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

function priceLabel(monthly: number | null, yearly: number | null, isCustom: boolean): string {
  if (isCustom || (monthly === null && yearly === null)) return 'Harga khusus';
  const parts: string[] = [];
  if (monthly !== null) parts.push(`${formatIDR(monthly)}/bln`);
  if (yearly !== null) parts.push(`${formatIDR(yearly)}/thn`);
  return parts.join(' · ') || '—';
}

export function PackageTab({ subscription }: { subscription: SubscriptionInfo | null }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiJson<Catalog>('/api/public/pricing');
        if (!cancelled) setCatalog(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Gagal memuat katalog paket.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const cycleLabel =
    subscription?.billingCycle === 'YEARLY'
      ? 'Tahunan'
      : subscription?.billingCycle === 'MONTHLY'
        ? 'Bulanan'
        : '—';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Paket aktif */}
      <div className="card p-4 sm:p-6 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Paket Aktif</h2>
          <p className="mt-0.5 text-sm text-muted">
            Langganan yang sedang berlaku untuk perusahaan ini.
          </p>
        </div>
        {!subscription ? (
          <p className="text-sm text-muted">
            Data langganan belum tersedia — hubungi Administrator Pusat bila paket seharusnya
            sudah aktif.
          </p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Status langganan</dt>
              <dd className="font-medium text-ink">
                {LIFECYCLE_LABEL[subscription.lifecycleStatus] ?? subscription.lifecycleStatus ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Siklus pembayaran</dt>
              <dd className="font-medium text-ink">{cycleLabel}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Tier pengguna</dt>
              <dd className="text-right font-medium text-ink">{subscription.userTierName ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Tier storage</dt>
              <dd className="text-right font-medium text-ink">{subscription.storageTierName ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Batas pengguna</dt>
              <dd className="font-medium text-ink">
                {subscription.userQuota !== null ? `${subscription.userQuota} pengguna` : '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Modul aktif</dt>
              <dd className="text-right font-medium text-ink">
                {subscription.moduleNames.length > 0 ? subscription.moduleNames.join(', ') : '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Akhir trial</dt>
              <dd className="font-medium text-ink">{formatDate(subscription.trialEndsAt)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Akhir periode berjalan</dt>
              <dd className="font-medium text-ink">{formatDate(subscription.currentPeriodEndsAt)}</dd>
            </div>
          </dl>
        )}
        <p className="rounded-input border border-line bg-canvas px-3 py-2 text-[12px] text-muted">
          Perubahan paket (ganti tier, tambah modul, ubah siklus) dilakukan oleh Administrator
          Pusat. Hubungi Master bila paket perlu diubah.
        </p>
      </div>

      {/* Katalog paket */}
      <div className="card p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Katalog Paket</h2>
          <p className="mt-0.5 text-sm text-muted">
            Daftar tier pengguna, storage, dan modul dari katalog Master (harga sudah termasuk
            acuan PPN {catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}
            %).
          </p>
        </div>
        {loading && <p className="text-sm text-muted">Memuat katalog…</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
        {catalog && (
          <>
            <div>
              <h3 className="text-sm font-semibold text-ink">Tier Pengguna</h3>
              <div className="mt-2 space-y-1.5">
                {catalog.userTiers.map((t) => (
                  <p key={t.id} className="flex justify-between gap-3 text-[13px]">
                    <span className="text-ink">
                      {t.name}
                      {t.maxUsers !== null ? ` (s.d. ${t.maxUsers} pengguna)` : ''}
                      {subscription?.userTierName === t.name ? ' — dipakai' : ''}
                    </span>
                    <span className="shrink-0 text-muted">
                      {priceLabel(t.monthlyPrice, t.yearlyPrice, t.isCustomPrice)}
                    </span>
                  </p>
                ))}
              </div>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-ink">Tier Storage</h3>
              <div className="mt-2 space-y-1.5">
                {catalog.storageTiers.map((t) => (
                  <p key={t.id} className="flex justify-between gap-3 text-[13px]">
                    <span className="text-ink">
                      {t.name}
                      {t.capacityGb !== null ? ` (${t.capacityGb} GB)` : ''}
                      {subscription?.storageTierName === t.name ? ' — dipakai' : ''}
                    </span>
                    <span className="shrink-0 text-muted">
                      {priceLabel(t.monthlyPrice, t.yearlyPrice, t.isCustomPrice)}
                    </span>
                  </p>
                ))}
              </div>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-ink">Modul</h3>
              <div className="mt-2 space-y-1.5">
                {catalog.modules.map((m) => (
                  <p key={m.moduleKey} className="flex justify-between gap-3 text-[13px]">
                    <span className="text-ink">
                      {m.name}
                      {subscription?.moduleNames.includes(m.name) ? ' — aktif' : ''}
                    </span>
                    <span className="shrink-0 text-muted">
                      {priceLabel(m.monthlyPrice, m.yearlyPrice, false)}
                    </span>
                  </p>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
