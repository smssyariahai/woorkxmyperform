'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, PlusCircle } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { formatIDR } from '@/lib/modular';

export interface UpgradeModuleOption {
  key: string;
  label: string;
  /** Harga per siklus tagihan tenant (bulan/tahun). */
  price: number;
}

/**
 * Picker "Tambah Modul" di halaman /upgrade (upgrade bayar-dulu,
 * 2026-12-04). Tenant mencentang modul yang mau ditambah -> ringkasan
 * selisih + PPN -> ajukan upgrade (POST /api/tenant/subscription/
 * request-upgrade) -> invoice UPGRADE terbit; modul dibuka setelah Master
 * menandai invoice lunas. Kode unik 3 digit baru diterbitkan saat invoice
 * dibuat, jadi total di ringkasan belum termasuk kode unik.
 */
export function UpgradeModulesClient({
  modules,
  billingCycleLabel,
  ppnRateBps,
  disabled,
  disabledReason,
  hasUnpaidUpgradeInvoice,
  hasPendingRequest,
}: {
  modules: UpgradeModuleOption[];
  billingCycleLabel: string;
  ppnRateBps: number;
  disabled: boolean;
  disabledReason: string | null;
  hasUnpaidUpgradeInvoice: boolean;
  hasPendingRequest: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const subtotal = useMemo(
    () =>
      modules
        .filter((m) => selected.includes(m.key))
        .reduce((a, m) => a + m.price, 0),
    [modules, selected],
  );
  const ppn = Math.round((subtotal * ppnRateBps) / 10000);

  function toggle(key: string) {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  async function submit() {
    if (selected.length === 0) {
      toast.error('Pilih minimal satu modul yang mau ditambah.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/tenant/subscription/request-upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moduleKeys: selected }),
      });
      const j = await r.json().catch(() => null);
      if (!j?.success) throw new Error(j?.message || 'Gagal mengajukan upgrade.');
      if (j.data?.invoice?.number) {
        toast.success(
          `Invoice upgrade ${j.data.invoice.number} terbit. Silakan lakukan pembayaran.`,
        );
      } else {
        toast.success('Permintaan upgrade dikirim.');
      }
      setSelected([]);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal mengajukan upgrade.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="!p-6 space-y-4">
      <div>
        <p className="text-[15px] font-bold text-ink">Tambah Modul</p>
        <p className="mt-0.5 text-[13px] text-muted">
          Butuh modul lain? Pilih modul di bawah — invoice upgrade langsung
          terbit dan modul dibuka setelah pembayaran divalidasi Administrator
          Pusat. Harga di bawah adalah selisih per {billingCycleLabel}.
        </p>
      </div>

      {disabled && disabledReason && (
        <p className="rounded-btn bg-amber-50 border border-amber-200 px-4 py-3 text-[13px] text-amber-800">
          {disabledReason}
        </p>
      )}
      {hasUnpaidUpgradeInvoice && (
        <p className="rounded-btn bg-amber-50 border border-amber-200 px-4 py-3 text-[13px] text-amber-800">
          Ada tagihan upgrade yang menunggu pembayaran — lihat kartunya di
          bawah dan laporkan pembayaran di halaman Langganan.
        </p>
      )}
      {hasPendingRequest && !hasUnpaidUpgradeInvoice && (
        <p className="rounded-btn bg-amber-50 border border-amber-200 px-4 py-3 text-[13px] text-amber-800">
          Masih ada permintaan perubahan paket yang menunggu keputusan Master.
        </p>
      )}

      {modules.length === 0 ? (
        <p className="text-[13.5px] text-muted">
          Semua modul berbayar sudah ada di paket Anda.
        </p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {modules.map((m) => {
            const active = selected.includes(m.key);
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => !disabled && toggle(m.key)}
                disabled={disabled}
                className={
                  'flex items-start gap-3 rounded-btn border p-4 text-left transition-colors disabled:opacity-50 ' +
                  (active
                    ? 'border-brand bg-brand/5 ring-2 ring-brand/30'
                    : 'border-line bg-white hover:border-brand/50 dark:bg-slate-900')
                }
              >
                <span
                  className={
                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ' +
                    (active ? 'border-brand bg-brand text-white' : 'border-line bg-white')
                  }
                >
                  {active && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold text-ink">
                    {m.label}
                  </span>
                  <span className="mt-0.5 block text-[13px] font-semibold text-brand">
                    {formatIDR(m.price)}
                    <span className="font-medium text-muted">
                      {' '}
                      / {billingCycleLabel}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {selected.length > 0 && !disabled && (
        <div className="rounded-btn border border-line bg-canvas p-4 text-[13.5px] space-y-1.5">
          <p className="font-semibold text-ink">
            Ringkasan upgrade ({selected.length} modul)
          </p>
          <p className="flex justify-between text-muted">
            <span>Selisih paket / {billingCycleLabel}</span>
            <span className="font-medium text-ink">{formatIDR(subtotal)}</span>
          </p>
          <p className="flex justify-between text-muted">
            <span>PPN</span>
            <span className="font-medium text-ink">{formatIDR(ppn)}</span>
          </p>
          <p className="flex justify-between font-semibold text-ink">
            <span>Total transfer (belum termasuk kode unik)</span>
            <span>{formatIDR(subtotal + ppn)}</span>
          </p>
          <p className="text-[12.5px] text-muted">
            Kode unik 3 digit ditambahkan saat invoice terbit — total persis
            yang harus ditransfer tertera di invoice.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              className="btn-primary !py-2 text-[13px] disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4" />
              {busy ? 'Membuat invoice…' : 'Ajukan Upgrade & Buat Invoice'}
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
