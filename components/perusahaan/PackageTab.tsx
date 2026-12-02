'use client';

// Tab Paket (Fase 6 Company Management 2.1).
// Data nyata: paket aktif tenant dari GET /api/perusahaan/profil +
// katalog dari GET /api/public/pricing (sumber harga SATU:
// lib/pricing-client.ts). Kartu paket (PricingCard) + bandingkan +
// toggle Bulanan/Tahunan. Perubahan paket TETAP wewenang Master:
// tenant hanya MENGAJUKAN permintaan (POST
// /api/tenant/subscription/request-package-change) yang Master terapkan
// lewat jalur yang sudah ada (change-package + validatePackageSelection).
// CTA "Lanjutkan ke Pembayaran" mengarah ke /langganan — halaman tagihan
// tenant yang nyata (invoice + transfer bank + kode unik, Bab 9.5).
// TIDAK ada payment gateway / checkout online di sini.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { apiJson, type SubscriptionInfo } from './PerusahaanClient';
import { PackageSelection, type PackageSelectionValue } from './PackageSelection';
import { PackageTotalCard } from './PricingCard';
import type { PricingCatalog } from '@/lib/pricing-client';

const LIFECYCLE_LABEL: Record<string, string> = {
  TRIAL: 'Trial',
  AKTIF: 'Aktif',
  MENUNGGAK: 'Menunggak',
  SUSPENDED: 'Ditangguhkan',
  GRACE: 'Masa Tenggang',
  NONAKTIF: 'Nonaktif',
};

const REQUEST_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Menunggu Master',
  APPLIED: 'Diterapkan',
  REJECTED: 'Ditolak',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

interface PackageChangeRequest {
  id: string;
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: string;
  note: string | null;
  status: string;
  decisionReason: string | null;
  createdAt: string;
}

export function PackageTab({ subscription }: { subscription: SubscriptionInfo | null }) {
  const [catalog, setCatalog] = useState<PricingCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<PackageSelectionValue>({
    userTierId: '',
    storageTierId: '',
    moduleKeys: [],
    billingCycle: (subscription?.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY'),
  });
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [note, setNote] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [requests, setRequests] = useState<PackageChangeRequest[]>([]);
  const [requestsError, setRequestsError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiJson<PricingCatalog>('/api/public/pricing');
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

  useEffect(() => {
    let cancelled = false;
    apiJson<PackageChangeRequest[]>('/api/tenant/subscription/request-package-change')
      .then((rows) => {
        if (!cancelled) setRequests(rows);
      })
      .catch((e) => {
        if (!cancelled) setRequestsError(e instanceof Error ? e.message : 'Gagal memuat permintaan.');
      });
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

  const pendingRequest = requests.find((r) => r.status === 'PENDING') ?? null;

  async function submitRequest() {
    if (!selection.userTierId || !selection.storageTierId) {
      toast.error('Pilih tier pengguna dan tier storage.');
      return;
    }
    setRequestBusy(true);
    try {
      const created = await apiJson<PackageChangeRequest>(
        '/api/tenant/subscription/request-package-change',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userTierId: selection.userTierId,
            storageTierId: selection.storageTierId,
            moduleKeys: selection.moduleKeys,
            billingCycle: selection.billingCycle,
            note: note.trim(),
          }),
        },
      );
      setRequests((cur) => [created, ...cur]);
      setShowRequestForm(false);
      setNote('');
      toast.success('Permintaan perubahan paket dikirim ke Master.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengirim permintaan.');
    } finally {
      setRequestBusy(false);
    }
  }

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
        <div className="flex flex-wrap gap-2 pt-1">
          <Link href="/langganan" className="btn-primary !py-2 text-[13px]">
            Lanjutkan ke Pembayaran
          </Link>
          <button
            type="button"
            className="btn-secondary !py-2 text-[13px]"
            onClick={() => setShowRequestForm((v) => !v)}
          >
            {showRequestForm ? 'Tutup Form Perubahan' : 'Ajukan Perubahan Paket'}
          </button>
        </div>
        <p className="rounded-input border border-line bg-canvas px-3 py-2 text-[12px] text-muted">
          Perubahan paket dilakukan oleh Administrator Pusat setelah Anda mengajukan
          permintaan di bawah. Pembayaran dilakukan lewat halaman Langganan —
          invoice diterbitkan Master dan dibayar dengan transfer bank (total
          transfer sudah termasuk kode unik).
        </p>
      </div>

      {/* Permintaan perubahan paket */}
      {showRequestForm && (
        <div className="card p-4 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Ajukan Perubahan Paket</h2>
            <p className="mt-0.5 text-sm text-muted">
              Pilih paket yang diinginkan — Master akan menerapkannya dan menerbitkan
              invoice bila ada selisih harga. Permintaan ini tidak mengubah paket
              secara langsung.
            </p>
          </div>
          {pendingRequest && (
            <p className="rounded-input border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-800 dark:bg-amber-900/20">
              Masih ada permintaan menunggu Master ({formatDate(pendingRequest.createdAt)}).
              Permintaan baru akan menggantikan permintaan tersebut.
            </p>
          )}
          {loading && <p className="text-sm text-muted">Memuat katalog…</p>}
          {error && <p className="text-sm text-danger">{error}</p>}
          {catalog && (
            <>
              <p className="text-[13px] text-muted">
                Pilihan Anda saat ini (pilih di Katalog Paket di bawah):
              </p>
              <PackageTotalCard
                catalog={catalog}
                userTierId={selection.userTierId}
                storageTierId={selection.storageTierId}
                moduleKeys={selection.moduleKeys}
                billingCycle={selection.billingCycle}
              />
              <div>
                <label className="text-[13px] font-semibold text-ink" htmlFor="pkg-note">
                  Catatan untuk Master (opsional)
                </label>
                <textarea
                  id="pkg-note"
                  className="input mt-1 min-h-[56px] resize-y"
                  placeholder="Contoh: butuh tambah pengguna karena tim bertambah."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void submitRequest()}
                disabled={requestBusy}
              >
                {requestBusy ? 'Mengirim…' : 'Kirim Permintaan ke Master'}
              </button>
            </>
          )}
        </div>
      )}

      {/* Riwayat permintaan */}
      {requests.length > 0 && (
        <div className="card p-4 sm:p-6 space-y-2">
          <h2 className="text-base font-semibold text-ink">Permintaan Perubahan Paket</h2>
          {requestsError && <p className="text-sm text-danger">{requestsError}</p>}
          {requests.map((r) => (
            <p key={r.id} className="flex flex-wrap justify-between gap-2 text-[13px]">
              <span className="text-ink">
                {formatDate(r.createdAt)} — {r.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'}
                {r.note ? ` — ${r.note}` : ''}
                {r.decisionReason ? ` (${r.decisionReason})` : ''}
              </span>
              <span className="font-semibold text-muted">
                {REQUEST_STATUS_LABEL[r.status] ?? r.status}
              </span>
            </p>
          ))}
        </div>
      )}

      {/* Katalog paket */}
      <div className="card p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Katalog Paket</h2>
          <p className="mt-0.5 text-sm text-muted">
            Daftar tier pengguna, storage, dan modul dari katalog Master (harga sudah
            termasuk acuan PPN{' '}
            {catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}
            %). Centang “Bandingkan” pada kartu untuk membandingkan tier.
          </p>
        </div>
        {loading && <p className="text-sm text-muted">Memuat katalog…</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
        {catalog && (
          <PackageSelection
            catalog={catalog}
            value={selection}
            onChange={setSelection}
            currentUserTierName={subscription?.userTierName}
            currentStorageTierName={subscription?.storageTierName}
          />
        )}
      </div>
    </div>
  );
}
