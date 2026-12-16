// Halaman Paket & Harga — katalog paket tenant (Administrator Pusat).
// Edit ala Excel: semua sel tabel bisa diubah langsung dari tabel — klik sel,
// ketik, tekan Enter / klik di luar sel, otomatis tersimpan (PATCH per field).
// Modal hanya dipakai untuk TAMBAH baris baru; hapus & ubah status tetap
// lewat menu titik tiga. Semua teks Bahasa Indonesia.
'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { Field, Input } from '@/components/ui/input';
import { Info, Pause, Play, Trash2 } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';

type CatalogStatus = 'ACTIVE' | 'DISCONTINUED' | 'DELETED';

interface UserTier {
  id: string;
  name: string;
  maxUsers: number | null;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  isCustomPrice: boolean;
  minStorageGb: number;
  status: CatalogStatus;
  sortOrder: number;
}

interface StorageTier {
  id: string;
  name: string;
  capacityGb: number | null;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  isCustomPrice: boolean;
  status: CatalogStatus;
  sortOrder: number;
}

interface ModulePriceRow {
  id: string;
  moduleKey: string;
  name: string;
  monthlyPrice: number;
  yearlyPrice: number;
  status: CatalogStatus;
  sortOrder: number;
}

interface BillingSettings {
  ppnRateBps: number;
  invoiceValidityHours: number;
}

interface Catalog {
  userTiers: UserTier[];
  storageTiers: StorageTier[];
  modules: ModulePriceRow[];
  settings: BillingSettings;
}

type Tab = 'user' | 'storage' | 'modules' | 'settings';
type ModalKind = 'user' | 'storage' | 'module';

interface Draft {
  name: string;
  moduleKey: string;
  maxUsers: string;
  noMaxUsers: boolean;
  capacityGb: string;
  noCapacity: boolean;
  monthlyPrice: string;
  yearlyPrice: string;
  isCustomPrice: boolean;
  minStorageGb: string;
  sortOrder: string;
}

const EMPTY_DRAFT: Draft = {
  name: '',
  moduleKey: '',
  maxUsers: '',
  noMaxUsers: false,
  capacityGb: '',
  noCapacity: false,
  monthlyPrice: '',
  yearlyPrice: '',
  isCustomPrice: false,
  minStorageGb: '100',
  sortOrder: '0',
};

function statusBadge(status: CatalogStatus) {
  if (status === 'ACTIVE') return <Badge tone="green">Aktif</Badge>;
  if (status === 'DISCONTINUED') return <Badge tone="amber">Dihentikan</Badge>;
  return <Badge tone="red">Dihapus</Badge>;
}

/**
 * Satu sel yang bisa diedit langsung (ala Excel). Nilai tersimpan otomatis
 * saat fokus keluar (blur) atau Enter ditekan; Esc membatalkan perubahan.
 * `onCommit` mengembalikan true bila server menerima nilai baru — bila
 * false, sel kembali ke nilai semula.
 */
function CellInput({
  value,
  type = 'text',
  disabled = false,
  placeholder,
  className = '',
  ariaLabel,
  onCommit,
}: {
  value: string;
  type?: 'text' | 'number';
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  onCommit: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!focused) setText(value);
  }, [value, focused]);

  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    []
  );

  async function commit() {
    if (text === value) return;
    setSaving(true);
    let ok = false;
    try {
      ok = await onCommit(text);
    } finally {
      setSaving(false);
    }
    if (ok) {
      setSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaved(false), 1200);
    } else {
      setText(value);
    }
  }

  return (
    <input
      type={type}
      min={type === 'number' ? 0 : undefined}
      value={text}
      disabled={disabled || saving}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setText(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        void commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`rounded-md border px-2 py-1.5 text-[13px] text-ink transition-colors placeholder:text-muted/60 hover:border-line focus:border-brand focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/15 disabled:opacity-50 ${
        saved ? 'border-emerald-400 bg-emerald-50' : 'border-transparent bg-transparent'
      } ${saving ? 'opacity-60' : ''} ${className}`}
    />
  );
}

type CellField = 'name' | 'maxUsers' | 'capacityGb' | 'monthlyPrice' | 'yearlyPrice' | 'minStorageGb' | 'sortOrder';

const FIELD_LABEL: Record<CellField, string> = {
  name: 'Nama',
  maxUsers: 'Maks pengguna',
  capacityGb: 'Kapasitas',
  monthlyPrice: 'Harga bulanan',
  yearlyPrice: 'Harga tahunan',
  minStorageGb: 'Storage minimum',
  sortOrder: 'Urutan tampil',
};

export function PackagePricingClient() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('user');
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<{ kind: ModalKind } | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: ModalKind; row: UserTier | StorageTier | ModulePriceRow } | null>(null);
  const [ppnPct, setPpnPct] = useState('11');
  const [validityHours, setValidityHours] = useState('24');

  async function load() {
    const r = await fetch('/api/super/pricing/catalog');
    const j = await r.json();
    if (!j.success) {
      toast.error(j.message || 'Gagal memuat katalog paket.');
      setLoading(false);
      return;
    }
    const data = j.data as Catalog;
    setCatalog(data);
    if (data.settings) {
      setPpnPct(String((data.settings.ppnRateBps ?? 1100) / 100));
      setValidityHours(String(data.settings.invoiceValidityHours ?? 24));
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  function endpointFor(kind: ModalKind) {
    return kind === 'user' ? 'user-tiers' : kind === 'storage' ? 'storage-tiers' : 'modules';
  }

  /** Terapkan baris hasil PATCH ke state lokal (tanpa reload penuh). */
  function applyUpdated(kind: ModalKind, updated: UserTier | StorageTier | ModulePriceRow) {
    setCatalog((prev) => {
      if (!prev) return prev;
      const merge = <T extends { id: string }>(rows: T[]) =>
        rows.map((r) => (r.id === updated.id ? { ...r, ...updated } : r));
      if (kind === 'user') return { ...prev, userTiers: merge(prev.userTiers) };
      if (kind === 'storage') return { ...prev, storageTiers: merge(prev.storageTiers) };
      return { ...prev, modules: merge(prev.modules) };
    });
  }

  async function patchRow(
    kind: ModalKind,
    row: UserTier | StorageTier | ModulePriceRow,
    patch: Record<string, unknown>
  ): Promise<UserTier | StorageTier | ModulePriceRow | null> {
    const r = await fetch(`/api/super/pricing/${endpointFor(kind)}/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const j = await r.json();
    if (!j.success) throw new Error(j.message || 'Gagal menyimpan.');
    return j.data as UserTier | StorageTier | ModulePriceRow;
  }

  /**
   * Simpan satu sel yang diubah langsung di tabel. Mengembalikan true bila
   * server menerima nilai baru (sel menampilkan kilau hijau), false bila
   * ditolak (sel kembali ke nilai semula + toast).
   */
  async function saveCell(
    kind: ModalKind,
    row: UserTier | StorageTier | ModulePriceRow,
    field: CellField,
    raw: string
  ): Promise<boolean> {
    const label = FIELD_LABEL[field];
    const patch: Record<string, unknown> = {};
    if (field === 'name') {
      const v = raw.trim();
      if (!v) {
        toast.error('Nama wajib diisi.');
        return false;
      }
      if (v === row.name) return true;
      patch.name = v;
    } else {
      const empty = raw.trim() === '';
      if (field === 'maxUsers' || field === 'capacityGb') {
        if (empty) {
          patch[field] = null;
        } else {
          const n = Number(raw);
          if (!Number.isInteger(n) || n <= 0) {
            toast.error(`${label} harus angka bulat > 0, atau dikosongkan untuk tanpa batas.`);
            return false;
          }
          patch[field] = n;
        }
      } else {
        if (empty) {
          toast.error(`${label} wajib diisi.`);
          return false;
        }
        const n = Number(raw);
        if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
          toast.error(`${label} harus angka bulat >= 0.`);
          return false;
        }
        patch[field] = n;
      }
    }
    try {
      const updated = await patchRow(kind, row, patch);
      if (updated) applyUpdated(kind, updated);
      return true;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan.');
      return false;
    }
  }

  /** Saklar "Harga khusus" di sel harga: harga angka lama tetap tersimpan. */
  async function toggleCustom(kind: 'user' | 'storage', row: UserTier | StorageTier) {
    const patch = row.isCustomPrice
      ? { isCustomPrice: false, monthlyPrice: row.monthlyPrice ?? 0, yearlyPrice: row.yearlyPrice ?? 0 }
      : { isCustomPrice: true };
    setBusy(`custom-${row.id}`);
    try {
      const updated = await patchRow(kind, row, patch);
      if (updated) applyUpdated(kind, updated);
      toast.success(
        row.isCustomPrice
          ? 'Harga khusus dimatikan — silakan isi harga angka.'
          : 'Diubah ke harga khusus (hubungi Master).'
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengubah harga khusus.');
    } finally {
      setBusy(null);
    }
  }

  function openAdd(kind: ModalKind) {
    setDraft(EMPTY_DRAFT);
    setModal({ kind });
  }

  function parsePrice(v: string): number | null {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isInteger(n) ? n : NaN;
  }

  /** Simpan baris BARU dari modal tambah (modal tidak lagi dipakai untuk edit). */
  async function saveModal() {
    if (!modal) return;
    const { kind } = modal;
    const name = draft.name.trim();
    if (!name) {
      toast.error('Nama wajib diisi.');
      return;
    }
    const monthly = draft.isCustomPrice ? null : parsePrice(draft.monthlyPrice);
    const yearly = draft.isCustomPrice ? null : parsePrice(draft.yearlyPrice);
    if (
      (monthly !== null && (Number.isNaN(monthly) || monthly < 0)) ||
      (yearly !== null && (Number.isNaN(yearly) || yearly < 0))
    ) {
      toast.error('Harga harus angka bulat >= 0.');
      return;
    }
    const sortOrder = Number(draft.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 0) {
      toast.error('Urutan harus angka bulat >= 0.');
      return;
    }

    const body: Record<string, unknown> = { name, sortOrder };
    if (kind === 'user') {
      const minStorageGb = Number(draft.minStorageGb);
      if (!Number.isInteger(minStorageGb) || minStorageGb < 0) {
        toast.error('Storage minimum harus angka bulat >= 0 (GB).');
        return;
      }
      const maxUsers = draft.noMaxUsers ? null : (draft.maxUsers.trim() === '' ? null : Number(draft.maxUsers));
      if (maxUsers !== null && (!Number.isInteger(maxUsers) || maxUsers <= 0)) {
        toast.error('Maks pengguna harus angka bulat > 0, atau centang tanpa batas.');
        return;
      }
      body.maxUsers = maxUsers;
      body.monthlyPrice = monthly;
      body.yearlyPrice = yearly;
      body.isCustomPrice = draft.isCustomPrice;
      body.minStorageGb = minStorageGb;
    } else if (kind === 'storage') {
      const capacityGb = draft.noCapacity ? null : (draft.capacityGb.trim() === '' ? null : Number(draft.capacityGb));
      if (capacityGb !== null && (!Number.isInteger(capacityGb) || capacityGb <= 0)) {
        toast.error('Kapasitas harus angka bulat > 0 (GB), atau centang di atas 2 TB.');
        return;
      }
      body.capacityGb = capacityGb;
      body.monthlyPrice = monthly;
      body.yearlyPrice = yearly;
      body.isCustomPrice = draft.isCustomPrice;
    } else {
      const key = draft.moduleKey.trim().toLowerCase();
      if (!/^[a-z0-9_-]+$/.test(key)) {
        toast.error('Kunci modul wajib diisi (huruf kecil, angka, - atau _).');
        return;
      }
      body.moduleKey = key;
      if (monthly === null || yearly === null) {
        toast.error('Modul berbayar wajib punya harga bulanan dan tahunan.');
        return;
      }
      body.monthlyPrice = monthly;
      body.yearlyPrice = yearly;
    }

    setBusy('save');
    try {
      const r = await fetch(`/api/super/pricing/${endpointFor(kind)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Data baru ditambahkan.');
      setModal(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan.');
    } finally {
      setBusy(null);
    }
  }

  async function setStatus(kind: ModalKind, row: UserTier | StorageTier | ModulePriceRow, status: 'ACTIVE' | 'DISCONTINUED') {
    setBusy(`status-${row.id}`);
    try {
      const r = await fetch(`/api/super/pricing/${endpointFor(kind)}/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(status === 'ACTIVE' ? 'Diaktifkan lagi.' : 'Dihentikan. Pelanggan lama tetap berjalan sampai masa berlakunya habis.');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengubah status.');
    } finally {
      setBusy(null);
    }
  }

  async function doDelete() {
    if (!deleteTarget) return;
    const { kind, row } = deleteTarget;
    setBusy(`delete-${row.id}`);
    try {
      const r = await fetch(`/api/super/pricing/${endpointFor(kind)}/${row.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Dihapus dari katalog. Riwayat langganan yang sudah berjalan tidak ikut terhapus.');
      setDeleteTarget(null);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal menghapus.');
    } finally {
      setBusy(null);
    }
  }

  async function saveSettings() {
    const pct = Number(ppnPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      toast.error('PPN harus antara 0% sampai 100%.');
      return;
    }
    const hours = Number(validityHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
      toast.error('Durasi invoice harus 1–168 jam.');
      return;
    }
    setBusy('settings');
    try {
      const r = await fetch('/api/super/pricing/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ppnRateBps: Math.round(pct * 100), invoiceValidityHours: hours }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pengaturan billing disimpan.');
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(null);
    }
  }

  function rowActions(kind: ModalKind, row: UserTier | StorageTier | ModulePriceRow) {
    const deleted = row.status === 'DELETED';
    if (deleted) return <span className="text-[12px] text-muted">Tidak bisa diubah</span>;
    return (
      <div className="flex justify-end">
        <ActionMenu
          items={[
            row.status === 'ACTIVE'
              ? { label: 'Hentikan', icon: Pause, disabled: busy === `status-${row.id}`, onClick: () => setStatus(kind, row, 'DISCONTINUED') }
              : { label: 'Aktifkan lagi', icon: Play, disabled: busy === `status-${row.id}`, onClick: () => setStatus(kind, row, 'ACTIVE') },
            { divider: true },
            { label: 'Hapus', icon: Trash2, danger: true, disabled: busy === `delete-${row.id}`, onClick: () => setDeleteTarget({ kind, row }) },
          ]}
        />
      </div>
    );
  }

  /** Sel harga: dua input angka (bulanan/tahunan) + saklar harga khusus. */
  function priceCell(kind: ModalKind, row: UserTier | StorageTier | ModulePriceRow) {
    const deleted = row.status === 'DELETED';
    const isTier = kind === 'user' || kind === 'storage';
    const tier = row as UserTier | StorageTier;
    if (isTier && tier.isCustomPrice) {
      return (
        <div>
          <span className="text-muted italic">Harga khusus (hubungi Master)</span>
          <label className="mt-1 flex items-center gap-1.5 text-[12px] text-ink">
            <input
              type="checkbox"
              checked
              disabled={deleted || busy === `custom-${row.id}`}
              onChange={() => toggleCustom(kind as 'user' | 'storage', tier)}
            />
            Harga khusus
          </label>
        </div>
      );
    }
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="w-7 shrink-0 text-[12px] text-muted">Bln</span>
          <CellInput
            type="number"
            value={row.monthlyPrice !== null ? String(row.monthlyPrice) : ''}
            disabled={deleted}
            ariaLabel="Harga bulanan (Rp)"
            className="w-24"
            onCommit={(t) => saveCell(kind, row, 'monthlyPrice', t)}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-7 shrink-0 text-[12px] text-muted">Thn</span>
          <CellInput
            type="number"
            value={row.yearlyPrice !== null ? String(row.yearlyPrice) : ''}
            disabled={deleted}
            ariaLabel="Harga tahunan (Rp)"
            className="w-24"
            onCommit={(t) => saveCell(kind, row, 'yearlyPrice', t)}
          />
        </div>
        {isTier && (
          <label className="flex items-center gap-1.5 text-[12px] text-ink">
            <input
              type="checkbox"
              checked={false}
              disabled={deleted || busy === `custom-${row.id}`}
              onChange={() => toggleCustom(kind as 'user' | 'storage', tier)}
            />
            Harga khusus
          </label>
        )}
      </div>
    );
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'user', label: 'Tier Pengguna' },
    { key: 'storage', label: 'Tier Storage' },
    { key: 'modules', label: 'Modul Berbayar' },
    { key: 'settings', label: 'Pengaturan Billing' },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Paket &amp; Harga</h1>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={tab === t.key ? 'btn-primary !py-2 text-[13px]' : 'btn-secondary !py-2 text-[13px]'}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab !== 'settings' && (
        <p className="flex items-start gap-1.5 text-[12.5px] text-muted">
          <Info size={14} className="mt-0.5 shrink-0" />
          Ubah langsung di tabel: klik sel, ketik nilai baru, lalu tekan Enter atau klik
          di luar sel — tersimpan otomatis (sel berkilau hijau bila berhasil, Esc untuk batal).
        </p>
      )}

      {loading && (
        <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat katalog…" /></Card>
      )}

      {!loading && catalog && tab === 'user' && (
        <Card className="!p-0 overflow-x-auto">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-[15px] font-semibold text-ink">Tier Pengguna</h2>
            <button onClick={() => openAdd('user')} className="btn-primary !py-2 text-[13px]">+ Tambah Tier</button>
          </div>
          <table className="w-full min-w-[820px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-t border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                <th className="px-3 py-3 font-semibold">Nama</th>
                <th className="px-3 py-3 font-semibold">Maks Pengguna</th>
                <th className="px-3 py-3 font-semibold">Harga</th>
                <th className="px-3 py-3 font-semibold">Min. Storage</th>
                <th className="px-3 py-3 font-semibold">Urutan</th>
                <th className="px-3 py-3 font-semibold">Status</th>
                <th className="px-3 py-3 font-semibold text-right sticky right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {catalog.userTiers.map((row, idx) => {
                const deleted = row.status === 'DELETED';
                return (
                  <tr key={row.id} className="border-t border-line align-top">
                    <td data-label="No" className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                    <td data-label="Nama" className="px-3 py-3">
                      <CellInput
                        value={row.name}
                        disabled={deleted}
                        ariaLabel="Nama tier"
                        className="min-w-[130px] font-medium"
                        onCommit={(t) => saveCell('user', row, 'name', t)}
                      />
                    </td>
                    <td data-label="Maks Pengguna" className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <CellInput
                          type="number"
                          value={row.maxUsers !== null ? String(row.maxUsers) : ''}
                          disabled={deleted}
                          placeholder="Tanpa batas"
                          ariaLabel="Maks pengguna"
                          className="w-20"
                          onCommit={(t) => saveCell('user', row, 'maxUsers', t)}
                        />
                        <span className="shrink-0 text-[12px] text-muted">pengguna</span>
                      </div>
                    </td>
                    <td data-label="Harga" className="px-3 py-3">{priceCell('user', row)}</td>
                    <td data-label="Min. Storage" className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <CellInput
                          type="number"
                          value={String(row.minStorageGb)}
                          disabled={deleted}
                          ariaLabel="Storage minimum (GB)"
                          className="w-16"
                          onCommit={(t) => saveCell('user', row, 'minStorageGb', t)}
                        />
                        <span className="shrink-0 text-[12px] text-muted">GB</span>
                      </div>
                    </td>
                    <td data-label="Urutan" className="px-3 py-3">
                      <CellInput
                        type="number"
                        value={String(row.sortOrder)}
                        disabled={deleted}
                        ariaLabel="Urutan tampil"
                        className="w-14"
                        onCommit={(t) => saveCell('user', row, 'sortOrder', t)}
                      />
                    </td>
                    <td data-label="Status" className="px-3 py-3">{statusBadge(row.status)}</td>
                    <td data-label="Aksi" className="px-3 py-3 sticky right-0 bg-white dark:bg-slate-900">{rowActions('user', row)}</td>
                  </tr>
                );
              })}
              {catalog.userTiers.length === 0 && (
                <tr className="border-t border-line"><td colSpan={8} className="px-4 py-6 text-center text-muted">Belum ada tier pengguna.</td></tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      {!loading && catalog && tab === 'storage' && (
        <Card className="!p-0 overflow-x-auto">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-[15px] font-semibold text-ink">Tier Storage</h2>
            <button onClick={() => openAdd('storage')} className="btn-primary !py-2 text-[13px]">+ Tambah Tier</button>
          </div>
          <table className="w-full min-w-[780px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-t border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                <th className="px-3 py-3 font-semibold">Nama</th>
                <th className="px-3 py-3 font-semibold">Kapasitas</th>
                <th className="px-3 py-3 font-semibold">Harga</th>
                <th className="px-3 py-3 font-semibold">Urutan</th>
                <th className="px-3 py-3 font-semibold">Status</th>
                <th className="px-3 py-3 font-semibold text-right sticky right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {catalog.storageTiers.map((row, idx) => {
                const deleted = row.status === 'DELETED';
                return (
                  <tr key={row.id} className="border-t border-line align-top">
                    <td data-label="No" className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                    <td data-label="Nama" className="px-3 py-3">
                      <CellInput
                        value={row.name}
                        disabled={deleted}
                        ariaLabel="Nama tier"
                        className="min-w-[130px] font-medium"
                        onCommit={(t) => saveCell('storage', row, 'name', t)}
                      />
                    </td>
                    <td data-label="Kapasitas" className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <CellInput
                          type="number"
                          value={row.capacityGb !== null ? String(row.capacityGb) : ''}
                          disabled={deleted}
                          placeholder="Di atas 2 TB"
                          ariaLabel="Kapasitas (GB)"
                          className="w-20"
                          onCommit={(t) => saveCell('storage', row, 'capacityGb', t)}
                        />
                        <span className="shrink-0 text-[12px] text-muted">GB</span>
                      </div>
                    </td>
                    <td data-label="Harga" className="px-3 py-3">{priceCell('storage', row)}</td>
                    <td data-label="Urutan" className="px-3 py-3">
                      <CellInput
                        type="number"
                        value={String(row.sortOrder)}
                        disabled={deleted}
                        ariaLabel="Urutan tampil"
                        className="w-14"
                        onCommit={(t) => saveCell('storage', row, 'sortOrder', t)}
                      />
                    </td>
                    <td data-label="Status" className="px-3 py-3">{statusBadge(row.status)}</td>
                    <td data-label="Aksi" className="px-3 py-3 sticky right-0 bg-white dark:bg-slate-900">{rowActions('storage', row)}</td>
                  </tr>
                );
              })}
              {catalog.storageTiers.length === 0 && (
                <tr className="border-t border-line"><td colSpan={7} className="px-4 py-6 text-center text-muted">Belum ada tier storage.</td></tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      {!loading && catalog && tab === 'modules' && (
        <Card className="!p-0 overflow-x-auto">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-[15px] font-semibold text-ink">Modul Berbayar</h2>
            <button onClick={() => openAdd('module')} className="btn-primary !py-2 text-[13px]">+ Tambah Modul</button>
          </div>
          <table className="w-full min-w-[780px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-t border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                <th className="px-3 py-3 font-semibold">Modul</th>
                <th className="px-3 py-3 font-semibold">Kunci</th>
                <th className="px-3 py-3 font-semibold">Harga</th>
                <th className="px-3 py-3 font-semibold">Urutan</th>
                <th className="px-3 py-3 font-semibold">Status</th>
                <th className="px-3 py-3 font-semibold text-right sticky right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {catalog.modules.map((row, idx) => {
                const deleted = row.status === 'DELETED';
                return (
                  <tr key={row.id} className="border-t border-line align-top">
                    <td data-label="No" className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                    <td data-label="Modul" className="px-3 py-3">
                      <CellInput
                        value={row.name}
                        disabled={deleted}
                        ariaLabel="Nama modul"
                        className="min-w-[130px] font-medium"
                        onCommit={(t) => saveCell('module', row, 'name', t)}
                      />
                    </td>
                    <td data-label="Kunci" className="px-3 py-3 text-muted">{row.moduleKey}</td>
                    <td data-label="Harga" className="px-3 py-3">{priceCell('module', row)}</td>
                    <td data-label="Urutan" className="px-3 py-3">
                      <CellInput
                        type="number"
                        value={String(row.sortOrder)}
                        disabled={deleted}
                        ariaLabel="Urutan tampil"
                        className="w-14"
                        onCommit={(t) => saveCell('module', row, 'sortOrder', t)}
                      />
                    </td>
                    <td data-label="Status" className="px-3 py-3">{statusBadge(row.status)}</td>
                    <td data-label="Aksi" className="px-3 py-3 sticky right-0 bg-white dark:bg-slate-900">{rowActions('module', row)}</td>
                  </tr>
                );
              })}
              {catalog.modules.length === 0 && (
                <tr className="border-t border-line"><td colSpan={7} className="px-4 py-6 text-center text-muted">Belum ada modul berbayar.</td></tr>
              )}
            </tbody>
          </table>
          <p className="px-3 py-3 text-[12.5px] text-muted border-t border-line">
            Harga modul flat per tenant per bulan, bukan per pengguna. Modul inti
            (Dashboard, Manajemen User, Pengumuman, Kalender Kerja, Kalkulator,
            Setting) selalu termasuk tanpa biaya tambahan.
          </p>
        </Card>
      )}

      {!loading && catalog && tab === 'settings' && (
        <Card className="!p-5 space-y-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Pengaturan Billing</h2>
            <p className="text-[12.5px] text-muted">
              Berlaku untuk invoice yang terbit setelah perubahan ini. PPN dibebankan
              ke tenant di atas harga dasar paket.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="PPN (%)">
              <Input
                type="number"
                min={0}
                max={100}
                step={0.01}
                value={ppnPct}
                onChange={(e) => setPpnPct(e.target.value)}
              />
            </Field>
            <Field label="Masa berlaku invoice (jam)">
              <Input
                type="number"
                min={1}
                max={168}
                value={validityHours}
                onChange={(e) => setValidityHours(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12.5px] text-muted">
              Saat ini: PPN {ppnPct}% · invoice berlaku {validityHours} jam sejak terbit.
            </p>
            <button onClick={saveSettings} disabled={busy === 'settings'} className="btn-primary !py-2 text-[13px]">
              {busy === 'settings' ? 'Menyimpan…' : 'Simpan Pengaturan'}
            </button>
          </div>
        </Card>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setModal(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-ink">
              Tambah{' '}
              {modal.kind === 'user' ? 'Tier Pengguna' : modal.kind === 'storage' ? 'Tier Storage' : 'Modul Berbayar'}
            </h3>
            <div className="mt-4 space-y-4">
              <Field label="Nama">
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={modal.kind === 'user' ? 'Sampai 50 pengguna' : modal.kind === 'storage' ? '500 GB' : 'TAL'} />
              </Field>
              {modal.kind === 'module' && (
                <Field label="Kunci modul">
                  <Input value={draft.moduleKey} onChange={(e) => setDraft({ ...draft, moduleKey: e.target.value })} placeholder="tal" />
                </Field>
              )}
              {modal.kind === 'user' && (
                <>
                  <Field label="Maks pengguna">
                    <Input type="number" min={1} value={draft.maxUsers} disabled={draft.noMaxUsers} onChange={(e) => setDraft({ ...draft, maxUsers: e.target.value })} />
                  </Field>
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="checkbox" checked={draft.noMaxUsers} onChange={(e) => setDraft({ ...draft, noMaxUsers: e.target.checked })} />
                    Tanpa batas (di atas 500 pengguna, harga khusus)
                  </label>
                  <Field label="Storage minimum wajib (GB)">
                    <Input type="number" min={0} value={draft.minStorageGb} onChange={(e) => setDraft({ ...draft, minStorageGb: e.target.value })} />
                  </Field>
                </>
              )}
              {modal.kind === 'storage' && (
                <>
                  <Field label="Kapasitas (GB)">
                    <Input type="number" min={1} value={draft.capacityGb} disabled={draft.noCapacity} onChange={(e) => setDraft({ ...draft, capacityGb: e.target.value })} />
                  </Field>
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="checkbox" checked={draft.noCapacity} onChange={(e) => setDraft({ ...draft, noCapacity: e.target.checked })} />
                    Di atas 2 TB (harga khusus)
                  </label>
                </>
              )}
              {modal.kind !== 'module' && (
                <label className="flex items-center gap-2 text-[13px] text-ink">
                  <input type="checkbox" checked={draft.isCustomPrice} onChange={(e) => setDraft({ ...draft, isCustomPrice: e.target.checked })} />
                  Harga khusus (hubungi Master)
                </label>
              )}
              <div className="grid grid-cols-2 gap-4">
                <Field label="Harga bulanan (Rp)">
                  <Input type="number" min={0} value={draft.monthlyPrice} disabled={draft.isCustomPrice} onChange={(e) => setDraft({ ...draft, monthlyPrice: e.target.value })} />
                </Field>
                <Field label="Harga tahunan (Rp)">
                  <Input type="number" min={0} value={draft.yearlyPrice} disabled={draft.isCustomPrice} onChange={(e) => setDraft({ ...draft, yearlyPrice: e.target.value })} />
                </Field>
              </div>
              <Field label="Urutan tampil">
                <Input type="number" min={0} value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })} />
              </Field>
              <div className="flex justify-end gap-2">
                <button onClick={() => setModal(null)} className="btn-secondary !py-2 text-[13px]">Batal</button>
                <button onClick={saveModal} disabled={busy === 'save'} className="btn-primary !py-2 text-[13px]">
                  {busy === 'save' ? 'Menyimpan…' : 'Simpan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setDeleteTarget(null)}>
          <div className="card w-full max-w-md p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-ink">Hapus dari katalog?</h3>
            <p className="text-[12.5px] text-muted mt-1">
              {deleteTarget.row.name} akan dihapus dari katalog dan tidak bisa dipilih
              lagi. Riwayat langganan perusahaan yang sudah memakai paket ini tetap
              tersimpan dan tidak ikut terhapus. Tindakan ini tidak bisa dibatalkan.
            </p>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setDeleteTarget(null)} className="btn-secondary !py-2 text-[13px]">Batal</button>
              <button onClick={doDelete} disabled={busy === `delete-${deleteTarget.row.id}`} className="btn-danger !py-2 text-[13px]">
                {busy === `delete-${deleteTarget.row.id}` ? 'Menghapus…' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
