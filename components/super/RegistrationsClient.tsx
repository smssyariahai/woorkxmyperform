'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { ListChecks } from 'lucide-react';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';

const PAGE_SIZE = 20;

const STATUS_META: Record<string, { tone: 'green' | 'amber' | 'red' | 'gray'; label: string }> = {
  PENDING_VERIFICATION: { tone: 'amber', label: 'Menunggu Verifikasi' },
  NEEDS_REVISION: { tone: 'amber', label: 'Perlu Perbaikan' },
  APPROVED: { tone: 'green', label: 'Disetujui' },
  REJECTED: { tone: 'red', label: 'Ditolak' },
};

const TABS: { value: string; label: string }[] = [
  { value: '', label: 'Semua' },
  { value: 'PENDING_VERIFICATION', label: 'Menunggu Verifikasi' },
  { value: 'NEEDS_REVISION', label: 'Perlu Perbaikan' },
  { value: 'APPROVED', label: 'Disetujui' },
  { value: 'REJECTED', label: 'Ditolak' },
];

interface PackageSummary {
  userTierName: string | null;
  storageTierName: string | null;
  moduleNames: string[];
  monthlyPrice: number | null;
}

interface RegistrationListItem {
  id: string;
  companyName: string;
  brandName: string | null;
  website: string | null;
  socialLinks: { platform: string; url: string }[];
  legalEntityType: string;
  city: string;
  picName: string;
  picEmail: string;
  startChoice: string;
  billingCycle: string;
  packageSummary: PackageSummary;
  status: string;
  createdAt: string;
  decidedAt: string | null;
}

interface ListResponse {
  items: RegistrationListItem[];
  counts: Record<string, number>;
  page: number;
  total: number;
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatIDR(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'Harga khusus';
  return 'Rp' + n.toLocaleString('id-ID');
}

export function RegistrationsClient() {
  const [items, setItems] = useState<RegistrationListItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async (s: string, query: string, p: number) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (s) params.set('status', s);
      if (query) params.set('q', query);
      params.set('page', String(p));
      const r = await fetch(`/api/super/registrations?${params.toString()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat antrean pendaftaran.');
      const data = j.data as ListResponse;
      setItems(data.items ?? []);
      setCounts(data.counts ?? {});
      setTotal(typeof data.total === 'number' ? data.total : (data.items ?? []).length);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat antrean pendaftaran.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(status, debouncedQ, page);
  }, [status, debouncedQ, page, load]);

  const totalPending = counts.PENDING_VERIFICATION ?? 0;
  const hasNext = useMemo(
    () => items.length === PAGE_SIZE && page * PAGE_SIZE < total,
    [items.length, page, total],
  );

  function changeTab(value: string) {
    setStatus(value);
    setPage(1);
  }

  // Bar filter "Tambah filter..." (ListFilter): tab status + pencarian lama
  // dipindah ke sini — semantik SAMA (status tunggal + q, server-side).
  // Jumlah per status tetap terlihat di label opsi.
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'status') changeTab(value as string);
    else if (key === 'q') {
      setQ(value as string);
      setPage(1);
    }
  }

  function removeFilter(key: string) {
    if (key === 'status') changeTab('');
    else if (key === 'q') {
      setQ('');
      setPage(1);
    }
  }

  function resetFilters() {
    setStatus('');
    setQ('');
    setPage(1);
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      options: TABS.map((t) => {
        const count =
          t.value === ''
            ? Object.values(counts).reduce((a, b) => a + b, 0)
            : (counts[t.value] ?? 0);
        return { value: t.value, label: `${t.label} (${count})` };
      }),
      value: status,
    },
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari nama perusahaan, PIC, atau email…',
      value: q,
    },
  ];

  const rowStart = (page - 1) * PAGE_SIZE;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Verifikasi Pendaftaran</h1>
          <p className="mt-1 text-sm text-muted">
            {totalPending > 0 ? `${totalPending} pendaftaran menunggu verifikasi.` : 'Tidak ada pendaftaran yang menunggu verifikasi.'}
          </p>
        </div>
        <Link href="/admin/master-data" className="btn-primary inline-flex items-center gap-1.5 !py-2 text-[13px] shrink-0">
          <ListChecks className="h-4 w-4" /> Preferensi Data Perusahaan
        </Link>
      </div>

      <ListFilter
        kinds={filterKinds}
        onApply={applyFilter}
        onRemove={removeFilter}
        onReset={resetFilters}
      />

      {error && (
        <div className="rounded-input border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-danger" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat antrean pendaftaran…" /></Card>
      ) : items.length === 0 ? (
        <Card><p className="py-8 text-center text-sm text-muted">Tidak ada pendaftaran pada filter ini.</p></Card>
      ) : (
        <Card className="!p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-left text-[13.5px] table-cards">
              <thead>
                <tr className="border-b border-line bg-canvas text-muted">
                  <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                  <th className="px-4 py-3 font-semibold">Perusahaan</th>
                  <th className="px-4 py-3 font-semibold">Badan Usaha / Kota</th>
                  <th className="px-4 py-3 font-semibold">PIC</th>
                  <th className="px-4 py-3 font-semibold">Paket</th>
                  <th className="px-4 py-3 text-right font-semibold">Harga / bln</th>
                  <th className="px-4 py-3 font-semibold">Mulai</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Didaftarkan</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => {
                  const meta = STATUS_META[it.status] ?? { tone: 'gray' as const, label: it.status };
                  const subline = [
                    it.brandName ? `Brand: ${it.brandName}` : null,
                    it.website ? it.website : null,
                    (it.socialLinks?.length ?? 0) > 0
                      ? it.socialLinks.map((s) => s.platform).join(', ')
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <tr key={it.id} className="border-b border-line align-top last:border-0 hover:bg-canvas/60">
                      <td data-label="No" className="px-3 py-3 text-center text-muted">{rowStart + idx + 1}</td>
                      <td data-label="Perusahaan" className="px-4 py-3">
                        <Link href={`/admin/verifikasi-pendaftaran/${it.id}`} className="font-bold text-ink hover:text-brand">
                          {it.companyName}
                        </Link>
                        {subline && <span className="block text-[12px] text-muted">{subline}</span>}
                      </td>
                      <td data-label="Badan Usaha / Kota" className="px-4 py-3 whitespace-nowrap">
                        <span className="block">{it.legalEntityType || '—'}</span>
                        <span className="text-[12px] text-muted">{it.city || '—'}</span>
                      </td>
                      <td data-label="PIC" className="px-4 py-3">
                        <span className="block font-medium text-ink">{it.picName}</span>
                        <span className="block break-all text-[12px] text-muted">{it.picEmail}</span>
                      </td>
                      <td data-label="Paket" className="px-4 py-3">
                        <span className="block">{it.packageSummary?.userTierName ?? '—'} · {it.packageSummary?.storageTierName ?? '—'}</span>
                        {(it.packageSummary?.moduleNames?.length ?? 0) > 0 && (
                          <span className="block text-[12px] text-muted">{it.packageSummary.moduleNames.join(', ')}</span>
                        )}
                      </td>
                      <td data-label="Harga / bln" className="px-4 py-3 text-right font-semibold whitespace-nowrap text-ink">
                        {it.packageSummary?.monthlyPrice !== null && it.packageSummary?.monthlyPrice !== undefined
                          ? formatIDR(it.packageSummary.monthlyPrice)
                          : 'Harga khusus'}
                      </td>
                      <td data-label="Mulai" className="px-4 py-3 whitespace-nowrap text-muted">
                        {it.startChoice === 'TRIAL' ? 'Trial 30 hari' : 'Langsung berlangganan'}
                        <span className="block text-[12px]">{it.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'}</span>
                      </td>
                      <td data-label="Status" className="px-4 py-3 whitespace-nowrap"><Badge tone={meta.tone}>{meta.label}</Badge></td>
                      <td data-label="Didaftarkan" className="px-4 py-3 whitespace-nowrap text-muted">{fmtDate(it.createdAt)}</td>
                      <td data-label="Aksi" className="px-4 py-3 text-right">
                        <Link href={`/admin/verifikasi-pendaftaran/${it.id}`} className="btn-ghost !px-3 !py-1.5 text-[12px]">Detail</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Paginasi */}
      {!loading && items.length > 0 && (
        <div className="flex items-center justify-between pt-1 text-[13px] text-muted">
          <span>
            Menampilkan {rowStart + 1}–{rowStart + items.length} dari {total} pendaftaran
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-input border border-line bg-white px-3 py-1.5 font-semibold text-ink disabled:opacity-40"
            >
              Sebelumnya
            </button>
            <span className="self-center">Halaman {page}</span>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-input border border-line bg-white px-3 py-1.5 font-semibold text-ink disabled:opacity-40"
            >
              Berikutnya
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
