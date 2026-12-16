'use client';

// Antrean verifikasi perusahaan aktif — WOORK Company Management 2.1,
// Fase 8 (UI yang ditunda dari Fase 5; API sudah ada di
// /api/super/verifikasi-perusahaan). Status dibaca dari database tenant
// (Organization.verificationStatus), bukan dari pendaftaran.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { Clock, AlertTriangle, CheckCircle2, FileText, XCircle, Eye } from 'lucide-react';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { COMPANY_VERIFICATION_LABEL, COMPANY_VERIFICATION_STATUSES } from '@/lib/perusahaan/company-verification-constants';
import { cn } from '@/lib/utils';
import { Suspense } from 'react';

const PAGE_SIZE = 20;

type QueueItem = {
  tenantId: string;
  tenantCode: string;
  companyName: string;
  verificationStatus: string;
  documentsTotal: number;
  documentsPending: number;
  documentsVerified: number;
  documentsNeedRevision: number;
  documentsRejected: number;
  createdAt: string;
  error?: string;
};

function statusTone(status: string): 'green' | 'amber' | 'red' | 'gray' | 'blue' {
  switch (status) {
    case 'TERVERIFIKASI': return 'green';
    case 'MENUNGGU_VERIFIKASI': return 'amber';
    case 'PERLU_PERBAIKAN': return 'amber';
    case 'DITOLAK': return 'red';
    case 'ERROR': return 'red';
    default: return 'gray';
  }
}

function fmtDate(v: string): string {
  return new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function CompanyVerificationClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page') ?? '1') || 1));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qInput, setQInput] = useState(() => searchParams.get('q') ?? '');
  const [qDebounced, setQDebounced] = useState(() => searchParams.get('q') ?? '');
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(qInput.trim()), 400);
    return () => clearTimeout(t);
  }, [qInput]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (status) params.set('status', status);
      if (qDebounced) params.set('q', qDebounced);
      const r = await fetch(`/api/super/verifikasi-perusahaan?${params.toString()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat antrean verifikasi.');
      const d = j.data ?? {};
      setItems(Array.isArray(d.items) ? d.items : []);
      setCounts(d.counts ?? {});
      setTotal(d.total ?? 0);
      setTotalPages(Math.max(1, Math.ceil((d.total ?? 0) / PAGE_SIZE)));
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat antrean verifikasi.');
    } finally {
      setLoading(false);
    }
  }, [page, status, qDebounced]);

  useEffect(() => {
    load();
  }, [load]);

  function syncUrl(nextStatus: string, nextQ: string, nextPage: number) {
    const p = new URLSearchParams();
    if (nextStatus) p.set('status', nextStatus);
    if (nextQ) p.set('q', nextQ);
    if (nextPage > 1) p.set('page', String(nextPage));
    const s = p.toString();
    router.replace(`/admin/verifikasi-perusahaan${s ? `?${s}` : ''}`, { scroll: false });
  }

  function changeStatus(v: string) {
    setStatus(v);
    setPage(1);
    syncUrl(v, qDebounced, 1);
  }

  useEffect(() => {
    setPage(1);
    syncUrl(status, qDebounced, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qDebounced]);

  function goPage(p: number) {
    const next = Math.min(Math.max(1, p), totalPages);
    setPage(next);
    syncUrl(status, qDebounced, next);
  }

  // Bar filter "Tambah filter..." (ListFilter) — semantik SAMA (q debounce
  // 400 ms + status, server-side + sinkronisasi URL via changeStatus /
  // efek qDebounced yang sudah ada, seperti tombol Reset Filter lama).
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQInput(value as string);
    else if (key === 'status') changeStatus(value as string);
  }

  function removeFilter(key: string) {
    if (key === 'q') { setQInput(''); setQDebounced(''); }
    else if (key === 'status') changeStatus('');
  }

  function resetFilters() {
    setQInput('');
    setQDebounced('');
    changeStatus('');
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari nama perusahaan, kode tenant…',
      value: qInput,
    },
    {
      key: 'status',
      label: 'Status Verifikasi',
      type: 'select',
      options: [
        { value: '', label: 'Semua Status' },
        ...COMPANY_VERIFICATION_STATUSES.map((s) => ({
          value: s,
          label: COMPANY_VERIFICATION_LABEL[s],
        })),
      ],
      value: status,
    },
  ];

  const summaryCards = [
    { label: 'Menunggu Verifikasi', value: counts.MENUNGGU_VERIFIKASI ?? 0, icon: Clock, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
    { label: 'Perlu Perbaikan', value: counts.PERLU_PERBAIKAN ?? 0, icon: AlertTriangle, tone: 'bg-orange-50 text-orange-600 dark:bg-orange-900/30' },
    { label: 'Terverifikasi', value: counts.TERVERIFIKASI ?? 0, icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
    { label: 'Belum Diajukan', value: counts.BELUM_DIAJUKAN ?? 0, icon: FileText, tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800' },
    { label: 'Ditolak', value: counts.DITOLAK ?? 0, icon: XCircle, tone: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30' },
  ];

  const rowStart = (page - 1) * PAGE_SIZE;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Verifikasi Perusahaan</h1>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {summaryCards.map((c) => (
          <Card key={c.label} className="!p-5">
            <div className="flex items-center gap-3">
              <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-btn', c.tone)}>
                <c.icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[22px] font-bold text-ink leading-none">{c.value}</p>
                <p className="text-[12px] text-muted mt-1 leading-tight">{c.label}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Card>
        <ListFilter
          kinds={filterKinds}
          onApply={applyFilter}
          onRemove={removeFilter}
          onReset={resetFilters}
        />
        <p className="mt-3 text-[12.5px] text-muted">
          Menampilkan {items.length} dari {total} perusahaan
          {totalPages > 1 ? ` · Halaman ${page} dari ${totalPages}` : ''}
          {loading ? ' — memuat…' : ''}
        </p>
      </Card>

      {loading ? (
        <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat antrean…" /></Card>
      ) : error ? (
        <Card>
          <p className="text-sm text-danger text-center py-4">{error}</p>
          <div className="text-center pb-4">
            <button onClick={() => load()} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
          </div>
        </Card>
      ) : items.length === 0 ? (
        <Card><p className="text-sm text-muted text-center py-8">Tidak ada perusahaan yang cocok dengan filter.</p></Card>
      ) : (
        <Card className="!p-0 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                <th className="px-4 py-3 font-semibold">Perusahaan</th>
                <th className="px-4 py-3 font-semibold">Tenant Code</th>
                <th className="px-4 py-3 font-semibold">Status Verifikasi</th>
                <th className="px-4 py-3 font-semibold">Dokumen</th>
                <th className="px-4 py-3 font-semibold">Terdaftar</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t, idx) => (
                <tr key={t.tenantId} className="border-b border-line last:border-0 align-top">
                  <td data-label="No" className="px-3 py-3 text-center text-muted">{rowStart + idx + 1}</td>
                  <td data-label="Perusahaan" className="px-4 py-3">
                    <Link href={`/admin/verifikasi-perusahaan/${t.tenantCode}`} className="block font-bold text-ink hover:text-brand">{t.companyName}</Link>
                    {t.error && <span className="block text-[12px] text-danger">{t.error}</span>}
                  </td>
                  <td data-label="Tenant Code" className="px-4 py-3"><code className="text-[12px] bg-canvas px-1.5 py-0.5 rounded">{t.tenantCode}</code></td>
                  <td data-label="Status Verifikasi" className="px-4 py-3">
                    <Badge tone={statusTone(t.verificationStatus)}>
                      {COMPANY_VERIFICATION_LABEL[t.verificationStatus] ?? t.verificationStatus}
                    </Badge>
                  </td>
                  <td data-label="Dokumen" className="px-4 py-3">
                    <span className="block">{t.documentsTotal} dokumen</span>
                    <span className="block text-[12px] text-muted">
                      {t.documentsPending} menunggu · {t.documentsVerified} terverifikasi
                      {t.documentsNeedRevision > 0 ? ` · ${t.documentsNeedRevision} perlu perbaikan` : ''}
                      {t.documentsRejected > 0 ? ` · ${t.documentsRejected} ditolak` : ''}
                    </span>
                  </td>
                  <td data-label="Terdaftar" className="px-4 py-3 text-muted whitespace-nowrap">{fmtDate(t.createdAt)}</td>
                  <td data-label="Aksi" className="px-4 py-3 text-right">
                    <Link href={`/admin/verifikasi-perusahaan/${t.tenantCode}`} className="btn-ghost !px-2 !py-1.5 text-[12.5px] inline-flex items-center gap-1">
                      <Eye className="h-3.5 w-3.5" /> Detail
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-[12.5px] text-muted">
          <button disabled={page <= 1 || loading} onClick={() => goPage(page - 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">‹ Sebelumnya</button>
          <span>Halaman {page} dari {totalPages}</span>
          <button disabled={page >= totalPages || loading} onClick={() => goPage(page + 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">Berikutnya ›</button>
        </div>
      )}
    </div>
  );
}

export function CompanyVerificationClient() {
  return (
    <Suspense fallback={<Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat antrean…" /></Card>}>
      <CompanyVerificationClientInner />
    </Suspense>
  );
}
