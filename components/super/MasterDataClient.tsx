'use client';

// CRUD master data perusahaan — WOORK Company Management 2.1, Fase 8.
// Satu komponen generik untuk 6 jenis master data (industri, jenis usaha,
// bentuk badan, syarat dokumen, profil kompresi, kebijakan verifikasi) +
// tab Wilayah (read-only, tautan ke emsifa — wilayah TIDAK dikelola di DB).
// Form dirender dari definisi field lib/super/master-data-kinds.ts.
// TIDAK ADA hard-delete: hanya nonaktifkan (isActive=false) / aktifkan lagi.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { Plus, Pencil, Ban, CheckCircle2, MapPin } from 'lucide-react';
import {
  MASTER_DATA_KINDS,
  type FieldDef,
  type MasterDataKind,
} from '@/lib/super/master-data-kinds';
import { formatBytes } from '@/lib/perusahaan/constants';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

type Row = Record<string, any>;

function displayValue(kind: MasterDataKind, field: FieldDef, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field.type === 'boolean') return value ? 'Ya' : 'Tidak';
  if (field.type === 'stringArray') {
    return Array.isArray(value) ? value.join(', ') || '—' : String(value);
  }
  if (field.key === 'maxBytes' || field.key === 'targetSizeBytes' || field.key === 'maxInputBytes') {
    return typeof value === 'number' ? formatBytes(value) : String(value);
  }
  if (field.type === 'number' || field.type === 'float') {
    return typeof value === 'number' ? value.toLocaleString('id-ID') : String(value);
  }
  const s = String(value);
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
}

function emptyFormValues(kind: MasterDataKind, row?: Row | null): Record<string, string> {
  const def = MASTER_DATA_KINDS.find((k) => k.kind === kind)!;
  const out: Record<string, string> = {};
  for (const f of def.fields) {
    const v = row?.[f.key];
    if (f.type === 'boolean') out[f.key] = v ? 'true' : 'false';
    else if (v === null || v === undefined) out[f.key] = '';
    else if (f.type === 'stringArray') out[f.key] = Array.isArray(v) ? v.join(', ') : String(v);
    else out[f.key] = String(v);
  }
  return out;
}

function formValuesToPayload(kind: MasterDataKind, values: Record<string, string>): Record<string, unknown> {
  const def = MASTER_DATA_KINDS.find((k) => k.kind === kind)!;
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    const raw = (values[f.key] ?? '').trim();
    if (f.type === 'boolean') out[f.key] = raw === 'true';
    else if (f.type === 'number' || f.type === 'float') out[f.key] = raw === '' ? null : Number(raw);
    else if (f.type === 'stringArray') out[f.key] = raw === '' ? [] : raw.split(',').map((x) => x.trim()).filter(Boolean);
    else out[f.key] = raw === '' ? null : raw;
  }
  return out;
}

export function MasterDataClient({ canManage }: { canManage: boolean }) {
  const [activeKind, setActiveKind] = useState<MasterDataKind>('industries');
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qInput, setQInput] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'true' | 'false'>('all');
  const [busy, setBusy] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [confirmRow, setConfirmRow] = useState<Row | null>(null);

  // Opsi bentuk badan untuk field entityTypeCode (syarat dokumen).
  const [entityTypeOptions, setEntityTypeOptions] = useState<{ value: string; label: string }[]>([]);

  // Info wilayah (tab Wilayah).
  const [regions, setRegions] = useState<any>(null);
  const [regionsFailed, setRegionsFailed] = useState(false);

  // Tab 'regions' bukan jenis master data — fallback ke definisi pertama
  // supaya kindDef/tableFields tidak pernah null (cabang regions tidak
  // memakai keduanya).
  const kindDef = useMemo(
    () => MASTER_DATA_KINDS.find((k) => k.kind === activeKind) ?? MASTER_DATA_KINDS[0],
    [activeKind],
  );
  // Kolom tabel: 4 field pertama (bukan boolean) + status.
  const tableFields = useMemo(
    () => kindDef.fields.filter((f) => f.type !== 'boolean').slice(0, 4),
    [kindDef],
  );

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(qInput.trim()), 400);
    return () => clearTimeout(t);
  }, [qInput]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        perPage: String(PAGE_SIZE),
        q: qDebounced,
      });
      if (statusFilter !== 'all') params.set('isActive', statusFilter);
      const r = await fetch(`/api/super/master-data/${activeKind}?${params.toString()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat master data.');
      const d = j.data ?? {};
      setItems(Array.isArray(d.items) ? d.items : []);
      setTotal(d.total ?? 0);
      setTotalPages(Math.max(1, d.totalPages ?? 1));
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat master data.');
    } finally {
      setLoading(false);
    }
  }, [activeKind, page, qDebounced, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (activeKind !== 'document-requirements' && !modalOpen) return;
    fetch('/api/super/master-data/entity-types?perPage=100')
      .then((r) => r.json())
      .then((j) => {
        if (j.success && Array.isArray(j.data?.items)) {
          setEntityTypeOptions(
            j.data.items.map((t: any) => ({ value: t.code, label: `${t.name} (${t.code})` })),
          );
        }
      })
      .catch(() => {});
  }, [activeKind, modalOpen]);

  useEffect(() => {
    fetch('/api/super/master-data/regions')
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setRegions(j.data);
        else setRegionsFailed(true);
      })
      .catch(() => setRegionsFailed(true));
  }, []);

  // Filter bar ListFilter ("Tambah filter..."). Perilaku halaman per jalur
  // dipertahankan: pencarian (debounce 400 ms) TIDAK mereset halaman,
  // sedangkan perubahan dropdown status selalu kembali ke halaman 1.
  const filterKinds: ListFilterKind[] = [
    { key: 'q', label: 'Pencarian', type: 'search', placeholder: `Cari ${kindDef.labelSingular.toLowerCase()}…`, value: qInput },
    {
      key: 'status', label: 'Status', type: 'select', value: statusFilter === 'all' ? '' : statusFilter,
      options: [
        { value: 'true', label: 'Aktif' },
        { value: 'false', label: 'Nonaktif' },
      ],
    },
  ];

  function applyFilter(key: string, value: ListFilterValue) {
    const v = typeof value === 'string' ? value : '';
    if (key === 'q') {
      setQInput(v);
      return;
    }
    setStatusFilter(v === '' ? 'all' : (v as 'true' | 'false'));
    setPage(1);
  }

  function removeFilter(key: string) {
    applyFilter(key, '');
  }

  function resetListFilters() {
    setQInput('');
    // Reset status mengikuti jalur dropdown lama (halaman 1) hanya bila
    // status memang berubah; pencarian saja tidak mereset halaman.
    if (statusFilter !== 'all') {
      setStatusFilter('all');
      setPage(1);
    }
  }

  function changeKind(kind: MasterDataKind) {
    setActiveKind(kind);
    setPage(1);
    setQInput('');
    setQDebounced('');
    setStatusFilter('all');
  }

  function openCreate() {
    setEditing(null);
    setFormValues(emptyFormValues(activeKind, null));
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setFormValues(emptyFormValues(activeKind, row));
    setFormError('');
    setModalOpen(true);
  }

  async function submitForm() {
    setFormError('');
    setBusy('save');
    try {
      const payload = formValuesToPayload(activeKind, formValues);
      const url = editing
        ? `/api/super/master-data/${activeKind}/${editing.id}`
        : `/api/super/master-data/${activeKind}`;
      const r = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal menyimpan.');
      toast.success(editing ? 'Master data diubah.' : 'Master data ditambahkan.');
      setModalOpen(false);
      await load();
    } catch (e: any) {
      setFormError(e.message || 'Gagal menyimpan.');
    } finally {
      setBusy('');
    }
  }

  async function toggleActive(row: Row) {
    const next = !row.isActive;
    setBusy(`toggle:${row.id}`);
    try {
      const r = await fetch(`/api/super/master-data/${activeKind}/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: next }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal mengubah status.');
      toast.success(next ? 'Data diaktifkan kembali.' : 'Data dinonaktifkan — tidak lagi muncul di form publik.');
      setConfirmRow(null);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status.');
    } finally {
      setBusy('');
    }
  }

  const rowStart = (page - 1) * PAGE_SIZE;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Preferensi Data Perusahaan</h1>
      </div>

      {/* Tab jenis master data */}
      <div className="flex flex-wrap gap-2">
        {MASTER_DATA_KINDS.map((k) => (
          <button
            key={k.kind}
            onClick={() => changeKind(k.kind)}
            className={cn(
              'rounded-btn px-3 py-2 text-[13px] font-medium border',
              activeKind === k.kind
                ? 'bg-brand text-white border-brand'
                : 'bg-white dark:bg-slate-900 text-ink border-line hover:border-brand',
            )}
          >
            {k.label}
          </button>
        ))}
        <button
          onClick={() => changeKind('regions' as MasterDataKind)}
          className={cn(
            'rounded-btn px-3 py-2 text-[13px] font-medium border inline-flex items-center gap-1.5',
            activeKind === ('regions' as MasterDataKind)
              ? 'bg-brand text-white border-brand'
              : 'bg-white dark:bg-slate-900 text-ink border-line hover:border-brand',
          )}
        >
          <MapPin className="h-4 w-4" /> Wilayah
        </button>
      </div>

      {activeKind === ('regions' as MasterDataKind) ? (
        <Card>
          <h2 className="text-[16px] font-semibold text-ink mb-2">Wilayah Administratif Indonesia</h2>
          <p className="text-sm text-muted leading-relaxed">
            Wilayah <strong className="text-ink">bukan</strong> data master di database — sumbernya API publik emsifa
            (<code className="text-[12px] bg-canvas px-1 py-0.5 rounded">lib/perusahaan/regions.ts</code>) dengan
            snapshot JSON statis sebagai fallback bila emsifa gagal. Karena itu tidak ada CRUD wilayah di sini;
            yang dikelola admin adalah industri, bentuk badan, syarat dokumen, profil kompresi, dan kebijakan verifikasi.
          </p>
          {regionsFailed ? (
            <p className="text-sm text-danger mt-4">Info wilayah gagal dimuat.</p>
          ) : regions ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
              <div>
                <p className="text-[22px] font-bold text-ink">{regions.provinces}</p>
                <p className="text-[12px] text-muted">Provinsi (snapshot)</p>
              </div>
              <div>
                <p className="text-[22px] font-bold text-ink">{regions.regencies}</p>
                <p className="text-[12px] text-muted">Kabupaten/Kota (snapshot)</p>
              </div>
              <div className="col-span-2">
                <p className="text-[13px] text-ink">Sumber: {regions.source} — snapshot {regions.snapshotDate}</p>
                <p className="text-[12px] text-muted mt-1">{regions.note}</p>
                <a href={regions.sourceUrl} target="_blank" rel="noreferrer" className="text-[13px] text-brand hover:underline">
                  Buka API emsifa ↗
                </a>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted mt-4">Memuat info wilayah…</p>
          )}
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[240px] flex-1">
                <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetListFilters} />
              </div>
              {canManage && (
                <button onClick={openCreate} className="btn-primary inline-flex items-center gap-1.5 !py-2 text-[13px]">
                  <Plus className="h-4 w-4" /> Tambah {kindDef.labelSingular}
                </button>
              )}
            </div>
            <p className="mt-3 text-[12.5px] text-muted">
              Menampilkan {items.length} dari {total} {kindDef.label.toLowerCase()}
              {totalPages > 1 ? ` · Halaman ${page} dari ${totalPages}` : ''}
              {loading ? ' — memuat…' : ''}
            </p>
          </Card>

          {loading ? (
            <Card><p className="text-sm text-muted text-center py-8">Memuat…</p></Card>
          ) : error ? (
            <Card>
              <p className="text-sm text-danger text-center py-4">{error}</p>
              <div className="text-center pb-4">
                <button onClick={() => load()} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
              </div>
            </Card>
          ) : items.length === 0 ? (
            <Card><p className="text-sm text-muted text-center py-8">Belum ada data — tambah {kindDef.labelSingular.toLowerCase()} baru.</p></Card>
          ) : (
            <Card className="!p-0 overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-[13px] table-cards">
                <thead>
                  <tr className="border-b border-line text-muted">
                    <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                    {tableFields.map((f) => (
                      <th key={f.key} className="px-4 py-3 font-semibold">{f.label}</th>
                    ))}
                    <th className="px-4 py-3 font-semibold">Status</th>
                    {canManage && <th className="px-4 py-3 font-semibold text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((row, idx) => (
                    <tr key={row.id} className="border-b border-line last:border-0 align-top">
                      <td data-label="No" className="px-3 py-3 text-center text-muted">{rowStart + idx + 1}</td>
                      {tableFields.map((f) => (
                        <td key={f.key} className="px-4 py-3">
                          <span className={cn(f.key === 'code' || f.key === 'key' || f.key === 'docType' ? 'font-mono text-[12px]' : '')}>
                            {displayValue(activeKind, f, row[f.key])}
                          </span>
                        </td>
                      ))}
                      <td data-label="Status" className="px-4 py-3">
                        <Badge tone={row.isActive ? 'green' : 'gray'}>{row.isActive ? 'Aktif' : 'Nonaktif'}</Badge>
                        {activeKind === 'verification-policies' && row.isDefault && (
                          <Badge tone="blue" className="ml-1">Default</Badge>
                        )}
                      </td>
                      {canManage && (
                        <td data-label="Aksi" className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            <button onClick={() => openEdit(row)} className="btn-ghost !px-2 !py-1.5 text-[12.5px] inline-flex items-center gap-1" title="Ubah">
                              <Pencil className="h-3.5 w-3.5" /> Ubah
                            </button>
                            <button
                              onClick={() => setConfirmRow(row)}
                              disabled={busy !== ''}
                              className="btn-ghost !px-2 !py-1.5 text-[12.5px] inline-flex items-center gap-1 disabled:opacity-50"
                              title={row.isActive ? 'Nonaktifkan (soft deactivate)' : 'Aktifkan kembali'}
                            >
                              {row.isActive ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                              {row.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-[12.5px] text-muted">
              <button disabled={page <= 1 || loading} onClick={() => setPage(page - 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">‹ Sebelumnya</button>
              <span>Halaman {page} dari {totalPages}</span>
              <button disabled={page >= totalPages || loading} onClick={() => setPage(page + 1)} className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50">Berikutnya ›</button>
            </div>
          )}
          <p className="text-[12px] text-muted">
            Setiap tambah/ubah/nonaktifkan tercatat di Audit Global (PlatformAuditLog). Data nonaktif tidak muncul di form publik &amp; tidak bisa dipilih lagi, tapi data tenant yang sudah memakai kode itu tidak diubah.
          </p>
        </>
      )}

      {/* Modal tambah/ubah */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Ubah ${kindDef.labelSingular}` : `Tambah ${kindDef.labelSingular}`} wide>
        <div className="space-y-4">
          {kindDef.fields.map((f) => {
            const disabled = !!editing && !!f.readOnlyOnEdit;
            const value = formValues[f.key] ?? '';
            return (
              <div key={f.key}>
                <label className="block text-[13px] font-medium text-ink mb-1">
                  {f.label}
                  {f.required && <span className="text-danger"> *</span>}
                </label>
                {f.type === 'boolean' ? (
                  <select
                    value={value}
                    disabled={disabled}
                    onChange={(e) => setFormValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    className="input w-full"
                  >
                    <option value="true">Ya</option>
                    <option value="false">Tidak</option>
                  </select>
                ) : f.type === 'enum' ? (
                  <select
                    value={value}
                    disabled={disabled}
                    onChange={(e) => setFormValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    className="input w-full"
                  >
                    <option value="">— Pilih —</option>
                    {(f.options ?? (f.optionsSource === 'entity-types' ? entityTypeOptions : [])).map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                ) : f.type === 'text' ? (
                  <textarea
                    value={value}
                    disabled={disabled}
                    onChange={(e) => setFormValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    className="input w-full"
                    rows={3}
                    placeholder={f.placeholder}
                  />
                ) : (
                  <Input
                    type={f.type === 'number' || f.type === 'float' ? 'number' : 'text'}
                    value={value}
                    disabled={disabled}
                    onChange={(e) => setFormValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                  />
                )}
                {f.help && <p className="text-[12px] text-muted mt-1">{f.help}</p>}
                {disabled && <p className="text-[12px] text-muted mt-1">Tidak bisa diubah setelah dibuat.</p>}
              </div>
            );
          })}
          {formError && <p className="text-sm text-danger">{formError}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={() => setModalOpen(false)} className="btn-ghost !py-2 text-[13px]">Batal</button>
            <button onClick={submitForm} disabled={busy === 'save'} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
              {busy === 'save' ? 'Menyimpan…' : editing ? 'Simpan Perubahan' : 'Tambah'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Konfirmasi nonaktifkan/aktifkan */}
      <ConfirmDialog
        open={!!confirmRow}
        onClose={() => setConfirmRow(null)}
        title={confirmRow?.isActive ? 'Nonaktifkan data master?' : 'Aktifkan kembali data master?'}
        message={
          confirmRow?.isActive
            ? `Data "${confirmRow.code ?? confirmRow.key ?? confirmRow.docType ?? confirmRow.name}" tidak akan muncul lagi di form publik dan tidak bisa dipilih. Data tenant yang sudah memakai kode ini TIDAK diubah. Tindakan ini tercatat di audit log.`
            : `Data "${confirmRow?.code ?? confirmRow?.key ?? confirmRow?.docType ?? confirmRow?.name}" akan aktif kembali dan muncul di form publik.`
        }
        confirmLabel={confirmRow?.isActive ? 'Nonaktifkan' : 'Aktifkan'}
        onConfirm={() => confirmRow && toggleActive(confirmRow)}
      />
    </div>
  );
}
