'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import {
  Search, Activity, RefreshCw, Pause, Play, Eye,
  Building2, CheckCircle2, PauseCircle, Database, CalendarClock,
  CreditCard, ArrowUp, ArrowDown, ArrowUpDown,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { cn } from '@/lib/utils';
import { ENTITY_FORM_LABEL, ENTITY_FORMS } from '@/lib/perusahaan/constants';
import { COMPANY_VERIFICATION_LABEL, COMPANY_VERIFICATION_STATUSES } from '@/lib/perusahaan/company-verification-constants';

/* ------------------------------------------------------------------ */
/* Phase 2 (Master Admin / Tenant / Sidebar) — List Tenant.            */
/* Backend (Phase 2, worker lain): GET /api/super/tenants/summary +    */
/* GET /api/super/tenants yang diperluas (filter server-side, paging,  */
/* sorting, `subscription` + `picName`/`picEmail`). Respons list       */
/* BERBENTUK OBJEK { items, page, perPage, total, totalPages, filters } */
/* — client WAJIB membaca data.items, bukan array polos.               */
/* ------------------------------------------------------------------ */

/** Bentuk badan usaha untuk filter (Fase 2 Company Management 2.1, Q8):
 *  24 kode + 2 nilai legacy lama ('Perseorangan', 'Lainnya') agar baris
 *  lama tetap bisa difilter. */
const LEGAL_ENTITY_TYPES: { value: string; label: string }[] = [
  ...ENTITY_FORMS.map((code) => ({
    value: code,
    label: ENTITY_FORM_LABEL[code as keyof typeof ENTITY_FORM_LABEL] ?? code,
  })),
  { value: 'Perseorangan', label: 'Perseorangan (lama)' },
  { value: 'Lainnya', label: 'Lainnya (lama)' },
];

/** Status tenant yang benar-benar dipakai codebase. 'Tidak Aktif' BUKAN */
/* satu nilai enum — summary mendefinisikannya sebagai tenantStatus !=   */
/* 'ACTIVE' — jadi tidak ada opsi filter "Tidak Aktif" tunggal.          */
/* 'Archived' dipetakan ke DELETED (tombstone pasca-retensi).            */
const TENANT_STATUSES: { value: string; label: string }[] = [
  { value: 'ACTIVE', label: 'Aktif' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'PENDING_PROVISIONING', label: 'Menunggu Provisioning' },
  { value: 'DEACTIVATED', label: 'Nonaktif' },
  { value: 'DELETED', label: 'Dihapus (arsip)' },
  { value: 'FAILED', label: 'Gagal' },
];

/** Status database yang dipakai codebase — TIDAK ADA 'READY'. */
const DB_STATUSES = ['PROVISIONING', 'ACTIVE', 'FAILED'] as const;

const PAGE_SIZE = 20;

type Filters = {
  businessType: string;
  legalEntityType: string;
  userTierId: string;
  module: string;
  tenantStatus: string;
  databaseStatus: string;
  /** Fase 8 Company Management 2.1: filter dari DB tenant (server-side). */
  industry: string;
  verificationStatus: string;
  profileStatus: string;
};

const EMPTY_FILTERS: Filters = {
  businessType: '',
  legalEntityType: '',
  userTierId: '',
  module: '',
  tenantStatus: '',
  databaseStatus: '',
  industry: '',
  verificationStatus: '',
  profileStatus: '',
};

/**
 * Default tampilan: hanya tenant Aktif. Tenant Dihapus (arsip) disembunyikan
 * sampai pengguna memilihnya sendiri di filter status ("Semua Status Tenant"
 * atau "Dihapus (arsip)"). Baris arsip tetap ada di master DB — hanya
 * tidak tampil di daftar bawaan.
 */
const DEFAULT_FILTERS: Filters = { ...EMPTY_FILTERS, tenantStatus: 'ACTIVE' };

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function daysLeft(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

function tenantStatusBadge(status: string): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'ACTIVE':
      return { tone: 'green', label: 'Aktif' };
    case 'PENDING_PROVISIONING':
      return { tone: 'amber', label: 'Menunggu Provisioning' };
    case 'SUSPENDED':
      return { tone: 'red', label: 'Suspended' };
    case 'DEACTIVATED':
      return { tone: 'gray', label: 'Nonaktif' };
    case 'DELETED':
      return { tone: 'gray', label: 'Dihapus' };
    case 'FAILED':
      return { tone: 'red', label: 'Gagal' };
    default:
      return { tone: 'gray', label: status };
  }
}

function dbStatusBadge(status: string): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'ACTIVE':
      return { tone: 'green', label: 'Aktif' };
    case 'PROVISIONING':
      return { tone: 'amber', label: 'Provisioning' };
    case 'FAILED':
      return { tone: 'red', label: 'Gagal' };
    default:
      return { tone: 'gray', label: status || '—' };
  }
}

function connBadge(status: string | null | undefined): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'HEALTHY':
      return { tone: 'green', label: 'Sehat' };
    case 'UNHEALTHY':
      return { tone: 'red', label: 'Tidak Sehat' };
    case 'PROVISIONING':
      return { tone: 'amber', label: 'Provisioning' };
    default:
      return { tone: 'gray', label: status || '—' };
  }
}

function lifecycleBadge(status: string | null | undefined): { tone: 'green' | 'amber' | 'blue' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'TRIAL':
      return { tone: 'blue', label: 'Trial' };
    case 'AKTIF':
      return { tone: 'green', label: 'Aktif' };
    case 'MENUNGGAK':
      return { tone: 'amber', label: 'Menunggak' };
    case 'DITANGGUHKAN':
      return { tone: 'red', label: 'Ditangguhkan' };
    case 'NONAKTIF':
      return { tone: 'gray', label: 'Nonaktif' };
    case 'DIHAPUS':
      return { tone: 'red', label: 'Dihapus' };
    default:
      return { tone: 'gray', label: status || '—' };
  }
}

function buildQuery(q: string, f: Filters, page: number, sortBy: string, sortDir: string): string {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (f.businessType) p.set('businessType', f.businessType);
  if (f.legalEntityType) p.set('legalEntityType', f.legalEntityType);
  if (f.userTierId) p.set('userTierId', f.userTierId);
  if (f.module) p.set('module', f.module);
  if (f.tenantStatus) p.set('tenantStatus', f.tenantStatus);
  if (f.databaseStatus) p.set('databaseStatus', f.databaseStatus);
  if (f.industry) p.set('industry', f.industry);
  if (f.verificationStatus) p.set('verificationStatus', f.verificationStatus);
  if (f.profileStatus) p.set('profileStatus', f.profileStatus);
  if (page > 1) p.set('page', String(page));
  if (sortBy !== 'createdAt') p.set('sortBy', sortBy);
  if (sortDir !== 'desc') p.set('sortDir', sortDir);
  const s = p.toString();
  return s ? `?${s}` : '';
}

function TenantsClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page') ?? '1') || 1));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  // Filter dipertahankan di query params agar tidak reset saat kembali dari Detail.
  const [qInput, setQInput] = useState(() => searchParams.get('q') ?? '');
  const [qDebounced, setQDebounced] = useState(() => searchParams.get('q') ?? '');
  const [filters, setFilters] = useState<Filters>(() => ({
    businessType: searchParams.get('businessType') ?? '',
    legalEntityType: searchParams.get('legalEntityType') ?? '',
    userTierId: searchParams.get('userTierId') ?? '',
    module: searchParams.get('module') ?? '',
    tenantStatus: searchParams.get('tenantStatus') ?? 'ACTIVE',
    databaseStatus: searchParams.get('databaseStatus') ?? '',
    industry: searchParams.get('industry') ?? '',
    verificationStatus: searchParams.get('verificationStatus') ?? '',
    profileStatus: searchParams.get('profileStatus') ?? '',
  }));
  const [sortBy, setSortBy] = useState<'createdAt' | 'companyName'>(() =>
    searchParams.get('sortBy') === 'companyName' ? 'companyName' : 'createdAt',
  );
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(() =>
    searchParams.get('sortDir') === 'asc' ? 'asc' : 'desc',
  );

  const [summary, setSummary] = useState<any>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [catalog, setCatalog] = useState<any>(null);
  // Industri aktif (untuk filter + label kolom) — dari API publik Fase 1.
  const [industries, setIndustries] = useState<any[]>([]);

  // Debounce pencarian 400 ms (pola PenggunaClient).
  useEffect(() => {
    const t = setTimeout(() => setQDebounced(qInput.trim()), 400);
    return () => clearTimeout(t);
  }, [qInput]);

  function syncUrl(next: { q: string; f: Filters; page: number; sortBy: string; sortDir: string }) {
    router.replace(`/admin/tenants${buildQuery(next.q, next.f, next.page, next.sortBy, next.sortDir)}`, { scroll: false });
  }

  // Pencarian yang sudah di-debounce: kembali ke halaman 1 + tulis ke URL.
  useEffect(() => {
    setPage(1);
    syncUrl({ q: qDebounced, f: filters, page: 1, sortBy, sortDir });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qDebounced]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        perPage: String(PAGE_SIZE),
        q: qDebounced,
        businessType: filters.businessType,
        legalEntityType: filters.legalEntityType,
        userTierId: filters.userTierId,
        module: filters.module,
        tenantStatus: filters.tenantStatus,
        databaseStatus: filters.databaseStatus,
        industry: filters.industry,
        verificationStatus: filters.verificationStatus,
        profileStatus: filters.profileStatus,
        sortBy,
        sortDir,
      });
      const r = await fetch(`/api/super/tenants?${params.toString()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat daftar tenant.');
      const d = j.data ?? {};
      setItems(Array.isArray(d.items) ? d.items : []);
      setTotal(d.total ?? 0);
      setTotalPages(Math.max(1, d.totalPages ?? 1));
      if (typeof d.page === 'number') setPage(d.page);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat daftar tenant.');
    } finally {
      setLoading(false);
    }
  }, [qDebounced, filters, page, sortBy, sortDir]);

  useEffect(() => {
    load();
  }, [load]);

  // Ringkasan + katalog dimuat sekali (angka summary dari DB asli, tanpa dummy).
  useEffect(() => {
    fetch('/api/super/tenants/summary')
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setSummary(j.data);
        else setSummaryFailed(true);
      })
      .catch(() => setSummaryFailed(true));
    // Katalog dinamis untuk filter Paket + nama tier/modul di kolom Langganan.
    // /api/super/pricing/catalog butuh PLATFORM_PACKAGES_MANAGE; bila 403,
    // pakai /api/public/pricing (tanpa auth, bentuk sama).
    (async () => {
      for (const url of ['/api/super/pricing/catalog', '/api/public/pricing']) {
        try {
          const r = await fetch(url);
          const j = await r.json();
          if (j.success && j.data) {
            setCatalog(j.data);
            return;
          }
        } catch {
          /* coba sumber berikutnya */
        }
      }
    })();
    // Daftar industri aktif untuk filter Industri + label kolom.
    fetch('/api/public/master-data/industries')
      .then((r) => r.json())
      .then((j) => {
        if (j.success && Array.isArray(j.data)) setIndustries(j.data);
      })
      .catch(() => { /* filter industri tetap jalan tanpa daftar */ });
  }, []);

  const tierNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of catalog?.userTiers ?? []) m.set(t.id, t.name);
    return m;
  }, [catalog]);
  const storageNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of catalog?.storageTiers ?? []) m.set(t.id, t.name);
    return m;
  }, [catalog]);
  const moduleNameByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const mod of catalog?.modules ?? []) m.set(mod.moduleKey, mod.name);
    return m;
  }, [catalog]);
  const industryNameByCode = useMemo(() => {
    const m = new Map<string, string>();
    for (const ind of industries) m.set(ind.code, ind.name);
    return m;
  }, [industries]);

  const hasActiveFilters =
    qDebounced !== '' ||
    (Object.keys(filters) as (keyof Filters)[]).some((k) => filters[k] !== DEFAULT_FILTERS[k]) ||
    page !== 1 ||
    sortBy !== 'createdAt' ||
    sortDir !== 'desc';

  function changeFilter(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    setPage(1);
    syncUrl({ q: qDebounced, f: next, page: 1, sortBy, sortDir });
  }

  function changeSort(col: 'createdAt' | 'companyName') {
    const nextDir = sortBy === col ? (sortDir === 'asc' ? 'desc' : 'asc') : col === 'companyName' ? 'asc' : 'desc';
    setSortBy(col);
    setSortDir(nextDir);
    syncUrl({ q: qDebounced, f: filters, page, sortBy: col, sortDir: nextDir });
  }

  function goPage(p: number) {
    const next = Math.min(Math.max(1, p), totalPages);
    setPage(next);
    syncUrl({ q: qDebounced, f: filters, page: next, sortBy, sortDir });
  }

  function resetFilters() {
    setQInput('');
    setQDebounced('');
    setFilters(DEFAULT_FILTERS);
    setPage(1);
    setSortBy('createdAt');
    setSortDir('desc');
    router.replace('/admin/tenants', { scroll: false });
  }

  async function postAction(path: string, key: string, okMsg: string) {
    setBusy(key);
    try {
      const r = await fetch(path, { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Aksi gagal.');
      toast.success(okMsg);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Aksi gagal.');
    } finally {
      setBusy('');
    }
  }

  async function checkHealth(t: any) {
    setBusy(`health:${t.id}`);
    try {
      const r = await fetch(`/api/super/tenants/${t.id}/health`, { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Cek kesehatan gagal.');
      const d = j.data;
      if (d.ok) {
        toast.success(`Database "${t.companyName}" sehat (${d.tableCount ?? '?'} tabel, migrasi ${d.migrationVersion || '—'}).`);
      } else {
        const failed = (d.checks || []).filter((c: any) => !c.ok).map((c: any) => c.name).join(', ');
        toast.error(`Database "${t.companyName}" tidak sehat: ${failed || 'cek gagal'}. Lihat detail tenant.`);
      }
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Cek kesehatan gagal.');
    } finally {
      setBusy('');
    }
  }

  async function retryProvision(t: any) {
    if (!confirm(`Ulangi provisioning untuk "${t.companyName}"?`)) return;
    await postAction(`/api/super/tenants/${t.id}/retry`, `retry:${t.id}`, `Provisioning "${t.companyName}" dimulai ulang.`);
  }

  async function toggleSuspend(t: any) {
    const suspending = t.tenantStatus !== 'SUSPENDED';
    if (suspending) {
      if (!confirm(`Suspend tenant "${t.companyName}"?\n\nPengguna tenant ini TIDAK BISA login sampai tenant diaktifkan kembali. Data tidak dihapus.`)) return;
      await postAction(`/api/super/tenants/${t.id}/suspend`, `suspend:${t.id}`, `Tenant "${t.companyName}" di-suspend.`);
    } else {
      if (!confirm(`Aktifkan kembali tenant "${t.companyName}"?`)) return;
      await postAction(`/api/super/tenants/${t.id}/reactivate`, `suspend:${t.id}`, `Tenant "${t.companyName}" diaktifkan kembali.`);
    }
  }

  function subscriptionCell(t: any) {
    const s = t.subscription;
    if (!s) return <span className="text-muted">—</span>;
    const lb = lifecycleBadge(s.lifecycleStatus);
    const tier = s.userTierId ? tierNameById.get(s.userTierId) : undefined;
    const storage = s.storageTierId ? storageNameById.get(s.storageTierId) : undefined;
    const moduleNames: string[] = Array.isArray(s.moduleKeys)
      ? s.moduleKeys.map((k: string) => moduleNameByKey.get(k) ?? k)
      : [];
    return (
      <div className="space-y-1">
        <span className="block font-medium text-ink">
          {tier ?? storage ?? s.plan ?? '—'}
          {tier && storage ? ` · ${storage}` : ''}
        </span>
        {moduleNames.length > 0 && (
          <span className="block text-[12px] text-muted" title={moduleNames.join(', ')}>
            {moduleNames.length} modul: {moduleNames.slice(0, 2).join(', ')}
            {moduleNames.length > 2 ? ` +${moduleNames.length - 2}` : ''}
          </span>
        )}
        <Badge tone={lb.tone}>{lb.label}</Badge>
      </div>
    );
  }

  function masaAktifCell(t: any) {
    const s = t.subscription;
    if (!s) return <span className="text-muted">—</span>;
    const end = s.lifecycleStatus === 'TRIAL' ? s.trialEndsAt : s.currentPeriodEndsAt;
    if (!end) return <span className="text-muted">{lifecycleBadge(s.lifecycleStatus).label}</span>;
    const left = daysLeft(end);
    return (
      <div>
        <span className="block whitespace-nowrap">{fmtDate(end)}</span>
        {left != null && (
          <span className="block text-[12px] text-muted">
            {left > 0 ? `sisa ${left} hari` : left === 0 ? 'berakhir hari ini' : `berakhir ${-left} hari lalu`}
          </span>
        )}
      </div>
    );
  }

  const summaryCards = [
    { label: 'Total Tenant', value: summary?.total, icon: Building2, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30', title: 'Semua baris Tenant di master DB.' },
    { label: 'Tenant Aktif', value: summary?.active, icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30', title: 'tenantStatus = ACTIVE.' },
    { label: 'Tenant Tidak Aktif', value: summary?.inactive, icon: PauseCircle, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30', title: 'tenantStatus ≠ ACTIVE (suspended, nonaktif, pending, gagal, dihapus).' },
    { label: 'Database Aktif', value: summary?.databaseActive, icon: Database, tone: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30', title: 'databaseStatus = ACTIVE.' },
    { label: 'Tenant Baru (bulan ini)', value: summary?.newThisMonth, icon: CalendarClock, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30', title: 'Dibuat sejak awal bulan berjalan (WIB).' },
    { label: 'Tenant Berlangganan', value: summary?.subscribed, icon: CreditCard, tone: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30', title: 'Punya langganan dengan lifecycle TRIAL atau AKTIF.' },
  ];

  const selectCls = 'h-8 rounded-btn border border-line bg-white dark:bg-slate-900 px-2 py-1.5 text-[12.5px] text-ink';

  function sortIcon(col: 'createdAt' | 'companyName') {
    if (sortBy !== col) return <ArrowUpDown className="inline h-3.5 w-3.5 ml-1 text-muted" />;
    return sortDir === 'asc'
      ? <ArrowUp className="inline h-3.5 w-3.5 ml-1 text-brand" />
      : <ArrowDown className="inline h-3.5 w-3.5 ml-1 text-brand" />;
  }

  const rowStart = (page - 1) * PAGE_SIZE;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">List Tenant</h1>
        <p className="text-sm text-muted">Kelola seluruh perusahaan, kantor, paket berlangganan, pengguna, dan database tenant yang terdaftar di WOORK.</p>
      </div>

      {/* Kartu ringkasan — pola SuperDashboard, angka dari GET /api/super/tenants/summary */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {summaryCards.map((c) => (
          <Card key={c.label} className="!p-5">
            <div className="flex items-center gap-3">
              <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-btn', c.tone)}>
                <c.icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[22px] font-bold text-ink leading-none">{summary ? (c.value ?? 0) : summaryFailed ? '—' : '…'}</p>
                <p className="text-[12px] text-muted mt-1 leading-tight">{c.label}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>
      {summaryFailed && (
        <p className="text-[12.5px] text-danger">Ringkasan gagal dimuat — daftar tenant di bawah tetap bisa dipakai.</p>
      )}

      {/* Filter bar — semua filter AND; dipertahankan di query params */}
      <Card>
        <div className="flex flex-wrap items-end gap-1.5">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
            <Input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Cari nama perusahaan, Tenant ID, PIC..."
              className="!pl-9 !h-8 !py-1.5 !text-[12.5px]"
              aria-label="Cari tenant"
            />
          </div>
          <select value={filters.businessType} onChange={(e) => changeFilter({ businessType: e.target.value })} className={selectCls} aria-label="Filter jenis usaha">
            <option value="">Semua Jenis Usaha</option>
            <option value="UMKM">UMKM</option>
            <option value="BADAN_USAHA">Badan Usaha</option>
          </select>
          <select value={filters.legalEntityType} onChange={(e) => changeFilter({ legalEntityType: e.target.value })} className={selectCls} aria-label="Filter bentuk badan usaha">
            <option value="">Semua Bentuk Badan Usaha</option>
            {LEGAL_ENTITY_TYPES.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <select value={filters.userTierId} onChange={(e) => changeFilter({ userTierId: e.target.value })} className={selectCls} aria-label="Filter tier pengguna" title="Paket: tier pengguna (dari katalog)">
            <option value="">Semua Tier Pengguna</option>
            {(catalog?.userTiers ?? []).map((t: any) => (
              <option key={t.id} value={t.id}>{t.name}{t.maxUsers != null ? ` (s.d. ${t.maxUsers} user)` : ''}</option>
            ))}
          </select>
          <select value={filters.module} onChange={(e) => changeFilter({ module: e.target.value })} className={selectCls} aria-label="Filter modul" title="Paket: modul berbayar (dari katalog)">
            <option value="">Semua Modul</option>
            {(catalog?.modules ?? []).map((m: any) => (
              <option key={m.moduleKey} value={m.moduleKey}>{m.name}</option>
            ))}
          </select>
          <select value={filters.tenantStatus} onChange={(e) => changeFilter({ tenantStatus: e.target.value })} className={selectCls} aria-label="Filter status tenant">
            <option value="">Semua Status Tenant</option>
            {TENANT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          <select value={filters.databaseStatus} onChange={(e) => changeFilter({ databaseStatus: e.target.value })} className={selectCls} aria-label="Filter status database">
            <option value="">Semua Status Database</option>
            {DB_STATUSES.map((v) => (
              <option key={v} value={v}>{v === 'ACTIVE' ? 'Aktif' : v === 'PROVISIONING' ? 'Provisioning' : 'Gagal'}</option>
            ))}
          </select>
          <select value={filters.industry} onChange={(e) => changeFilter({ industry: e.target.value })} className={selectCls} aria-label="Filter industri" title="Industri perusahaan (dari database tenant)">
            <option value="">Semua Industri</option>
            {industries.map((ind: any) => (
              <option key={ind.code} value={ind.code}>{ind.name}</option>
            ))}
          </select>
          <select value={filters.verificationStatus} onChange={(e) => changeFilter({ verificationStatus: e.target.value })} className={selectCls} aria-label="Filter status verifikasi" title="Status verifikasi perusahaan aktif (Fase 5)">
            <option value="">Semua Status Verifikasi</option>
            {COMPANY_VERIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>{COMPANY_VERIFICATION_LABEL[s]}</option>
            ))}
          </select>
          <select value={filters.profileStatus} onChange={(e) => changeFilter({ profileStatus: e.target.value })} className={selectCls} aria-label="Filter kelengkapan profil" title="Kelengkapan profil perusahaan (dari database tenant)">
            <option value="">Semua Kelengkapan Profil</option>
            <option value="LENGKAP">Profil Lengkap</option>
            <option value="BELUM_LENGKAP">Profil Belum Lengkap</option>
          </select>
          <button onClick={resetFilters} disabled={!hasActiveFilters && !loading} className="btn-ghost !h-8 !py-1.5 text-[12.5px] disabled:opacity-50">
            Reset Filter
          </button>
        </div>
        <p className="mt-2 text-[12.5px] text-muted">
          Menampilkan {items.length} dari {total} tenant
          {totalPages > 1 ? ` · Halaman ${page} dari ${totalPages}` : ''}
          {loading ? ' — memuat…' : ''}
        </p>
      </Card>

      {loading ? (
        <Card><p className="text-sm text-muted text-center py-8">Memuat daftar tenant…</p></Card>
      ) : error ? (
        <Card>
          <p className="text-sm text-danger text-center py-4">{error}</p>
          <div className="text-center pb-4">
            <button onClick={() => load()} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
          </div>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <p className="text-sm text-muted text-center py-8">{total === 0 && !hasActiveFilters ? 'Belum ada tenant.' : 'Tidak ada tenant yang cocok dengan filter.'}</p>
          {hasActiveFilters && (
            <div className="text-center pb-4">
              <button onClick={resetFilters} className="btn-secondary !py-2 text-[13px]">Reset Filter</button>
            </div>
          )}
        </Card>
      ) : (
        <Card className="!p-0 overflow-x-auto">
          <table className="w-full min-w-[1500px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">No</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">
                  <button onClick={() => changeSort('companyName')} className="inline-flex items-center font-semibold hover:text-ink" title="Urutkan berdasarkan nama perusahaan">
                    Perusahaan {sortIcon('companyName')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Tenant Code</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">PIC</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Database</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Status Tenant</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Status DB</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Migrasi</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Kesehatan Terakhir</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Langganan</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Industri</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Verifikasi</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Jumlah Pengguna</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Masa Aktif</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">
                  <button onClick={() => changeSort('createdAt')} className="inline-flex items-center font-semibold hover:text-ink" title="Urutkan berdasarkan tanggal daftar">
                    Tanggal Daftar {sortIcon('createdAt')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-right sticky top-0 right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t, idx) => {
                const ts = tenantStatusBadge(t.tenantStatus);
                const ds = dbStatusBadge(t.databaseStatus);
                const cs = connBadge(t.connectionStatus);
                const suspended = t.tenantStatus === 'SUSPENDED';
                return (
                  <tr key={t.id} className="border-b border-line last:border-0 align-top">
                    <td className="px-3 py-3 text-center text-muted">{rowStart + idx + 1}</td>
                    <td className="px-4 py-3">
                      <Link href={`/admin/tenants/${t.id}`} className="block font-bold text-ink hover:text-brand">{t.companyName}</Link>
                      <span className="text-[12px] text-muted">{t.companySlug}</span>
                      {t.businessType && (
                        <span className="block text-[12px] text-muted">{t.businessType === 'UMKM' ? 'UMKM' : 'Badan Usaha'}{t.legalEntityType ? ` · ${ENTITY_FORM_LABEL[t.legalEntityType as keyof typeof ENTITY_FORM_LABEL] ?? t.legalEntityType}` : ''}</span>
                      )}
                    </td>
                    <td className="px-4 py-3"><code className="text-[12px] bg-canvas px-1.5 py-0.5 rounded">{t.tenantCode}</code></td>
                    <td className="px-4 py-3">
                      {t.picName ? (
                        <>
                          <span className="block font-medium text-ink">{t.picName}</span>
                          {t.picEmail && <span className="block text-[12px] text-muted break-all">{t.picEmail}</span>}
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="block">{t.databaseName}</span>
                      <span className="text-[12px] text-muted">{t.databaseHost}:{t.databasePort}</span>
                    </td>
                    <td className="px-4 py-3"><Badge tone={ts.tone}>{ts.label}</Badge></td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1 items-start">
                        <Badge tone={ds.tone}>{ds.label}</Badge>
                        <Badge tone={cs.tone}>{cs.label}</Badge>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <code className="text-[12px]">{t.migrationVersion || '—'}</code>
                    </td>
                    <td className="px-4 py-3 text-muted whitespace-nowrap">{fmtDateTime(t.lastHealthCheck)}</td>
                    <td className="px-4 py-3">{subscriptionCell(t)}</td>
                    <td className="px-4 py-3">
                      {t.industry ? (
                        <>
                          <span className="block">{industryNameByCode.get(t.industry) ?? t.industry}</span>
                          {t.customIndustryName && <span className="block text-[12px] text-muted">{t.customIndustryName}</span>}
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {t.verificationStatus ? (
                        <div className="flex flex-col gap-1 items-start">
                          <Badge tone={t.verificationStatus === 'TERVERIFIKASI' ? 'green' : t.verificationStatus === 'MENUNGGU_VERIFIKASI' ? 'amber' : t.verificationStatus === 'DITOLAK' ? 'red' : 'gray'}>
                            {COMPANY_VERIFICATION_LABEL[t.verificationStatus] ?? t.verificationStatus}
                          </Badge>
                          {t.profileStatus && (
                            <span className="text-[12px] text-muted">
                              Profil: {t.profileStatus === 'LENGKAP' ? 'Lengkap' : 'Belum lengkap'}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted" title="Jumlah pengguna belum tersedia di API list tenant — lihat detail tenant.">—</td>
                    <td className="px-4 py-3 text-muted">{masaAktifCell(t)}</td>
                    <td className="px-4 py-3 text-muted whitespace-nowrap">{fmtDate(t.createdAt)}</td>
                    <td className="px-4 py-3 sticky right-0 bg-white dark:bg-slate-900">
                      <div className="flex justify-end">
                        <ActionMenu
                          items={[
                            { label: 'Detail', icon: Eye, onClick: () => router.push(`/admin/tenants/${t.id}`) },
                            { label: 'Cek kesehatan database', icon: Activity, disabled: busy !== '', onClick: () => checkHealth(t) },
                            { label: 'Ulangi provisioning', icon: RefreshCw, hidden: t.tenantStatus === 'ACTIVE', disabled: busy !== '', onClick: () => retryProvision(t) },
                            { divider: true },
                            { label: suspended ? 'Aktifkan kembali' : 'Suspend tenant', icon: suspended ? Play : Pause, disabled: busy !== '', onClick: () => toggleSuspend(t) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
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

      <p className="text-[12px] text-muted">
        Catatan: kolom Jumlah Pengguna menampilkan “—” karena API list tenant belum mengembalikan jumlah pengguna per tenant —
        jumlah membership dan user mirror tersedia di halaman detail tenant.
      </p>
    </div>
  );
}

export function TenantsClient() {
  return (
    <Suspense
      fallback={
        <div className="space-y-5">
          <Card><p className="text-sm text-muted text-center py-8">Memuat daftar tenant…</p></Card>
        </div>
      }
    >
      <TenantsClientInner />
    </Suspense>
  );
}
