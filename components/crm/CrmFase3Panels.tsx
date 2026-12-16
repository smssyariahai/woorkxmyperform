'use client';

// Panel CRM Fase 3 (2026-12-11): Perusahaan, Impor CSV, Gabung
// Duplikat, Field Custom — modal dari halaman CRM. Semua izin
// ditegakkan server (CRM_VIEW/EDIT, SETTINGS_MANAGE untuk definisi
// field); error server ditampilkan jujur sebagai toast/teks.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Pencil, Trash2, Plus } from 'lucide-react';

export interface CompanyItem {
  id: string;
  name: string;
  industry: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  customerCount?: number;
}

export interface CustomFieldDefItem {
  id: string;
  key: string;
  label: string;
  type: string;
  options: string[] | null;
  required: boolean;
  isActive: boolean;
  sortOrder: number;
}

async function api(path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(path, init);
  const j = await r.json().catch(() => null);
  if (!j?.success) throw new Error(j?.message || 'Permintaan gagal.');
  return j.data;
}

/* ---------------- Perusahaan ---------------- */

export function CompaniesModal({
  open, onClose, onChanged,
}: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<CompanyItem[]>([]);
  const [detail, setDetail] = useState<any | null>(null);
  const [form, setForm] = useState<{ id?: string; name: string; industry: string; website: string; email: string; phone: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setItems(await api('/api/crm/companies')); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { if (open) { setDetail(null); setForm(null); load(); } }, [open, load]);

  async function save() {
    if (!form) return;
    setBusy(true);
    try {
      await api(form.id ? `/api/crm/companies/${form.id}` : '/api/crm/companies', {
        method: form.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      toast.success('Perusahaan disimpan.');
      setForm(null);
      await load();
      onChanged();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function remove(c: CompanyItem) {
    if (!confirm(`Hapus perusahaan "${c.name}"? Pelanggan terkait dilepas, tidak ikut terhapus.`)) return;
    try {
      const res = await api(`/api/crm/companies/${c.id}`, { method: 'DELETE' });
      toast.success(`Perusahaan dihapus (${res.unlinkedCustomers} pelanggan dilepas).`);
      setDetail(null);
      await load();
      onChanged();
    } catch (e: any) { toast.error(e.message); }
  }

  async function showDetail(c: CompanyItem) {
    try { setDetail(await api(`/api/crm/companies/${c.id}`)); } catch (e: any) { toast.error(e.message); }
  }

  return (
    <Modal open={open} onClose={onClose} title="Perusahaan" wide>
      <div className="space-y-4">
        <div className="flex justify-end">
          <Button onClick={() => setForm({ name: '', industry: '', website: '', email: '', phone: '' })}>
            <Plus className="h-4 w-4" /> Tambah Perusahaan
          </Button>
        </div>
        {form && (
          <div className="rounded-xl border border-line p-4 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Nama perusahaan">
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="PT Contoh Sejahtera" />
              </Field>
              <Field label="Industri" optional>
                <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
              </Field>
              <Field label="Website" optional>
                <Input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
              </Field>
              <Field label="Email" optional>
                <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Telepon" optional>
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>Batal</button>
              <Button onClick={save} loading={busy}>Simpan</Button>
            </div>
          </div>
        )}
        {items.length === 0 ? (
          <p className="text-sm text-muted">Belum ada perusahaan.</p>
        ) : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th className="w-11 !px-3 !text-center !normal-case">No</th><th>Nama</th><th>Pelanggan</th><th className="!text-right">Aksi</th></tr></thead>
              <tbody>
                {items.map((c, i) => (
                  <tr key={c.id}>
                    <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                    <td data-label="Nama">
                      <button type="button" className="font-semibold text-ink hover:text-brand hover:underline" onClick={() => showDetail(c)}>
                        {c.name}
                      </button>
                      {c.industry && <span className="block text-[12px] text-muted">{c.industry}</span>}
                    </td>
                    <td data-label="Pelanggan" className="text-[13px] text-muted">{c.customerCount ?? 0}</td>
                    <td data-label="Aksi">
                      <div className="flex justify-end">
                        <ActionMenu items={[
                          { label: 'Lihat detail', icon: Pencil, onClick: () => showDetail(c) },
                          { label: 'Ubah', icon: Pencil, onClick: () => setForm({ id: c.id, name: c.name, industry: c.industry ?? '', website: c.website ?? '', email: c.email ?? '', phone: c.phone ?? '' }) },
                          { divider: true },
                          { label: 'Hapus', icon: Trash2, danger: true, onClick: () => remove(c) },
                        ]} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {detail && (
          <div className="rounded-xl border border-line p-4 space-y-2">
            <p className="font-semibold text-ink">{detail.name}</p>
            <p className="text-[13px] text-muted">
              {detail.customerCount} pelanggan terkait
              {detail.stageCounts?.length
                ? ` — ${detail.stageCounts.map((s: any) => `${s.stage}: ${s.total}`).join(', ')}`
                : ''}
            </p>
            <ul className="text-[13px] text-muted space-y-1">
              {(detail.customers ?? []).map((c: any) => (
                <li key={c.id}>{c.name} · {c.stage}{c.phone ? ` · ${c.phone}` : ''}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- Impor CSV ---------------- */

export function ImportModal({
  open, onClose, onDone,
}: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<any | null>(null);
  const [mode, setMode] = useState<'skip' | 'update' | 'create'>('skip');
  const [result, setResult] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCsv(''); setFileName(''); setPreview(null); setResult(null);
      setIdemKey(`impor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    }
  }, [open ]);

  async function onFile(file: File) {
    if (file.size > 1024 * 1024) { toast.error('File CSV maksimal 1 MB.'); return; }
    setFileName(file.name);
    setCsv(await file.text());
    setPreview(null); setResult(null);
  }

  async function doPreview() {
    setBusy(true);
    try {
      setPreview(await api('/api/customers/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, commit: false }),
      }));
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function doCommit() {
    setBusy(true);
    try {
      const res = await api('/api/customers/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, commit: true, mode, idempotencyKey: idemKey }),
      });
      setResult(res);
      toast.success(`Impor selesai: ${res.created} dibuat, ${res.updated} diperbarui, ${res.skipped} dilewati, ${res.errors} error.`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  const statusLabel: Record<string, string> = {
    valid: 'Valid', duplicate_file: 'Duplikat dalam file',
    duplicate_existing: 'Sudah ada', error: 'Error',
  };

  return (
    <Modal open={open} onClose={onClose} title="Impor Pelanggan CSV" wide>
      <div className="space-y-4">
        <p className="text-[13px] text-muted">
          Header wajib memuat kolom Nama. Kolom dikenali: Telepon, Email, Perusahaan,
          Label (pisah |), Pemilik (nama/email anggota), Tahap, Sumber, Skor, dan
          field custom. Maksimal 1 MB / 1000 baris.
        </p>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }}
          />
          <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}>
            Pilih File CSV
          </button>
          <span className="text-[13px] text-muted">{fileName || 'Belum ada file'}</span>
        </div>
        <Field label="Perilaku bila duplikat (telepon/email sama)">
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as any)}>
            <option value="skip">Lewati baris duplikat</option>
            <option value="update">Perbarui pelanggan yang sudah ada</option>
            <option value="create">Tetap buat baru (gagal bila indeks unik aktif)</option>
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={!csv || busy} onClick={doPreview}>
            Pratinjau
          </button>
          <Button disabled={!preview || busy} loading={busy} onClick={doCommit}>
            Impor Sekarang
          </Button>
        </div>
        {preview && (
          <div className="space-y-2">
            <p className="text-[13px] text-muted">
              {preview.total} baris — valid {preview.summary.valid}, duplikat dalam file{' '}
              {preview.summary.duplicateFile}, sudah ada {preview.summary.duplicateExisting},
              error {preview.summary.error}. Pemetaan: {Object.entries(preview.mapping)
                .map(([f, i]: any) => `${f} → "${preview.headers[i]}"`).join(', ')}
            </p>
            <div className="table-wrap max-h-72 overflow-auto">
              <table className="table table-cards">
                <thead><tr><th className="w-11 !px-3 !text-center !normal-case">No</th><th>Nama</th><th>Kontak</th><th>Status</th></tr></thead>
                <tbody>
                  {preview.rows.map((r: any) => (
                    <tr key={r.rowNumber}>
                      <td data-label="No" className="!px-3 text-center text-muted">{r.rowNumber}</td>
                      <td data-label="Nama">{r.name}{r.company ? <span className="block text-[12px] text-muted">{r.company}</span> : null}</td>
                      <td data-label="Kontak" className="text-[13px] text-muted">{[r.phone, r.email].filter(Boolean).join(' · ') || '-'}</td>
                      <td data-label="Status" className="text-[13px]">
                        {statusLabel[r.status] ?? r.status}
                        {r.errors?.length ? <span className="block text-[12px] text-red-600">{r.errors.join(' ')}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {result && (
          <p className="text-[13px] text-ink">
            Hasil: {result.created} dibuat, {result.updated} diperbarui, {result.skipped} dilewati,{' '}
            {result.errors} error{result.idempotentReplay ? ' (hasil tersimpan — tidak digandakan)' : ''}.
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- Gabung Duplikat ---------------- */

export function MergeModal({
  open, onClose, onDone,
}: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [pairs, setPairs] = useState<any[]>([]);
  const [selected, setSelected] = useState<{ pair: any; survivorId: string; duplicateId: string } | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setPairs(await api('/api/customers/duplicates')); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { if (open) { setSelected(null); load(); } }, [open, load]);

  const reasonLabel: Record<string, string> = {
    phone: 'Telepon sama', email: 'Email sama', name_company: 'Nama + perusahaan sama',
  };
  const fields = ['name', 'phone', 'email', 'stage'] as const;
  const fieldLabel: Record<string, string> = { name: 'Nama', phone: 'Telepon', email: 'Email', stage: 'Tahap' };

  async function doMerge() {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api('/api/customers/merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ survivorId: selected.survivorId, duplicateId: selected.duplicateId, choices }),
      });
      toast.success(`Digabungkan ke ${res.survivor.name}. Relasi dipindahkan: ${Object.entries(res.moved).map(([k, v]: any) => `${k} ${v}`).join(', ')}.`);
      setSelected(null);
      await load();
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  const survivor = selected?.pair.customers.find((c: any) => c.id === selected.survivorId);
  const duplicate = selected?.pair.customers.find((c: any) => c.id === selected.duplicateId);

  return (
    <Modal open={open} onClose={onClose} title="Gabung Pelanggan Duplikat" wide>
      <div className="space-y-4">
        {pairs.length === 0 ? (
          <p className="text-sm text-muted">Tidak ada kandidat duplikat (telepon/email ternormalisasi atau nama+perusahaan sama).</p>
        ) : (
          <div className="space-y-3">
            {pairs.map((pair, pi) => (
              <div key={pi} className="rounded-xl border border-line p-3 space-y-2">
                <p className="text-[12.5px] font-semibold text-ink">{reasonLabel[pair.reason] ?? pair.reason}</p>
                {pair.customers.map((c: any) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] text-ink">
                      {c.name}
                      <span className="block text-[12px] text-muted">
                        {[c.company, c.phone, c.email, c.stage].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <button
                      type="button" className="btn-secondary !py-1 !text-[12.5px]"
                      onClick={() => {
                        const other = pair.customers.find((x: any) => x.id !== c.id);
                        setChoices({});
                        setSelected({ pair, survivorId: c.id, duplicateId: other.id });
                      }}
                    >
                      Pertahankan yang ini
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        {selected && survivor && duplicate && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
            <p className="text-[13px] text-ink">
              <strong>{duplicate.name}</strong> akan digabungkan ke <strong>{survivor.name}</strong>.
              Semua percakapan, catatan, label, lead, deal, follow-up, lampiran, favorit,
              dan nilai field custom dipindahkan. Baris duplikat dihapus dan tercatat di audit.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              {fields.map((f) => (
                <Field key={f} label={`${fieldLabel[f]} yang dipertahankan`}>
                  <select
                    className="input"
                    value={choices[f] ?? 'survivor'}
                    onChange={(e) => setChoices({ ...choices, [f]: e.target.value })}
                  >
                    <option value="survivor">{survivor[f] ?? '-'} (dipertahankan)</option>
                    <option value="duplicate">{duplicate[f] ?? '-'} (duplikat)</option>
                  </select>
                </Field>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setSelected(null)}>Batal</button>
              <Button loading={busy} onClick={doMerge}>Gabungkan</Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- Field Custom ---------------- */

export function CustomFieldsModal({
  open, onClose, onChanged,
}: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [defs, setDefs] = useState<CustomFieldDefItem[]>([]);
  const [form, setForm] = useState<{ label: string; type: string; options: string; required: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setDefs(await api('/api/crm/custom-fields?includeInactive=1')); } catch (e: any) { toast.error(e.message); }
  }, []);
  useEffect(() => { if (open) { setForm(null); load(); } }, [open, load]);

  async function save() {
    if (!form) return;
    setBusy(true);
    try {
      await api('/api/crm/custom-fields', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: form.label, type: form.type, required: form.required,
          options: form.type === 'SELECT' ? form.options.split(',').map((o) => o.trim()).filter(Boolean) : undefined,
        }),
      });
      toast.success('Field custom dibuat.');
      setForm(null);
      await load();
      onChanged();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function toggle(def: CustomFieldDefItem) {
    try {
      if (def.isActive) {
        if (!confirm(`Nonaktifkan field "${def.label}"? Nilai lama pelanggan tetap tersimpan.`)) return;
        await api(`/api/crm/custom-fields/${def.id}`, { method: 'DELETE' });
      } else {
        await api(`/api/crm/custom-fields/${def.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: true }),
        });
      }
      await load();
      onChanged();
    } catch (e: any) { toast.error(e.message); }
  }

  const typeLabel: Record<string, string> = {
    TEXT: 'Teks', NUMBER: 'Angka', DATE: 'Tanggal', SELECT: 'Pilihan', BOOLEAN: 'Ya/Tidak',
  };

  return (
    <Modal open={open} onClose={onClose} title="Field Custom Pelanggan" wide>
      <div className="space-y-4">
        <div className="flex justify-end">
          <Button onClick={() => setForm({ label: '', type: 'TEXT', options: '', required: false })}>
            <Plus className="h-4 w-4" /> Tambah Field
          </Button>
        </div>
        {form && (
          <div className="rounded-xl border border-line p-4 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Nama field">
                <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Contoh: Segmen Pasar" />
              </Field>
              <Field label="Jenis">
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {Object.entries(typeLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              {form.type === 'SELECT' && (
                <Field label="Pilihan (pisah koma)">
                  <Input value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} placeholder="Retail, Grosir, Korporat" />
                </Field>
              )}
              <label className="flex items-center gap-2 text-[13px] text-ink">
                <input type="checkbox" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} />
                Wajib diisi
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>Batal</button>
              <Button onClick={save} loading={busy}>Simpan</Button>
            </div>
          </div>
        )}
        {defs.length === 0 ? (
          <p className="text-sm text-muted">Belum ada field custom. Definisi hanya bisa dibuat admin (izin Pengaturan).</p>
        ) : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th className="w-11 !px-3 !text-center !normal-case">No</th><th>Field</th><th>Jenis</th><th>Status</th><th className="!text-right">Aksi</th></tr></thead>
              <tbody>
                {defs.map((d, i) => (
                  <tr key={d.id}>
                    <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                    <td data-label="Field">{d.label}{d.required ? ' *' : ''}<span className="block text-[12px] text-muted">{d.key}</span></td>
                    <td data-label="Jenis" className="text-[13px] text-muted">{typeLabel[d.type] ?? d.type}</td>
                    <td data-label="Status" className="text-[13px] text-muted">{d.isActive ? 'Aktif' : 'Nonaktif'}</td>
                    <td data-label="Aksi">
                      <div className="flex justify-end">
                        <ActionMenu items={[
                          { label: d.isActive ? 'Nonaktifkan' : 'Aktifkan kembali', icon: Pencil, onClick: () => toggle(d) },
                        ]} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
