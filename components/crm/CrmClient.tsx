'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Avatar, Badge, CardTitle } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Pagination } from '@/components/ui/search';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { EmptyState, ErrorState, Skeleton, NoResults } from '@/components/ui/states';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { customerSchema } from '@/lib/validation';
import { maskPhone, timeAgo, cn } from '@/lib/utils';
import { Plus, Pencil, Trash2, KanbanSquare, FileDown, Star, Bookmark } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { TagPicker } from './TagPicker';
import {
  CompaniesModal, ImportModal, MergeModal, CustomFieldsModal,
  type CompanyItem, type CustomFieldDefItem,
} from './CrmFase3Panels';
import { CUSTOMER_STAGES, CUSTOMER_STAGE_FILTER_VALUES, CUSTOMER_STAGE_KALAH } from '@/lib/crm/pipeline';
import { z } from 'zod';

type CustomerForm = z.infer<typeof customerSchema>;

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  companyId: string | null;
  stage: string;
  score: string | null;
  ownerId: string | null;
  owner: { id: string; name: string } | null;
  tags: Array<{ id: string; name: string }>;
  channel: string | null;
  source: string | null;
  isFavorite: boolean;
  createdAt: string;
  nextFollowUp: string | null;
  updatedAt: string;
}

interface SavedViewItem {
  id: string;
  name: string;
  definition: Record<string, any>;
}

// Satu pipeline (lib/crm/pipeline.ts): 6 nilai Customer.stage;
// filter menyertakan Kalah (hasil sinkronisasi LeadStage Kalah).
const STAGES: string[] = [...CUSTOMER_STAGES];

/** Unduh CSV lewat fetch agar 403 (tanpa CRM_EXPORT) tampil sebagai toast, bukan halaman JSON. */
async function downloadExport() {
  try {
    const r = await fetch('/api/customers/export');
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      throw new Error(j?.message || 'Gagal mengekspor.');
    }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'pelanggan.csv'; a.click();
    URL.revokeObjectURL(url);
  } catch (e: any) { toast.error(e.message || 'Gagal mengekspor.'); }
}

export function CrmClient() {
  const router = useRouter();
  const [items, setItems] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  // Filter lanjutan + sort/group Fase 2 CRM.
  const [score, setScore] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [tagId, setTagId] = useState('');
  const [source, setSource] = useState('');
  const [dateField, setDateField] = useState<'created' | 'activity'>('created');
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [sort, setSort] = useState('updatedAt');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [groupBy, setGroupBy] = useState('');
  const [groups, setGroups] = useState<Array<{ key: string; label: string; total: number }> | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [tags, setTags] = useState<Array<{ id: string; name: string }>>([]);
  const [views, setViews] = useState<SavedViewItem[]>([]);
  const [activeViewId, setActiveViewId] = useState('');
  const [viewModal, setViewModal] = useState<{ mode: 'create' | 'rename'; name: string } | null>(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [deleting, setDeleting] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  // Peringatan duplikat dari server (409): daftar pelanggan mirip +
  // data form yang tertahan untuk jalan keluar sadar "Tetap Simpan".
  const [dupWarning, setDupWarning] = useState<{
    data: CustomerForm;
    duplicates: Array<{ id: string; name: string; phone: string | null; email: string | null; company: string | null; match: string }>;
  } | null>(null);
  // Anggota yang bisa jadi pemilik pelanggan (pola assignment bersama).
  const [members, setMembers] = useState<Array<{ id: string; name: string; role: string | null }>>([]);
  // Fase 3 CRM: perusahaan, field custom, panel impor/merge.
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [fieldDefs, setFieldDefs] = useState<CustomFieldDefItem[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [panel, setPanel] = useState<'companies' | 'import' | 'merge' | 'fields' | null>(null);
  const [customValues, setCustomValues] = useState<Record<string, any>>({});
  const [newCompanyName, setNewCompanyName] = useState('');

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CustomerForm>({ resolver: zodResolver(customerSchema) });
  const formTags = watch('tags') ?? [];

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '10' });
      if (q.trim()) params.set('q', q.trim());
      if (stage) params.set('stage', stage);
      if (score) params.set('score', score);
      if (ownerId) params.set('ownerId', ownerId);
      if (tagId) params.set('tagId', tagId);
      if (companyId) params.set('companyId', companyId);
      if (source) params.set('source', source);
      if (dateRange.from || dateRange.to) {
        params.set('dateField', dateField);
        if (dateRange.from) params.set('dateFrom', dateRange.from);
        if (dateRange.to) params.set('dateTo', dateRange.to);
      }
      if (favoriteOnly) params.set('favorite', '1');
      params.set('sort', sort);
      params.set('dir', dir);
      if (groupBy) params.set('groupBy', groupBy);
      const r = await fetch(`/api/customers?${params}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setItems(j.data.items);
      setTotalPages(j.data.totalPages);
      setTotal(j.data.total);
      setGroups(j.data.groups ?? null);
      if (Array.isArray(j.data.sources)) setSources(j.data.sources);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat pelanggan.');
    } finally {
      setLoading(false);
    }
  }, [page, q, stage, score, ownerId, tagId, companyId, source, dateField, dateRange, favoriteOnly, sort, dir, groupBy]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [q, stage, score, ownerId, tagId, companyId, source, dateField, dateRange, favoriteOnly, sort, dir, groupBy]);

  // Pemilik (filter + form), katalog label, dan tampilan tersimpan
  // CRM dimuat sekali (izin CRM_VIEW di server).
  useEffect(() => {
    let alive = true;
    fetch('/api/assignable-members?for=crm')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setMembers(j.data);
      })
      .catch(() => {});
    fetch('/api/tags?for=crm')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setTags(j.data);
      })
      .catch(() => {});
    fetch('/api/crm/companies')
      .then((r) => r.json())
      .then((j) => { if (alive && j.success) setCompanies(j.data); })
      .catch(() => {});
    fetch('/api/crm/custom-fields')
      .then((r) => r.json())
      .then((j) => { if (alive && j.success) setFieldDefs(j.data); })
      .catch(() => {});
    fetch('/api/saved-views?module=CRM')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setViews(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const refreshFase3 = useCallback(() => {
    fetch('/api/crm/companies').then((r) => r.json())
      .then((j) => { if (j.success) setCompanies(j.data); }).catch(() => {});
    fetch('/api/crm/custom-fields').then((r) => r.json())
      .then((j) => { if (j.success) setFieldDefs(j.data); }).catch(() => {});
    load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setCustomValues({});
    setNewCompanyName('');
    reset({ name: '', phone: '', email: '', company: '', companyId: '', stage: 'Baru', tags: [], ownerId: '' });
    setModalOpen(true);
  }

  async function openEdit(c: Customer) {
    setEditing(c);
    setNewCompanyName('');
    reset({
      name: c.name,
      phone: c.phone ?? '',
      email: c.email ?? '',
      company: c.company ?? '',
      companyId: c.companyId ?? '',
      stage: c.stage,
      score: (c.score as any) ?? undefined,
      tags: c.tags.map((t) => t.name),
      ownerId: c.ownerId ?? '',
    });
    setCustomValues({});
    setModalOpen(true);
    try {
      const r = await fetch(`/api/customers/${c.id}`);
      const j = await r.json();
      if (j.success && Array.isArray(j.data.customValues)) {
        const values: Record<string, any> = {};
        for (const v of j.data.customValues) if (v.value !== null) values[v.key] = v.value;
        setCustomValues(values);
      }
    } catch { /* form tetap bisa dipakai tanpa nilai custom */ }
  }

  async function submitCustomer(data: CustomerForm, confirmDuplicate: boolean) {
    const r = await fetch(editing ? `/api/customers/${editing.id}` : '/api/customers', {
      method: editing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(confirmDuplicate ? { ...data, confirmDuplicate: true } : data),
    });
    const j = await r.json();
    if (!j.success) {
      if (r.status === 409 && j.errors?.code === 'DUPLICATE_CUSTOMER') {
        setDupWarning({ data, duplicates: j.errors.duplicates ?? [] });
        return;
      }
      throw new Error(j.message);
    }
    toast.success(editing ? 'Pelanggan diperbarui.' : 'Pelanggan ditambahkan.');
    setDupWarning(null);
    setModalOpen(false);
    load();
  }

  async function onSubmit(data: CustomerForm) {
    try {
      const payload: CustomerForm = {
        ...data,
        companyId: newCompanyName.trim() ? '' : data.companyId || '',
        companyName: newCompanyName.trim() || undefined,
        customValues,
      };
      await submitCustomer(payload, false);
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan.');
    }
  }

  async function confirmDuplicateSave() {
    if (!dupWarning) return;
    setBusy(true);
    try {
      await submitCustomer(dupWarning.data, true);
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan.');
    } finally {
      setBusy(false);
    }
  }

  async function doDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/customers/${deleting.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pelanggan dihapus.');
      setDeleting(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus.');
    } finally {
      setBusy(false);
    }
  }

  const hasFilter =
    q.trim() !== '' || stage !== '' || score !== '' || ownerId !== '' || tagId !== '' ||
    source !== '' || dateRange.from !== '' || dateRange.to !== '' || favoriteOnly;

  function currentDefinition(): Record<string, any> {
    return {
      ...(q.trim() ? { q: q.trim() } : {}),
      ...(stage ? { stage } : {}),
      ...(score ? { score } : {}),
      ...(ownerId ? { ownerId } : {}),
      ...(tagId ? { tagId } : {}),
      ...(source ? { source } : {}),
      ...(dateRange.from || dateRange.to
        ? {
            dateField,
            ...(dateRange.from ? { dateFrom: dateRange.from } : {}),
            ...(dateRange.to ? { dateTo: dateRange.to } : {}),
          }
        : {}),
      ...(favoriteOnly ? { favorite: true } : {}),
      ...(sort !== 'updatedAt' ? { sort } : {}),
      ...(dir !== 'desc' ? { dir } : {}),
      ...(groupBy ? { groupBy } : {}),
    };
  }

  function applyView(view: SavedViewItem) {
    const d = view.definition ?? {};
    setQ(d.q || '');
    setStage(d.stage || '');
    setScore(d.score || '');
    setOwnerId(d.ownerId || '');
    setTagId(d.tagId || '');
    setSource(d.source || '');
    setDateField(d.dateField === 'activity' ? 'activity' : 'created');
    setDateRange({ from: d.dateFrom || '', to: d.dateTo || '' });
    setFavoriteOnly(d.favorite === true);
    setSort(d.sort || 'updatedAt');
    setDir(d.dir === 'asc' ? 'asc' : 'desc');
    setGroupBy(d.groupBy || '');
    setActiveViewId(view.id);
    setPage(1);
  }

  async function submitViewModal() {
    if (!viewModal || viewBusy) return;
    const name = viewModal.name.trim();
    if (!name) return;
    setViewBusy(true);
    try {
      const isRename = viewModal.mode === 'rename';
      const r = await fetch(isRename ? `/api/saved-views/${activeViewId}` : '/api/saved-views', {
        method: isRename ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isRename ? { name } : { module: 'CRM', name, definition: currentDefinition() },
        ),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (isRename) {
        setViews((prev) => prev.map((v) => (v.id === j.data.id ? j.data : v)));
        toast.success('Nama tampilan diubah.');
      } else {
        setViews((prev) => [...prev, j.data].sort((a, b) => a.name.localeCompare(b.name, 'id')));
        setActiveViewId(j.data.id);
        toast.success('Tampilan tersimpan.');
      }
      setViewModal(null);
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan tampilan.');
    } finally {
      setViewBusy(false);
    }
  }

  async function deleteActiveView() {
    const view = views.find((v) => v.id === activeViewId);
    if (!view || viewBusy) return;
    if (!confirm(`Hapus tampilan "${view.name}"?`)) return;
    setViewBusy(true);
    try {
      const r = await fetch(`/api/saved-views/${view.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setViews((prev) => prev.filter((v) => v.id !== view.id));
      setActiveViewId('');
      toast.success('Tampilan dihapus.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus tampilan.');
    } finally {
      setViewBusy(false);
    }
  }

  async function toggleFavorite(c: Customer) {
    const next = !c.isFavorite;
    setItems((prev) => prev.map((x) => (x.id === c.id ? { ...x, isFavorite: next } : x)));
    try {
      const r = await fetch(`/api/customers/${c.id}/favorite`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: next }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (favoriteOnly && !next) load();
    } catch (e: any) {
      setItems((prev) => prev.map((x) => (x.id === c.id ? { ...x, isFavorite: !next } : x)));
      toast.error(e.message || 'Gagal mengubah favorit.');
    }
  }

  // Bar filter "Tambah filter..." (ListFilter).
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
    else if (key === 'stage') setStage(value as string);
    else if (key === 'score') setScore(value as string);
    else if (key === 'ownerId') setOwnerId(value as string);
    else if (key === 'tagId') setTagId(value as string);
    else if (key === 'source') setSource(value as string);
    else if (key === 'dateRange') setDateRange(value as { from: string; to: string });
    setActiveViewId('');
    setPage(1);
  }

  function removeFilter(key: string) {
    if (key === 'dateRange') applyFilter(key, { from: '', to: '' });
    else applyFilter(key, '');
  }

  function resetFilters() {
    setQ('');
    setStage('');
    setScore('');
    setOwnerId('');
    setTagId('');
    setSource('');
    setDateRange({ from: '', to: '' });
    setFavoriteOnly(false);
    setSort('updatedAt');
    setDir('desc');
    setGroupBy('');
    setActiveViewId('');
    setPage(1);
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari nama, telepon, email…',
      value: q,
    },
    {
      key: 'stage',
      label: 'Tahap',
      type: 'select',
      options: CUSTOMER_STAGE_FILTER_VALUES.map((s) => ({ value: s, label: s })),
      value: stage,
    },
    {
      key: 'score',
      label: 'Skor',
      type: 'select',
      options: ['Tinggi', 'Sedang', 'Rendah'].map((s) => ({ value: s, label: s })),
      value: score,
    },
    {
      key: 'ownerId',
      label: 'Pemilik',
      type: 'select',
      options: [
        { value: 'none', label: 'Tanpa pemilik' },
        ...members.map((m) => ({ value: m.id, label: m.name })),
      ],
      value: ownerId,
    },
    {
      key: 'tagId',
      label: 'Label',
      type: 'select',
      options: tags.map((t) => ({ value: t.id, label: t.name })),
      value: tagId,
    },
    {
      key: 'source',
      label: 'Sumber',
      type: 'select',
      options: sources.map((s) => ({ value: s, label: s })),
      value: source,
    },
    {
      key: 'dateRange',
      label: dateField === 'activity' ? 'Aktivitas terakhir' : 'Tanggal dibuat',
      type: 'date-range',
      value: dateRange,
    },
  ];

  const rowStart = (page - 1) * 10;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">CRM</h1>
          <p className="text-sm text-muted">{total} pelanggan terdaftar</p>
        </div>
        {/* Fase 5 UI/UX: 10 tombol header tidak muat di HP (overflow
            horizontal). Di HP aksi sekunder masuk menu ⋮, tombol utama
            tetap terlihat; di desktop semua tombol tampil membungkus. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden flex-wrap gap-2 lg:flex">
            <Link href="/crm/leads" className="btn-secondary">
              <KanbanSquare className="h-4 w-4" /> Papan Calon Pelanggan
            </Link>
            <Link href="/crm/laporan" className="btn-secondary">Laporan</Link>
            <Link href="/crm/otomasi" className="btn-secondary">Otomasi</Link>
            <Link href="/crm/api" className="btn-secondary">API &amp; Webhook</Link>
            <button onClick={() => setPanel('companies')} className="btn-secondary">Perusahaan</button>
            <button onClick={() => setPanel('import')} className="btn-secondary">Impor CSV</button>
            <button onClick={() => setPanel('merge')} className="btn-secondary">Gabung Duplikat</button>
            <button onClick={() => setPanel('fields')} className="btn-secondary">Kolom Tambahan</button>
            <button onClick={downloadExport} className="btn-secondary">
              <FileDown className="h-4 w-4" /> Ekspor CSV
            </button>
          </div>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> Tambah Pelanggan
          </Button>
          <span className="lg:hidden">
            <ActionMenu
              label="Menu CRM lainnya"
              items={[
                { label: 'Papan Calon Pelanggan', icon: KanbanSquare, onClick: () => router.push('/crm/leads') },
                { label: 'Laporan', onClick: () => router.push('/crm/laporan') },
                { label: 'Otomasi', onClick: () => router.push('/crm/otomasi') },
                { label: 'API & Webhook', onClick: () => router.push('/crm/api') },
                { divider: true },
                { label: 'Perusahaan', onClick: () => setPanel('companies') },
                { label: 'Impor CSV', onClick: () => setPanel('import') },
                { label: 'Gabung Duplikat', onClick: () => setPanel('merge') },
                { label: 'Kolom Tambahan', onClick: () => setPanel('fields') },
                { label: 'Ekspor CSV', icon: FileDown, onClick: downloadExport },
              ]}
            />
          </span>
        </div>
      </div>

      <div className="card !p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Bookmark className="h-4 w-4 text-muted" />
          <select
            className="input !w-auto !py-1.5 !text-[12.5px]"
            value={activeViewId}
            aria-label="Tampilan tersimpan"
            onChange={(e) => {
              const view = views.find((v) => v.id === e.target.value);
              if (view) applyView(view);
              else setActiveViewId('');
            }}
          >
            <option value="">Semua pelanggan</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn-secondary !text-[12.5px]"
            onClick={() => setViewModal({ mode: 'create', name: '' })}
          >
            Simpan tampilan
          </button>
          {activeViewId && (
            <ActionMenu
              items={[
                {
                  label: 'Ubah nama tampilan',
                  icon: Pencil,
                  onClick: () =>
                    setViewModal({
                      mode: 'rename',
                      name: views.find((v) => v.id === activeViewId)?.name ?? '',
                    }),
                },
                { divider: true },
                { label: 'Hapus tampilan', icon: Trash2, danger: true, onClick: deleteActiveView },
              ]}
            />
          )}
          <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
          <button
            type="button"
            onClick={() => { setFavoriteOnly((v) => !v); setActiveViewId(''); setPage(1); }}
            className={`inline-flex items-center gap-1.5 inline-flex min-h-11 items-center rounded-lg border px-3 py-2 text-[12.5px] font-medium ${
              favoriteOnly ? 'border-amber-300 bg-amber-50 text-amber-700' : 'border-line text-muted hover:text-ink'
            }`}
            aria-pressed={favoriteOnly}
          >
            <Star className={`h-3.5 w-3.5 ${favoriteOnly ? 'fill-amber-400 text-amber-400' : ''}`} />
            Favorit saya
          </button>
          <select
            className="input !w-auto !py-1.5 !text-[12.5px]"
            value={dateField}
            aria-label="Jenis tanggal filter"
            onChange={(e) => { setDateField(e.target.value as 'created' | 'activity'); setPage(1); }}
          >
            <option value="created">Tanggal: dibuat</option>
            <option value="activity">Tanggal: aktivitas terakhir</option>
          </select>
          <select
            className="input !w-auto !py-1.5 !text-[12.5px]"
            value={sort}
            aria-label="Urutkan"
            onChange={(e) => { setSort(e.target.value); setPage(1); }}
          >
            <option value="updatedAt">Urut: aktivitas terakhir</option>
            <option value="name">Urut: nama</option>
            <option value="createdAt">Urut: tanggal dibuat</option>
            <option value="nextFollowUp">Urut: follow up berikutnya</option>
          </select>
          <button
            type="button"
            className="btn-secondary !text-[12.5px]"
            onClick={() => { setDir((d) => (d === 'asc' ? 'desc' : 'asc')); setPage(1); }}
            aria-label="Balik arah urutan"
          >
            {dir === 'asc' ? 'Naik ↑' : 'Turun ↓'}
          </button>
          <select
            className="input !w-auto !py-1.5 !text-[12.5px]"
            value={groupBy}
            aria-label="Kelompokkan"
            onChange={(e) => { setGroupBy(e.target.value); setPage(1); }}
          >
            <option value="">Tanpa grup</option>
            <option value="stage">Grup: tahap</option>
            <option value="owner">Grup: pemilik</option>
            <option value="company">Grup: perusahaan</option>
          </select>
        </div>
          <select
            className="input !w-auto !py-1.5 !text-[12.5px]"
            value={companyId}
            aria-label="Filter perusahaan"
            onChange={(e) => { setCompanyId(e.target.value); setActiveViewId(''); setPage(1); }}
          >
            <option value="">Semua perusahaan</option>
            <option value="none">Tanpa perusahaan</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetFilters} />
      </div>

      {loading ? (
        <div className="table-wrap p-4 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : error ? (
        <div className="card"><ErrorState message={error} onRetry={load} /></div>
      ) : items.length === 0 ? (
        <div className="card">
          {hasFilter ? (
            <NoResults onClear={resetFilters} />
          ) : (
            <EmptyState
              title="Belum ada pelanggan"
              description="Tambahkan pelanggan pertama Anda untuk mulai mengelola relasi."
              action={<Button onClick={openCreate}><Plus className="h-4 w-4" /> Tambah Pelanggan</Button>}
            />
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th className="w-11 !px-3 !text-center !normal-case">No</th>
                <th>Nama</th>
                <th>Kontak</th>
                <th>Tahap</th>
                <th>Pemilik</th>
                <th>Aktivitas Terakhir</th>
                <th className="!text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                // Urutan tampil mengikuti urutan grup dari server
                // (total grup = seluruh hasil filter, bukan halaman ini).
                const ordered =
                  groupBy && groups
                    ? groups.flatMap((g) =>
                        items.filter(
                          (c) =>
                            (groupBy === 'stage' ? c.stage : groupBy === 'company' ? c.companyId ?? 'none' : c.ownerId ?? 'none') === g.key,
                        ),
                      )
                    : items;
                const seen = new Set<string>();
                return ordered.map((c, idx) => {
                  const groupKey = groupBy
                    ? groupBy === 'stage'
                      ? c.stage
                      : groupBy === 'company'
                        ? c.companyId ?? 'none'
                        : c.ownerId ?? 'none'
                    : null;
                  const group = groupKey ? groups?.find((g) => g.key === groupKey) : null;
                  const showHeader = !!group && !seen.has(group.key);
                  if (group) seen.add(group.key);
                  return (
                    <Fragment key={c.id}>
                      {showHeader && group && (
                        <tr key={`group-${group.key}`} className="bg-canvas">
                          <td colSpan={7} className="!py-2 text-[12.5px] font-semibold text-ink">
                            {groupBy === 'stage' ? 'Tahap' : groupBy === 'company' ? 'Perusahaan' : 'Pemilik'}: {group.label}
                            <span className="ml-2 font-normal text-muted">{group.total} pelanggan</span>
                          </td>
                        </tr>
                      )}
                      <tr key={c.id}>
                        <td data-label="No" className="!px-3 text-center text-muted">{rowStart + idx + 1}</td>
                        <td data-label="Nama">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleFavorite(c)}
                              aria-label={c.isFavorite ? 'Lepas favorit' : 'Tandai favorit'}
                              aria-pressed={c.isFavorite}
                              className="shrink-0 rounded p-0.5 text-muted hover:text-amber-500"
                            >
                              <Star className={`h-4 w-4 ${c.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                            </button>
                            <Link href={`/crm/customers/${c.id}`} className="flex items-center gap-2.5 group">
                              <Avatar name={c.name} size={34} />
                              <span>
                                <span className="block font-semibold text-ink group-hover:text-brand group-hover:underline">
                                  {c.name}
                                </span>
                                {c.company && <span className="block text-[12px] text-muted">{c.company}</span>}
                                {c.tags.length > 0 && (
                                  <span className="mt-1 flex flex-wrap gap-1">
                                    {c.tags.map((t) => (
                                      <Badge key={t.id} tone="gray">{t.name}</Badge>
                                    ))}
                                  </span>
                                )}
                              </span>
                            </Link>
                          </div>
                        </td>
                        <td data-label="Kontak">
                          <span className="block text-[13px] text-ink">{maskPhone(c.phone)}</span>
                          {c.email && <span className="block text-[12px] text-muted">{c.email}</span>}
                        </td>
                        <td data-label="Tahap">
                          <Badge tone="blue">{c.stage}</Badge>
                          {c.score && (
                            <Badge tone={c.score === 'Tinggi' ? 'green' : 'amber'} className="ml-1.5">
                              {c.score}
                            </Badge>
                          )}
                        </td>
                        <td data-label="Pemilik" className="text-[13px] text-muted">{c.owner?.name ?? '-'}</td>
                        <td data-label="Aktivitas Terakhir" className="text-[13px] text-muted">{timeAgo(c.updatedAt)}</td>
                        <td data-label="Aksi">
                          <div className="flex justify-end">
                            <ActionMenu
                              items={[
                                {
                                  label: c.isFavorite ? 'Lepas favorit' : 'Tandai favorit',
                                  icon: Star,
                                  onClick: () => toggleFavorite(c),
                                },
                                { label: 'Ubah', icon: Pencil, onClick: () => openEdit(c) },
                                { divider: true },
                                { label: 'Hapus', icon: Trash2, danger: true, onClick: () => setDeleting(c) },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    </Fragment>
                  );
                });
              })()}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onPage={setPage} />
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Ubah Pelanggan' : 'Tambah Pelanggan'}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Nama lengkap" error={errors.name?.message}>
              <Input placeholder="Bu Sari" {...register('name')} />
            </Field>
            <Field label="Nomor WhatsApp" error={errors.phone?.message}>
              <Input placeholder="62812xxxxxxx" {...register('phone')} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Email" optional error={errors.email?.message}>
              <Input type="email" placeholder="nama@email.com" {...register('email')} />
            </Field>
            <Field label="Perusahaan" optional>
              <select className="input" {...register('companyId')}>
                <option value="">— Tanpa perusahaan —</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <Input
                className="mt-2"
                placeholder="Atau perusahaan baru…"
                value={newCompanyName}
                onChange={(e) => setNewCompanyName(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Tahap">
              <select className="input" {...register('stage')}>
                {STAGES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
                {editing?.stage === CUSTOMER_STAGE_KALAH && (
                  <option value={CUSTOMER_STAGE_KALAH}>{CUSTOMER_STAGE_KALAH}</option>
                )}
              </select>
            </Field>
            <Field label="Skor" optional>
              <select className="input" {...register('score')}>
                <option value="">-</option>
                {['Tinggi', 'Sedang', 'Rendah'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Usaha" optional>
              <Input placeholder="Toko kue" {...register('business')} />
            </Field>
            <Field label="Minat" optional>
              <Input placeholder="Paket Pro" {...register('interest')} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Anggaran" optional>
              <Input placeholder="Rp 5 juta/bulan" {...register('budget')} />
            </Field>
            <Field label="Pemilik" optional>
              <select className="input" {...register('ownerId')}>
                <option value="">{editing ? '— Tanpa pemilik —' : 'Saya sendiri'}</option>
                {editing?.owner && !members.some((m) => m.id === editing.owner!.id) && (
                  <option value={editing.owner.id}>{editing.owner.name} (tidak aktif)</option>
                )}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}{m.role ? ` (${m.role})` : ''}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {fieldDefs.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-4">
              {fieldDefs.map((def) => (
                <Field key={def.id} label={def.label} optional={!def.required}>
                  {def.type === 'SELECT' ? (
                    <select
                      className="input"
                      value={customValues[def.key] ?? ''}
                      onChange={(e) => setCustomValues({ ...customValues, [def.key]: e.target.value })}
                    >
                      <option value="">-</option>
                      {(def.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : def.type === 'BOOLEAN' ? (
                    <select
                      className="input"
                      value={customValues[def.key] === undefined ? '' : String(customValues[def.key])}
                      onChange={(e) => setCustomValues({ ...customValues, [def.key]: e.target.value === '' ? '' : e.target.value === 'true' })}
                    >
                      <option value="">-</option>
                      <option value="true">Ya</option>
                      <option value="false">Tidak</option>
                    </select>
                  ) : (
                    <Input
                      type={def.type === 'NUMBER' ? 'number' : def.type === 'DATE' ? 'date' : 'text'}
                      value={customValues[def.key] ?? ''}
                      onChange={(e) => setCustomValues({ ...customValues, [def.key]: e.target.value })}
                    />
                  )}
                </Field>
              ))}
            </div>
          )}
          <Field label="Label" optional>
            <TagPicker
              surface="crm"
              value={formTags}
              onChange={(tags) => setValue('tags', tags, { shouldDirty: true })}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <Button type="submit" loading={isSubmitting}>
              {editing ? 'Simpan Perubahan' : 'Tambah Pelanggan'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!dupWarning}
        onClose={() => setDupWarning(null)}
        title="Kemungkinan pelanggan duplikat"
      >
        <div className="space-y-4">
          <p className="text-[13px] text-muted">
            Nomor telepon atau email yang Anda masukkan sama dengan pelanggan yang sudah ada:
          </p>
          <div className="space-y-2">
            {dupWarning?.duplicates.map((d) => (
              <div key={d.id} className="rounded-xl border border-line p-3">
                <p className="text-[13px] font-semibold text-ink">{d.name}</p>
                <p className="text-[12px] text-muted">
                  {[d.company, d.phone, d.email].filter(Boolean).join(' · ') || '-'}
                  {' — '}
                  {d.match === 'both'
                    ? 'telepon & email sama'
                    : d.match === 'phone'
                      ? 'telepon sama'
                      : 'email sama'}
                </p>
              </div>
            ))}
          </div>
          <p className="text-[13px] text-muted">
            Bila ini orang yang sama, batalkan dan gunakan data yang sudah ada atau gabungkan
            lewat menu Gabung Duplikat. Telepon/email yang sama persis tidak bisa disimpan dua
            kali (indeks unik) — ubah salah satunya bila memang pelanggan berbeda.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setDupWarning(null)}>
              Batal, periksa lagi
            </button>
            <Button onClick={confirmDuplicateSave} loading={busy}>
              Tetap Simpan
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!viewModal}
        onClose={() => setViewModal(null)}
        title={viewModal?.mode === 'rename' ? 'Ubah Nama Tampilan' : 'Simpan Tampilan'}
      >
        <div className="space-y-4">
          <Field label="Nama tampilan">
            <Input
              placeholder="Contoh: Prospek panas saya"
              value={viewModal?.name ?? ''}
              onChange={(e) =>
                setViewModal((v) => (v ? { ...v, name: e.target.value } : v))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitViewModal();
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setViewModal(null)}>
              Batal
            </button>
            <Button onClick={submitViewModal} loading={viewBusy}>
              {viewModal?.mode === 'rename' ? 'Simpan Nama' : 'Simpan Tampilan'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={doDelete}
        loading={busy}
        title="Hapus pelanggan"
        message={`Yakin ingin menghapus ${deleting?.name}? Semua data terkait (percakapan, lead, follow up) ikut terhapus.`}
        confirmLabel="Ya, hapus"
      />
      <CompaniesModal open={panel === 'companies'} onClose={() => setPanel(null)} onChanged={refreshFase3} />
      <ImportModal open={panel === 'import'} onClose={() => setPanel(null)} onDone={refreshFase3} />
      <MergeModal open={panel === 'merge'} onClose={() => setPanel(null)} onDone={refreshFase3} />
      <CustomFieldsModal open={panel === 'fields'} onClose={() => setPanel(null)} onChanged={refreshFase3} />
    </div>
  );
}
