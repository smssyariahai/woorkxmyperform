'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/useConfirm';
import { Field, Input } from '@/components/ui/input';
import { SmartAutocomplete, CUSTOM_OPTION_VALUE } from '@/components/ui/SmartAutocomplete';
import { Activity, ArrowLeft, Database, Download, Pause, Play, RotateCcw, Package, CalendarPlus, Ban, Trash2, History, Building2, UserRound, Users, FileText, ScrollText, Pencil } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { cn } from '@/lib/utils';
import { formatIDR } from '@/lib/modular';
import { apiJson } from '@/lib/calendar/client';
import {
  BUSINESS_TYPE_LABEL,
  BUSINESS_TYPES,
  ENTITY_FORMS,
  INDUSTRY_KEYS,
  entityFormLabelFor,
  industryLabelFor,
} from '@/lib/perusahaan/constants';
import { useMasterData } from '@/lib/perusahaan/master-data';

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function tenantStatusBadge(status: string): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'ACTIVE':
      return { tone: 'green', label: 'Aktif' };
    case 'PENDING_PROVISIONING':
      return { tone: 'amber', label: 'Menunggu Provisioning' };
    case 'SUSPENDED':
      return { tone: 'red', label: 'Suspended' };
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

function jobBadge(status: string): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  switch (status) {
    case 'SUCCEEDED':
      return { tone: 'green', label: 'Berhasil' };
    case 'FAILED':
      return { tone: 'red', label: 'Gagal' };
    case 'RUNNING':
      return { tone: 'amber', label: 'Berjalan' };
    case 'PENDING':
      return { tone: 'gray', label: 'Menunggu' };
    default:
      return { tone: 'gray', label: status };
  }
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[12px] text-muted">{label}</p>
      <p className="text-[13.5px] font-medium text-ink mt-0.5 break-words">{value}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Phase 2 (Master Admin / Tenant / Sidebar) — Detail tenant 7 tab.    */
/* Pemetaan section lama: Database (+ Provisioning + Backup) -> tab    */
/* Database; Langganan (SubscriptionSection) -> tab Paket & Langganan. */
/* Zona Bahaya TETAP DI BAWAH tab (selalu terlihat) karena suspend      */
/* menyangkut seluruh tenant, bukan hanya database. Tab baru           */
/* (Informasi Perusahaan, Akun Master, Dokumen) membaca TenantRegis-   */
/* tration — TIDAK ADA endpoint by-tenant, jadi dicari lewat           */
/* GET /api/super/registrations?q=<nama perusahaan> lalu dicocokkan    */
/* tenantId lewat detail tiap kandidat (lihat loadRegistration). Bila  */
/* tidak ketemu / tanpa izin, tampil "data belum tersedia" — JANGAN    */
/* dummy. Tab Pengguna hanya menampilkan hitungan dari API detail      */
/* (belum ada endpoint daftar pengguna per-tenant). Tab Audit Log      */
/* menampilkan jobs[] dari API detail; PlatformAuditLog belum punya    */
/* endpoint per-tenant (GET /api/super/audit masih legacy).            */
/* ------------------------------------------------------------------ */

type TabId = 'info' | 'master' | 'paket' | 'database' | 'pengguna' | 'dokumen' | 'audit';

const TABS: { id: TabId; label: string }[] = [
  { id: 'info', label: 'Informasi Perusahaan' },
  { id: 'master', label: 'Akun Master' },
  { id: 'paket', label: 'Paket & Langganan' },
  { id: 'database', label: 'Database' },
  { id: 'pengguna', label: 'Pengguna' },
  { id: 'dokumen', label: 'Dokumen Perusahaan' },
  { id: 'audit', label: 'Activity & Audit Log' },
];

type RegState = 'idle' | 'loading' | 'found' | 'missing' | 'forbidden';

function RegEmptyState({ regState }: { regState: RegState }) {
  if (regState === 'loading') {
    return <p className="mt-3 text-sm text-muted">Memuat data pendaftaran…</p>;
  }
  if (regState === 'forbidden') {
    return (
      <p className="mt-3 text-sm text-muted">
        Data pendaftaran tidak bisa dimuat — akun ini tidak punya izin melihat pendaftaran
        (PLATFORM_REGISTRATIONS_VIEW) atau endpoint mengembalikan galat. Data perusahaan
        dan PIC tidak ditampilkan, bukan karena tidak ada.
      </p>
    );
  }
  return (
    <p className="mt-3 text-sm text-muted">
      Data pendaftaran belum tersedia untuk tenant ini — tenant Jalur A / legacy tidak punya
      baris TenantRegistration. Data pendaftaran Jalur B bisa dilihat di{' '}
      <Link href="/admin/verifikasi-pendaftaran" className="font-medium text-brand hover:underline">Verifikasi Pendaftaran</Link>.
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Edit profil perusahaan oleh Master (Jenis Usaha + Bentuk Badan Usaha */
/* + Industri) — dicerminkan dari form tenant /perusahaan            */
/* (CompanyInfoTab) + validasi PUT profil tenant. Ditulis ke          */
/* Organization di DB tenant via PUT /api/super/tenants/[id]/profile; */
/* verificationStatus TIDAK disentuh.                                */
/* ------------------------------------------------------------------ */

type OrgProfileForm = {
  businessType: string;
  entityForm: string;
  industry: string;
  customIndustryName: string;
};

/** Validasi client-side — sama dengan server (PUT profil tenant). */
function validateOrgProfile(v: OrgProfileForm): string | null {
  if (!(BUSINESS_TYPES as readonly string[]).includes(v.businessType)) return 'Jenis usaha wajib dipilih.';
  if (v.businessType === 'BADAN_USAHA' && !(ENTITY_FORMS as readonly string[]).includes(v.entityForm)) {
    return 'Bentuk badan usaha wajib dipilih untuk jenis usaha Badan Usaha.';
  }
  if (!v.industry || !(INDUSTRY_KEYS.includes(v.industry) || v.industry === 'LAINNYA')) {
    return 'Industri wajib dipilih.';
  }
  if (v.industry === 'LAINNYA' && v.customIndustryName.trim().length < 2) {
    return 'Nama industri wajib diisi bila memilih Lainnya.';
  }
  return null;
}

function OrgProfileEditor({
  tenantId,
  organization,
  onSaved,
  onCancel,
}: {
  tenantId: string;
  organization: any;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [businessType, setBusinessType] = useState(organization?.businessType ?? '');
  const [entityForm, setEntityForm] = useState(organization?.entityForm ?? '');
  const [industry, setIndustry] = useState(organization?.industry ?? '');
  const [customIndustryName, setCustomIndustryName] = useState(organization?.customIndustryName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const industryData = useMasterData('industries');
  const entityData = useMasterData('entity-types');

  const form: OrgProfileForm = { businessType, entityForm, industry, customIndustryName };
  const validationError = validateOrgProfile(form);

  async function save() {
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const r = await fetch(`/api/super/tenants/${tenantId}/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessType,
          entityForm: businessType === 'BADAN_USAHA' ? entityForm : null,
          industry,
          customIndustryName: industry === 'LAINNYA' ? customIndustryName.trim() : null,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal menyimpan profil perusahaan.');
      toast.success('Profil perusahaan diperbarui.');
      onSaved();
    } catch (e: any) {
      setError(e.message || 'Gagal menyimpan profil perusahaan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 space-y-5">
      <Field label="Jenis Usaha *">
        <div className="grid gap-3 sm:grid-cols-2">
          {(['UMKM', 'BADAN_USAHA'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setBusinessType(t)}
              disabled={saving}
              aria-pressed={businessType === t}
              className={`rounded-card border p-4 text-left transition-colors ${
                businessType === t
                  ? 'border-brand bg-brand-50 dark:bg-brand-900/20'
                  : 'border-line bg-white dark:bg-slate-900 hover:border-brand/50'
              }`}
            >
              <span className="block text-sm font-semibold text-ink">
                {BUSINESS_TYPE_LABEL[t]}
              </span>
              <span className="mt-0.5 block text-[12px] text-muted">
                {t === 'UMKM'
                  ? 'Usaha perorangan, UMKM, dan usaha kecil.'
                  : 'PT, PT Perorangan, CV, Yayasan, Koperasi, dan sejenisnya.'}
              </span>
            </button>
          ))}
        </div>
        {organization?.businessType && businessType !== organization.businessType && (
          <p className="mt-1 text-[12px] text-amber-700 dark:text-amber-300">
            Jenis usaha berubah — dokumen yang sudah diunggah tidak dihapus, hanya disesuaikan
            daftar wajibnya.
          </p>
        )}
      </Field>

      {businessType === 'BADAN_USAHA' && (
        <Field label="Bentuk Badan Usaha *">
          <SmartAutocomplete
            options={entityData.options}
            value={entityForm}
            onChange={(v) => setEntityForm(v)}
            placeholder="— Pilih bentuk badan usaha —"
            searchPlaceholder="Ketik untuk mencari bentuk badan usaha…"
            loading={entityData.loading}
            error={entityData.error}
            onRetry={entityData.retry}
            disabled={saving}
            aria-label="Bentuk badan usaha"
          />
        </Field>
      )}

      <Field label="Industri *">
        <SmartAutocomplete
          options={industryData.options}
          value={industry === 'LAINNYA' ? CUSTOM_OPTION_VALUE : industry}
          customValue={customIndustryName}
          onChange={(v, prefill) => {
            if (v === CUSTOM_OPTION_VALUE) {
              setIndustry('LAINNYA');
              setCustomIndustryName(prefill ?? '');
            } else {
              setIndustry(v);
              setCustomIndustryName('');
            }
          }}
          placeholder="Ketik untuk mencari industri…"
          searchPlaceholder="Ketik untuk mencari industri…"
          allowCustom
          loading={industryData.loading}
          error={industryData.error}
          onRetry={industryData.retry}
          disabled={saving}
          aria-label="Industri"
        />
        <p className="mt-1 text-[12px] text-muted">
          Coba ketik alias, mis. “KSPPS” untuk Koperasi Simpan Pinjam Syariah.
        </p>
      </Field>

      {industry === 'LAINNYA' && (
        <Field label="Nama Industri (Lainnya) *">
          <Input
            value={customIndustryName}
            onChange={(e) => setCustomIndustryName(e.target.value)}
            placeholder="Tulis nama industri"
            disabled={saving}
            maxLength={200}
          />
        </Field>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || validationError !== null}
          className="btn-primary !py-2 text-[13px] disabled:opacity-50"
        >
          {saving ? 'Menyimpan…' : 'Simpan Perubahan'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost !py-2 text-[13px]">
          Batal
        </button>
      </div>
    </div>
  );
}

function InfoTab({ data, reg, regState, organization, canManage, onSaved }: { data: any; reg: any; regState: RegState; organization: any; canManage: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const canEdit = canManage && organization != null && !editing;
  // Nilai ASLI dari Organization (DB tenant). Bila DB tenant tidak
  // terjangkau (organization null), jatuh kembali ke turunan registrasi
  // (Perseorangan -> UMKM, lainnya -> Badan Usaha).
  const derivedBusinessType = !reg ? '—' : reg.legalEntityType === 'Perseorangan' ? 'UMKM' : 'Badan Usaha';
  const businessTypeLabel = organization?.businessType
    ? (BUSINESS_TYPE_LABEL[organization.businessType as keyof typeof BUSINESS_TYPE_LABEL] ?? organization.businessType)
    : derivedBusinessType;
  const entityFormLabel = organization?.entityForm
    ? (entityFormLabelFor(organization.entityForm) ?? organization.entityForm)
    : (reg?.legalEntityType ?? '—');
  const industryLabel = organization?.industry
    ? (industryLabelFor(organization.industry, organization.customIndustryName) ?? organization.industry)
    : 'data belum tersedia';
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><Building2 className="h-4 w-4 text-muted" /> Informasi Perusahaan</h2>
      {canEdit && (
        <button type="button" onClick={() => setEditing(true)} className="btn-ghost !py-1.5 !px-3 text-[12px]">
          <Pencil className="h-3.5 w-3.5" /> Ubah
        </button>
      )}
    </div>
  );
  const editor = editing ? (
    <OrgProfileEditor
      tenantId={data.id}
      organization={organization}
      onSaved={() => { setEditing(false); onSaved(); }}
      onCancel={() => setEditing(false)}
    />
  ) : null;
  if (regState !== 'found' || !reg) {
    return (
      <Card className="!p-5">
        {header}
        <RegEmptyState regState={regState} />
        {editor ?? (
          <div className="mt-4 grid sm:grid-cols-2 gap-4">
            <Fact label="Nama Perusahaan" value={data.companyName} />
            <Fact label="Jenis Usaha" value={businessTypeLabel} />
            <Fact label="Bentuk Badan Usaha" value={entityFormLabel} />
            <Fact label="Industri" value={industryLabel} />
            <Fact label="Slug" value={data.companySlug} />
            <Fact label="Kode Tenant" value={<code className="text-[12.5px]">{data.tenantCode}</code>} />
            <Fact label="Tanggal Daftar" value={fmtDateTime(data.createdAt)} />
          </div>
        )}
        {!organization && (
          <p className="mt-3 text-[12px] text-muted">
            Data profil dari database tenant tidak tersedia — Jenis Usaha di atas diturunkan dari pendaftaran.
          </p>
        )}
      </Card>
    );
  }
  return (
    <Card className="!p-5">
      {header}
      {editor ?? (
        <>
          <div className="mt-4 grid sm:grid-cols-2 gap-4">
            <Fact label="Nama Perusahaan" value={reg.companyName} />
            <Fact label="Bentuk Badan Usaha" value={entityFormLabel} />
            <Fact label="Jenis Usaha" value={businessTypeLabel} />
            <Fact label="Industri" value={industryLabel} />
            <Fact label="Bidang Usaha" value={reg.businessField} />
            <Fact label="Telepon Perusahaan" value={reg.companyPhone} />
            <Fact label="Kota" value={reg.city} />
            <Fact label="Alamat Perusahaan" value={reg.companyAddress} />
            <Fact label="NIB" value={reg.nib || '—'} />
            <Fact label="Kode Tenant" value={<code className="text-[12.5px]">{data.tenantCode}</code>} />
            <Fact label="Slug" value={data.companySlug} />
            <Fact label="Tanggal Daftar" value={fmtDateTime(data.createdAt)} />
            <Fact label="Status Pendaftaran" value={`${reg.status}${reg.decidedAt ? ` · diputuskan ${fmtDateTime(reg.decidedAt)}` : ''}`} />
          </div>
          {reg.decisionReason && (
            <p className="mt-3 text-[13px] text-muted">Alasan keputusan: <span className="text-ink">{reg.decisionReason}</span></p>
          )}
          <p className="mt-3 text-[12px] text-muted">
            {organization
              ? 'Jenis Usaha, Bentuk Badan Usaha, dan Industri dibaca dari profil perusahaan di database tenant — Master dapat mengubahnya lewat tombol Ubah. Data lain bersumber dari TenantRegistration (pendaftaran Jalur B).'
              : '* Jenis usaha diturunkan dari bentuk badan usaha (Perseorangan → UMKM, lainnya → Badan Usaha). Data profil dari database tenant tidak tersedia.'}
          </p>
        </>
      )}
    </Card>
  );
}

function MasterTab({ reg, regState }: { reg: any; regState: RegState }) {
  return (
    <Card className="!p-5">
      <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><UserRound className="h-4 w-4 text-muted" /> Akun Master</h2>
      {regState !== 'found' || !reg ? (
        <RegEmptyState regState={regState} />
      ) : (
        <>
          <div className="mt-4 grid sm:grid-cols-2 gap-4">
            <Fact label="Nama PIC / Akun Master" value={reg.picName} />
            <Fact label="Jabatan" value={reg.picPosition} />
            <Fact label="Email PIC" value={reg.picEmail} />
            <Fact label="Nomor HP PIC" value={reg.picPhone} />
          </div>
          <p className="mt-3 text-[12.5px] text-muted">
            PIC di atas adalah penanggung jawab pendaftaran. Akun OWNER tenant dikelola lewat halaman{' '}
            <Link href="/admin/pengguna" className="font-medium text-brand hover:underline">Pengguna</Link>.
          </p>
        </>
      )}
    </Card>
  );
}

function UsersTab({ data }: { data: any }) {
  return (
    <Card className="!p-5">
      <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><Users className="h-4 w-4 text-muted" /> Pengguna</h2>
      <div className="mt-4 grid sm:grid-cols-2 gap-4">
        <Fact label="Jumlah Membership (Master)" value={`${data.membershipCount ?? 0} membership`} />
        <Fact label="Jumlah User (Mirror di DB Tenant)" value={data.userMirrorCount != null ? `${data.userMirrorCount} user` : '— (database tidak terjangkau)'} />
      </div>
      <p className="mt-3 text-[13px] text-muted">
        Daftar pengguna per-tenant belum bisa ditampilkan di sini — belum ada endpoint daftar
        pengguna per-tenant (GET /api/super/users berbasis legacy, bukan master Tenant).
        Kelola pengguna semua kantor di halaman{' '}
        <Link href="/admin/pengguna" className="font-medium text-brand hover:underline">Pengguna</Link>.
      </p>
      <div className="mt-4">
        <Link href="/admin/pengguna" className="btn-secondary !py-2 text-[13px]">Buka Halaman Pengguna</Link>
      </div>
    </Card>
  );
}

function DocumentsTab({ reg, regState }: { reg: any; regState: RegState }) {
  const docs: any[] = reg?.documents ?? [];
  return (
    <Card className="!p-5">
      <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><FileText className="h-4 w-4 text-muted" /> Dokumen Perusahaan</h2>
      {regState !== 'found' || !reg ? (
        <RegEmptyState regState={regState} />
      ) : docs.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Tidak ada dokumen pada pendaftaran ini.</p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px] table-cards">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Jenis Dokumen</th>
                  <th className="py-2 pr-3 font-semibold">File</th>
                  <th className="py-2 pr-3 font-semibold">Ukuran</th>
                  <th className="py-2 pr-3 font-semibold">Diunggah</th>
                  <th className="py-2 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d: any, idx: number) => (
                  <tr key={d.id} className="border-b border-line last:border-0">
                    <td data-label="No" className="py-2.5 pr-3 text-center text-muted">{idx + 1}</td>
                    <td data-label="Jenis Dokumen" className="py-2.5 pr-3 font-medium text-ink">{d.docType}{d.docSubtype ? ` (${d.docSubtype})` : ''}</td>
                    <td data-label="File" className="py-2.5 pr-3 break-all">{d.fileName}</td>
                    <td data-label="Ukuran" className="py-2.5 pr-3 text-muted whitespace-nowrap">{formatBytes(d.fileSize)}</td>
                    <td data-label="Diunggah" className="py-2.5 pr-3 text-muted whitespace-nowrap">{fmtDateTime(d.createdAt)}</td>
                    <td data-label="Aksi" className="py-2.5 text-right whitespace-nowrap">
                      <a
                        href={`/api/super/registrations/${encodeURIComponent(reg.id)}/documents/${encodeURIComponent(d.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-brand hover:underline"
                      >
                        Unduh
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[12px] text-muted">
            Unduhan butuh izin PLATFORM_REGISTRATIONS_MANAGE; dokumen KTP (PIC_KTP) hanya boleh
            dibuka oleh Master Administrator dan setiap aksesnya dicatat di audit log.
          </p>
        </>
      )}
    </Card>
  );
}

function AuditTab({ jobs }: { jobs: any[] }) {
  return (
    <Card className="!p-5">
      <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><ScrollText className="h-4 w-4 text-muted" /> Activity &amp; Audit Log</h2>
      <p className="mt-2 text-[13px] text-muted">
        Riwayat job provisioning tenant ini (dari API detail). PlatformAuditLog belum punya
        endpoint per-tenant, jadi aktivitas admin atas tenant ini belum bisa ditampilkan
        terpisah — audit global (legacy) ada di{' '}
        <Link href="/admin/audit" className="font-medium text-brand hover:underline">Audit Global</Link>.
        Riwayat perubahan status langganan ada di tab Paket &amp; Langganan.
      </p>
      {jobs.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Belum ada aktivitas provisioning untuk tenant ini.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {jobs.map((j: any) => {
            const jb = jobBadge(j.status);
            return (
              <div key={j.id} className="border border-line rounded-btn p-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone={jb.tone}>{jb.label}</Badge>
                  <span className="text-[12px] text-muted">{fmtDateTime(j.createdAt)}</span>
                </div>
                <p className="mt-2 text-[13px] text-ink">
                  Langkah: <b>{j.step || '—'}</b>{' · '}percobaan: {j.attempts}
                  {j.finishedAt ? ` · selesai ${fmtDateTime(j.finishedAt)}` : ''}
                </p>
                {j.errorMessage && (
                  <p className="mt-1 text-[12.5px] text-danger break-words whitespace-pre-wrap">{j.errorMessage}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Siklus hidup langganan (Fase 4 §5.5 + 7.4)                         */
/* ------------------------------------------------------------------ */

const LIFECYCLE_LABELS: Record<string, string> = {
  TRIAL: 'Trial',
  AKTIF: 'Aktif',
  MENUNGGAK: 'Menunggak',
  DITANGGUHKAN: 'Ditangguhkan',
  NONAKTIF: 'Nonaktif',
  DIHAPUS: 'Dihapus',
};

type BadgeTone = 'green' | 'amber' | 'blue' | 'red' | 'gray';

function lifecycleBadge(status: string): { tone: BadgeTone; label: string } {
  // Catatan: sistem Badge hanya punya 5 tone (tanpa oranye) — DITANGGUHKAN
  // memakai merah seperti DIHAPUS; keduanya dibedakan lewat label.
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
      return { tone: 'gray', label: status };
  }
}

function parseSnapshot(raw: any): any {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

function daysLeft(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

type SubPanel = null | 'package' | 'extend' | 'suspend' | 'reactivate' | 'deactivate' | 'delete';

function SubscriptionSection({
  tenantId,
  tenantCode,
  companyName,
  onTenantChanged,
}: {
  tenantId: string;
  tenantCode: string;
  companyName: string;
  onTenantChanged: () => void;
}) {
  const [sub, setSub] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [panel, setPanel] = useState<SubPanel>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(30);
  const [catalog, setCatalog] = useState<any>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [pkgUserTier, setPkgUserTier] = useState('');
  const [pkgStorageTier, setPkgStorageTier] = useState('');
  const [pkgModules, setPkgModules] = useState<string[]>([]);
  // Fase 6 (perbaikan pasca-verifikasi): siklus penagihan di panel Ubah
  // Paket — diisi dari langganan saat ini atau dari permintaan tenant.
  const [pkgBillingCycle, setPkgBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  // Fase 6: permintaan ganti paket dari tenant (tenant hanya meminta;
  // Master menerapkan lewat panel Ubah Paket yang sudah ada).
  const [pkgRequests, setPkgRequests] = useState<any[]>([]);

  const loadPkgRequests = useCallback(async () => {
    try {
      const rows = await apiJson<any[]>(`/api/super/tenants/${tenantId}/package-change-requests`);
      setPkgRequests(rows);
    } catch {
      setPkgRequests([]);
    }
  }, [tenantId]);

  const loadSub = useCallback(async () => {
    try {
      const j = await apiJson<any>(`/api/super/tenants/${tenantId}/subscription`);
      setSub(j);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat langganan.');
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    loadSub();
    loadPkgRequests();
  }, [loadSub, loadPkgRequests]);

  /** Isi formulir Ubah Paket dari permintaan tenant (lalu Master simpan). */
  async function fillPackageFromRequest(r: any) {
    openPanel('package');
    setPkgUserTier(r.userTierId ?? '');
    setPkgStorageTier(r.storageTierId ?? '');
    setPkgModules(Array.isArray(r.moduleKeys) ? [...r.moduleKeys] : []);
    setPkgBillingCycle(r.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY');
    if (!catalog) {
      setCatalogLoading(true);
      try {
        const c = await apiJson<any>('/api/super/pricing/catalog');
        setCatalog(c);
      } catch (e: any) {
        toast.error(e.message || 'Gagal memuat katalog paket.');
      } finally {
        setCatalogLoading(false);
      }
    }
  }

  async function resolvePkgRequest(r: any, status: 'APPLIED' | 'REJECTED') {
    let reasonText = 'Diterapkan lewat Ubah Paket.';
    if (status === 'REJECTED') {
      const input = prompt('Alasan penolakan permintaan ganti paket (opsional):');
      if (input === null) return;
      reasonText = input;
    }
    setBusy(`pkgreq-${r.id}`);
    try {
      const res = await fetch(`/api/super/package-change-requests/${r.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason: reasonText }),
      });
      const j = await res.json();
      if (!j.success) throw new Error(j.message || 'Aksi gagal.');
      toast.success(status === 'APPLIED' ? 'Permintaan ditandai sudah diterapkan.' : 'Permintaan ditolak.');
      await loadPkgRequests();
    } catch (e: any) {
      toast.error(e.message || 'Aksi gagal.');
    } finally {
      setBusy('');
    }
  }

  function pkgTierName(list: any[] | undefined, id: string): string {
    return list?.find((t: any) => t.id === id)?.name ?? id;
  }

  function openPanel(p: SubPanel) {
    setPanel(p);
    setReason('');
  }

  async function postSub(path: string, body: any, okMsg: string) {
    setBusy(path);
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Aksi gagal.');
      toast.success(okMsg);
      if (j.data?.packageSyncWarning) {
        toast.error(`Peringatan sinkronisasi modul: ${j.data.packageSyncWarning}`);
      }
      setPanel(null);
      setReason('');
      await loadSub();
      onTenantChanged();
    } catch (e: any) {
      toast.error(e.message || 'Aksi gagal.');
    } finally {
      setBusy('');
    }
  }

  function requireReason(): boolean {
    if (reason.trim().length < 10) {
      toast.error('Alasan wajib diisi minimal 10 karakter.');
      return false;
    }
    return true;
  }

  async function openPackagePanel() {
    openPanel('package');
    const s = sub?.subscription;
    setPkgUserTier(s?.userTierId ?? '');
    setPkgStorageTier(s?.storageTierId ?? '');
    setPkgModules(Array.isArray(s?.moduleKeys) ? [...s.moduleKeys] : []);
    setPkgBillingCycle(s?.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY');
    if (!catalog) {
      setCatalogLoading(true);
      try {
        const c = await apiJson<any>('/api/super/pricing/catalog');
        setCatalog(c);
      } catch (e: any) {
        toast.error(e.message || 'Gagal memuat katalog paket.');
      } finally {
        setCatalogLoading(false);
      }
    }
  }

  function toggleModule(key: string) {
    setPkgModules((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  async function savePackage() {
    if (!pkgUserTier || !pkgStorageTier) {
      toast.error('Pilih tier pengguna dan tier storage.');
      return;
    }
    await postSub(
      `/api/super/tenants/${tenantId}/subscription/change-package`,
      { userTierId: pkgUserTier, storageTierId: pkgStorageTier, moduleKeys: pkgModules, billingCycle: pkgBillingCycle },
      `Paket langganan "${companyName}" diubah.`,
    );
    await loadPkgRequests();
  }

  async function saveExtend() {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 365) {
      toast.error('Jumlah hari harus 1–365.');
      return;
    }
    await postSub(
      `/api/super/tenants/${tenantId}/subscription/extend`,
      { days: n },
      `Masa aktif "${companyName}" diperpanjang ${n} hari.`,
    );
  }

  async function confirmDeletion() {
    if (!requireReason()) return;
    // Pola restore yang sudah ada di file ini: ketik kode tenant via prompt().
    const code = prompt(
      `Hapus PERMANEN tenant "${companyName}"?\n\nDatabase, role database, dan file backup tenant ini akan DIHAPUS dan tidak bisa dipulihkan. Ketik persis kode tenant "${tenantCode}" untuk mengonfirmasi:`,
    );
    if (code === null) return;
    if (code !== tenantCode) {
      toast.info('Penghapusan dibatalkan — kode konfirmasi tidak cocok.');
      return;
    }
    await postSub(
      `/api/super/tenants/${tenantId}/subscription/confirm-deletion`,
      { reason: reason.trim(), confirmCode: code },
      `Tenant "${companyName}" dihapus permanen.`,
    );
  }

  const s = sub?.subscription;
  const snap = parseSnapshot(s?.packageSnapshot);
  const lb = lifecycleBadge(s?.lifecycleStatus ?? '');
  const history: any[] = sub?.history || [];
  const retentionLeft = daysLeft(s?.retentionEndsAt);
  const status = s?.lifecycleStatus as string | undefined;

  return (
    <Card className="!p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold text-ink">Langganan</h2>
        {s && <Badge tone={lb.tone}>{lb.label}</Badge>}
      </div>

      {loading ? (
        <TableSkeleton label="Memuat langganan…" />
      ) : error || !s ? (
        <div className="mt-3">
          <p className="text-sm text-danger">{error || 'Data langganan tidak ditemukan.'}</p>
          <button
            onClick={() => {
              setLoading(true);
              loadSub();
            }}
            className="btn-secondary !py-2 text-[13px] mt-3"
          >
            Coba Lagi
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 grid sm:grid-cols-2 gap-4">
            <Fact
              label="Paket"
              value={
                snap ? (
                  <span>
                    {snap.userTier?.name ?? '—'}
                    {' · '}
                    {snap.storageTier?.name ?? '—'}
                    {snap.modules?.length ? ` · ${(snap.modules as any[]).map((m: any) => m.name).join(', ')}` : ''}
                  </span>
                ) : (
                  '—'
                )
              }
            />
            <Fact
              label="Harga"
              value={
                snap && snap.basePrice != null
                  ? `${formatIDR(snap.basePrice)} / ${s?.billingCycle === 'YEARLY' ? 'tahun' : 'bulan'}${snap.hasCustomPrice ? ' (ada harga khusus)' : ''}`
                  : '—'
              }
            />
            <Fact label="Siklus Penagihan" value={s.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'} />
            <Fact label="Kuota Pengguna" value={`${s.userQuota ?? '—'} user`} />
            <Fact label="Trial Berakhir" value={fmtDateTime(s.trialEndsAt)} />
            <Fact label="Periode Berakhir" value={fmtDateTime(s.currentPeriodEndsAt)} />
            {s.retentionStartsAt && (
              <Fact label="Retensi Dimulai" value={fmtDateTime(s.retentionStartsAt)} />
            )}
            {s.retentionEndsAt && (
              <Fact
                label="Retensi Berakhir"
                value={`${fmtDateTime(s.retentionEndsAt)}${retentionLeft != null ? ` (sisa ${retentionLeft} hari)` : ''}`}
              />
            )}
          </div>
          {s.lifecycleReason && (
            <p className="mt-3 text-[13px] text-muted">
              Alasan terakhir: <span className="text-ink">{s.lifecycleReason}</span>
            </p>
          )}
          {status === 'DIHAPUS' && (
            <p className="mt-3 text-[13px] text-danger">
              Tenant ini sudah dihapus permanen (tombstone). Info perusahaan disimpan 1 tahun sejak penghapusan.
            </p>
          )}

          <div className="mt-4 flex justify-end">
            <ActionMenu
              disabled={busy !== ''}
              items={[
                { label: 'Ubah Paket', icon: Package, hidden: !(status === 'TRIAL' || status === 'AKTIF' || status === 'MENUNGGAK'), disabled: busy !== '', onClick: openPackagePanel },
                { label: 'Perpanjang', icon: CalendarPlus, hidden: !(status === 'TRIAL' || status === 'AKTIF' || status === 'MENUNGGAK'), disabled: busy !== '', onClick: () => openPanel('extend') },
                { label: 'Tangguhkan', icon: Pause, hidden: !(status === 'TRIAL' || status === 'AKTIF' || status === 'MENUNGGAK'), disabled: busy !== '', onClick: () => openPanel('suspend') },
                { label: 'Nonaktifkan', icon: Ban, hidden: !(status === 'TRIAL' || status === 'AKTIF' || status === 'MENUNGGAK' || status === 'DITANGGUHKAN'), disabled: busy !== '', onClick: () => openPanel('deactivate') },
                { label: 'Aktifkan Kembali', icon: Play, hidden: status !== 'DITANGGUHKAN', disabled: busy !== '', onClick: () => openPanel('reactivate') },
                { label: 'Batalkan Penghentian', icon: History, hidden: status !== 'NONAKTIF', disabled: busy !== '', onClick: () => openPanel('reactivate') },
                { divider: true },
                { label: 'Konfirmasi Hapus', icon: Trash2, danger: true, hidden: status !== 'NONAKTIF', disabled: busy !== '', onClick: () => openPanel('delete') },
              ]}
            />
          </div>

          {/* Fase 6: permintaan ganti paket dari tenant. Master menerapkan
              lewat panel Ubah Paket yang sudah ada (isi otomatis dari
              permintaan), lalu menandai permintaan selesai/ditolak. */}
          {pkgRequests.filter((r: any) => r.status === 'PENDING').length > 0 && (
            <div className="mt-4 border border-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-btn p-4 space-y-2">
              <h3 className="text-[13.5px] font-bold text-ink">Permintaan Ganti Paket dari Tenant</h3>
              {pkgRequests
                .filter((r: any) => r.status === 'PENDING')
                .map((r: any) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <span className="text-ink">
                      {new Date(r.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                      {' — '}
                      {pkgTierName(catalog?.userTiers, r.userTierId)}
                      {' + '}
                      {pkgTierName(catalog?.storageTiers, r.storageTierId)}
                      {Array.isArray(r.moduleKeys) && r.moduleKeys.length > 0
                        ? ` · ${r.moduleKeys.length} modul`
                        : ''}
                      {r.billingCycle === 'YEARLY' ? ' · Tahunan' : ' · Bulanan'}
                      {r.note ? ` — “${r.note}”` : ''}
                    </span>
                    <span className="flex gap-2">
                      <button
                        onClick={() => void fillPackageFromRequest(r)}
                        disabled={busy !== ''}
                        className="btn-secondary !py-1.5 !px-3 text-[12.5px] disabled:opacity-50"
                      >
                        Isi ke Formulir
                      </button>
                      <button
                        onClick={() => void resolvePkgRequest(r, 'APPLIED')}
                        disabled={busy !== ''}
                        className="btn-primary !py-1.5 !px-3 text-[12.5px] disabled:opacity-50"
                      >
                        Tandai Selesai
                      </button>
                      <button
                        onClick={() => void resolvePkgRequest(r, 'REJECTED')}
                        disabled={busy !== ''}
                        className="btn-ghost !py-1.5 !px-3 text-[12.5px] text-danger disabled:opacity-50"
                      >
                        Tolak
                      </button>
                    </span>
                  </div>
                ))}
              <p className="text-[12px] text-muted">
                “Isi ke Formulir” menyalin pilihan tenant ke panel Ubah Paket di bawah —
                perubahan tetap tersimpan lewat tombol Simpan Paket (validasi server sama).
              </p>
            </div>
          )}

          {panel === 'package' && (
            <div className="mt-4 border border-line rounded-btn p-4 space-y-3">
              <h3 className="text-[13.5px] font-bold text-ink">Ubah Paket</h3>
              {catalogLoading ? (
                <p className="text-sm text-muted">Memuat katalog paket…</p>
              ) : catalog ? (
                <>
                  <div>
                    <label className="label">Tier Pengguna</label>
                    <select className="input" value={pkgUserTier} onChange={(e) => setPkgUserTier(e.target.value)}>
                      <option value="">— Pilih tier —</option>
                      {catalog.userTiers.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.maxUsers != null ? ` (s.d. ${t.maxUsers} user)` : ' (harga khusus)'}
                          {t.monthlyPrice != null ? ` — ${formatIDR(t.monthlyPrice)}/bln` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Tier Storage</label>
                    <select className="input" value={pkgStorageTier} onChange={(e) => setPkgStorageTier(e.target.value)}>
                      <option value="">— Pilih tier —</option>
                      {catalog.storageTiers.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.capacityGb != null ? ` (${t.capacityGb} GB)` : ' (harga khusus)'}
                          {t.monthlyPrice != null ? ` — ${formatIDR(t.monthlyPrice)}/bln` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Siklus Penagihan</label>
                    <select
                      className="input"
                      value={pkgBillingCycle}
                      onChange={(e) => setPkgBillingCycle(e.target.value === 'YEARLY' ? 'YEARLY' : 'MONTHLY')}
                    >
                      <option value="MONTHLY">Bulanan</option>
                      <option value="YEARLY">Tahunan</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Modul Berbayar</label>
                    <div className="space-y-1.5">
                      {catalog.modules.map((m: any) => (
                        <label key={m.moduleKey} className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pkgModules.includes(m.moduleKey)}
                            onChange={() => toggleModule(m.moduleKey)}
                            className="h-4 w-4 accent-brand"
                          />
                          {m.name} — {formatIDR(m.monthlyPrice)}/bln
                        </label>
                      ))}
                    </div>
                  </div>
                  <p className="text-[12px] text-muted">
                    Validasi minimum storage dan minimal 1 modul berbayar (untuk langganan berbayar) dilakukan server. Bila pemakaian saat ini
                    melebihi batas paket baru, perubahan tetap dicatat tanpa verifikasi pemakaian (pemakaian belum diukur di mana pun).
                  </p>
                </>
              ) : (
                <p className="text-sm text-danger">Katalog paket gagal dimuat.</p>
              )}
              <div className="flex gap-2">
                <button onClick={savePackage} disabled={busy !== '' || catalogLoading} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                  Simpan Paket
                </button>
                <button onClick={() => setPanel(null)} disabled={busy !== ''} className="btn-ghost !py-2 text-[13px] disabled:opacity-50">
                  Batal
                </button>
              </div>
            </div>
          )}

          {panel === 'extend' && (
            <div className="mt-4 border border-line rounded-btn p-4 space-y-3">
              <h3 className="text-[13.5px] font-bold text-ink">Perpanjang Masa Aktif</h3>
              <div>
                <label className="label">Jumlah hari (1–365)</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={365}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                />
              </div>
              <p className="text-[12px] text-muted">
                Trial: tanggal akhir trial digeser. Langganan berbayar: akhir periode berjalan digeser.
              </p>
              <div className="flex gap-2">
                <button onClick={saveExtend} disabled={busy !== ''} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                  Perpanjang
                </button>
                <button onClick={() => setPanel(null)} disabled={busy !== ''} className="btn-ghost !py-2 text-[13px] disabled:opacity-50">
                  Batal
                </button>
              </div>
            </div>
          )}

          {(panel === 'suspend' || panel === 'reactivate' || panel === 'deactivate') && (
            <div className="mt-4 border border-line rounded-btn p-4 space-y-3">
              <h3 className="text-[13.5px] font-bold text-ink">
                {panel === 'suspend'
                  ? 'Tangguhkan Langganan'
                  : panel === 'reactivate'
                    ? status === 'NONAKTIF'
                      ? 'Batalkan Penghentian'
                      : 'Aktifkan Kembali'
                    : 'Nonaktifkan Langganan'}
              </h3>
              <div>
                <label className="label">Alasan (minimal 10 karakter)</label>
                <textarea
                  className="input min-h-[72px]"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    panel === 'suspend'
                      ? 'Contoh: Menunggak pembayaran 2 siklus dan tidak merespons pengingat.'
                      : panel === 'reactivate'
                        ? 'Contoh: Pembayaran sudah diterima, akses dipulihkan.'
                        : 'Contoh: Permintaan berhenti dari Client Admin, masa retensi dimulai.'
                  }
                />
              </div>
              {panel === 'deactivate' && (
                <p className="text-[12px] text-muted">
                  Tenant masuk masa retensi 60 hari: semua pengguna tidak bisa login ke workspace, tetapi Client Admin tetap bisa mengunduh
                  data dari halaman Langganan.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    if (!requireReason()) return;
                    const path =
                      panel === 'suspend'
                        ? `/api/super/tenants/${tenantId}/subscription/suspend`
                        : panel === 'reactivate'
                          ? `/api/super/tenants/${tenantId}/subscription/reactivate`
                          : `/api/super/tenants/${tenantId}/subscription/deactivate`;
                    const okMsg =
                      panel === 'suspend'
                        ? `Langganan "${companyName}" ditangguhkan.`
                        : panel === 'reactivate'
                          ? `Langganan "${companyName}" diaktifkan kembali.`
                          : `Langganan "${companyName}" dinonaktifkan (retensi 60 hari).`;
                    postSub(path, { reason: reason.trim() }, okMsg);
                  }}
                  disabled={busy !== ''}
                  className={cn('!py-2 text-[13px] disabled:opacity-50', panel === 'reactivate' ? 'btn-primary' : 'btn-danger')}
                >
                  {panel === 'suspend' ? 'Tangguhkan' : panel === 'reactivate' ? 'Aktifkan' : 'Nonaktifkan'}
                </button>
                <button onClick={() => setPanel(null)} disabled={busy !== ''} className="btn-ghost !py-2 text-[13px] disabled:opacity-50">
                  Batal
                </button>
              </div>
            </div>
          )}

          {panel === 'delete' && (
            <div className="mt-4 border border-red-200 rounded-btn p-4 space-y-3">
              <h3 className="text-[13.5px] font-bold text-danger">Konfirmasi Penghapusan Permanen</h3>
              <p className="text-[13px] text-muted">
                Hanya bisa dilakukan bila masa retensi sudah habis
                {retentionLeft != null && retentionLeft > 0 ? ` (sisa ${retentionLeft} hari)` : ''}. Database, role database, dan file backup
                tenant akan dihapus dan tidak bisa dipulihkan. Baris tenant + langganan tetap tersimpan sebagai tombstone.
              </p>
              <div>
                <label className="label">Alasan (minimal 10 karakter)</label>
                <textarea
                  className="input min-h-[72px]"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Masa retensi 60 hari sudah habis, penghapusan disetujui."
                />
              </div>
              <p className="text-[12px] text-muted">Setelah klik Hapus Permanen, Anda diminta mengetik kode tenant sebagai konfirmasi.</p>
              <div className="flex gap-2">
                <button onClick={confirmDeletion} disabled={busy !== ''} className="btn-danger !py-2 text-[13px] disabled:opacity-50">
                  Hapus Permanen
                </button>
                <button onClick={() => setPanel(null)} disabled={busy !== ''} className="btn-ghost !py-2 text-[13px] disabled:opacity-50">
                  Batal
                </button>
              </div>
            </div>
          )}

          <div className="mt-5">
            <h3 className="text-[13.5px] font-bold text-ink">Riwayat Perubahan Status</h3>
            {history.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Belum ada riwayat perubahan status.</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-[13px] table-cards">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                      <th className="py-2 pr-3 font-semibold">Tanggal</th>
                      <th className="py-2 pr-3 font-semibold">Perubahan</th>
                      <th className="py-2 pr-3 font-semibold">Alasan</th>
                      <th className="py-2 font-semibold">Oleh</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h: any, idx: number) => (
                      <tr key={h.id} className="border-b border-line last:border-0 align-top">
                        <td data-label="No" className="py-2.5 pr-3 text-center text-muted">{idx + 1}</td>
                        <td data-label="Tanggal" className="py-2.5 pr-3 text-muted whitespace-nowrap">{fmtDateTime(h.createdAt)}</td>
                        <td data-label="Perubahan" className="py-2.5 pr-3">
                          {LIFECYCLE_LABELS[h.fromStatus] ?? h.fromStatus} → {LIFECYCLE_LABELS[h.toStatus] ?? h.toStatus}
                        </td>
                        <td data-label="Alasan" className="py-2.5 pr-3 break-words">{h.reason || '—'}</td>
                        <td data-label="Oleh" className="py-2.5 text-muted break-all">{h.changedByName ?? h.changedByUserId ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

export function TenantDetailClient({ tenantId }: { tenantId: string }) {
  const { confirm, confirmDialog } = useConfirm();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<TabId>('info');
  const [reg, setReg] = useState<any>(null);
  const [regState, setRegState] = useState<RegState>('idle');

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/super/tenants/${tenantId}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat detail tenant.');
      setData(j.data);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat detail tenant.');
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    load();
  }, [load]);

  // Cari baris TenantRegistration milik tenant ini. TIDAK ADA endpoint
  // by-tenant: cari kandidat lewat antrean (q = nama perusahaan, halaman
  // pertama) lalu cocokkan tenantId lewat detail tiap kandidat. Gagal
  // (mis. 403 tanpa PLATFORM_REGISTRATIONS_VIEW) -> 'forbidden', bukan
  // data palsu.
  useEffect(() => {
    if (!data?.companyName || regState !== 'idle') return;
    let cancelled = false;
    (async () => {
      setRegState('loading');
      try {
        const list = await apiJson<any>(
          `/api/super/registrations?q=${encodeURIComponent(data.companyName)}&page=1`,
        );
        const items: any[] = list.items ?? [];
        for (const it of items) {
          try {
            const d = await apiJson<any>(`/api/super/registrations/${it.id}`);
            if (d.tenantId === tenantId) {
              if (!cancelled) {
                setReg(d);
                setRegState('found');
              }
              return;
            }
          } catch {
            /* kandidat bukan tenant ini / tanpa akses detail — lanjut */
          }
        }
        if (!cancelled) setRegState('missing');
      } catch {
        if (!cancelled) setRegState('forbidden');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data?.companyName, regState, tenantId]);

  async function postAction(path: string, key: string, okMsg: string, confirmText?: string) {
    if (confirmText && !(await confirm({ title: 'Lanjutkan tindakan ini?', message: confirmText, confirmLabel: 'Ya, lanjutkan' }))) return;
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

  async function checkHealth() {
    setBusy('health');
    try {
      const r = await fetch(`/api/super/tenants/${tenantId}/health`, { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Cek kesehatan gagal.');
      const d = j.data;
      if (d.ok) {
        toast.success(`Database sehat (${d.tableCount ?? '?'} tabel, migrasi ${d.migrationVersion || '—'}).`);
      } else {
        const failed = (d.checks || []).filter((c: any) => !c.ok).map((c: any) => `${c.name}: ${c.detail}`).join(' | ');
        toast.error(`Database tidak sehat — ${failed || 'cek gagal'}.`);
      }
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Cek kesehatan gagal.');
    } finally {
      setBusy('');
    }
  }

  async function runMigrate() {
    await postAction(
      `/api/super/tenants/${tenantId}/migrate`,
      'migrate',
      'Migrasi database tenant selesai.',
      `Jalankan migrasi database tenant "${data?.companyName}" ke versi terbaru (${data?.latestMigrationVersion})?`,
    );
  }

  async function retryProvisioning() {
    await postAction(
      `/api/super/tenants/${tenantId}/retry`,
      'retry-provisioning',
      'Provisioning diulang — pantau statusnya di kartu ini.',
      `Ulangi provisioning tenant "${data?.companyName}" dari langkah yang gagal? Database dan role yang sudah dibuat akan dipakai kembali.`,
    );
  }

  async function makeBackup() {
    await postAction(
      `/api/super/tenants/${tenantId}/backup`,
      'backup',
      'Backup database tenant berhasil dibuat.',
      `Buat backup database tenant "${data?.companyName}" sekarang?`,
    );
  }

  async function restoreBackup(filename: string) {
    const code = prompt(
      `Pulihkan database "${data?.companyName}" dari backup "${filename}"?\n\nSEMUA DATA SAAT INI di database tenant ini akan DIGANTI dengan isi backup. Ketik persis kode tenant "${data?.tenantCode}" untuk mengonfirmasi:`,
    );
    if (code === null) return;
    if (code !== data?.tenantCode) {
      toast.info('Restore dibatalkan — kode konfirmasi tidak cocok.');
      return;
    }
    setBusy(`restore:${filename}`);
    try {
      const r = await fetch(`/api/super/tenants/${tenantId}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, confirmCode: code }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Restore gagal.');
      toast.success(`Database dipulihkan dari "${filename}" (migrasi ${j.data?.migrationVersion || '—'}).`);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Restore gagal.');
    } finally {
      setBusy('');
    }
  }

  async function toggleSuspend() {
    const suspending = data?.tenantStatus !== 'SUSPENDED';
    if (suspending) {
      await postAction(
        `/api/super/tenants/${tenantId}/suspend`,
        'suspend',
        `Tenant "${data?.companyName}" di-suspend.`,
        `Suspend tenant "${data?.companyName}"?\n\nPengguna tenant ini TIDAK BISA login sampai tenant diaktifkan kembali. Data tidak dihapus.`,
      );
    } else {
      await postAction(
        `/api/super/tenants/${tenantId}/reactivate`,
        'suspend',
        `Tenant "${data?.companyName}" diaktifkan kembali.`,
        `Aktifkan kembali tenant "${data?.companyName}"?`,
      );
    }
  }

  if (loading) {
    return (
      <div className="space-y-5">
        <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat detail tenant…" /></Card>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-5">
        <Link href="/admin/tenants" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">
          <ArrowLeft className="h-4 w-4" /> Kembali ke daftar tenant
        </Link>
        <Card>
          <p className="text-sm text-danger text-center py-4">{error || 'Tenant tidak ditemukan.'}</p>
          <div className="text-center pb-4">
            <button onClick={() => { setLoading(true); load(); }} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
          </div>
        </Card>
      </div>
    );
  }

  const ts = tenantStatusBadge(data.tenantStatus);
  const ds = dbStatusBadge(data.databaseStatus);
  const cs = connBadge(data.connectionStatus);
  const suspended = data.tenantStatus === 'SUSPENDED';
  const backups: any[] = data.backups || [];
  const jobs: any[] = data.jobs || [];

  return (
    <div className="space-y-5">
      {confirmDialog}
      <Link href="/admin/tenants" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">
        <ArrowLeft className="h-4 w-4" /> Kembali ke daftar tenant
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">{data.companyName}</h1>
          <p className="text-sm text-muted">
            <code className="bg-canvas px-1.5 py-0.5 rounded text-[12.5px]">{data.tenantCode}</code>
            {' · '}slug <span className="font-medium text-ink">{data.companySlug}</span>
            {' · '}dibuat {fmtDateTime(data.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={ts.tone}>{ts.label}</Badge>
          <Badge tone={ds.tone}>DB: {ds.label}</Badge>
          <Badge tone={cs.tone}>Koneksi: {cs.label}</Badge>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'whitespace-nowrap px-3 py-2 text-[13px] font-medium border-b-2 -mb-px',
              tab === t.id ? 'border-brand text-brand-700' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'database' && (
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="!p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><Database className="h-4 w-4 text-muted" /> Database</h2>
            <button onClick={checkHealth} disabled={busy !== ''} className="btn-ghost !py-1.5 !px-3 text-[12px] disabled:opacity-50">
              <Activity className={cn('h-3.5 w-3.5', busy === 'health' && 'animate-pulse')} /> Cek Kesehatan
            </button>
          </div>
          <div className="mt-4 grid sm:grid-cols-2 gap-4">
            <Fact label="Host" value={`${data.databaseHost}:${data.databasePort}`} />
            <Fact label="Nama Database" value={<code className="text-[12.5px]">{data.databaseName}</code>} />
            <Fact label="Status Koneksi" value={cs.label} />
            <Fact label="Cek Kesehatan Terakhir" value={fmtDateTime(data.lastHealthCheck)} />
            <Fact label="Jumlah Tabel" value={data.tableCount != null ? `${data.tableCount} tabel` : '— (database tidak terjangkau)'} />
            <Fact label="Jumlah User (Mirror)" value={data.userMirrorCount != null ? `${data.userMirrorCount} user` : '— (database tidak terjangkau)'} />
            <Fact label="Jumlah Membership (Master)" value={`${data.membershipCount ?? 0} membership`} />
            <Fact
              label="Versi Migrasi"
              value={
                <span className="inline-flex items-center gap-2">
                  <code className="text-[12.5px]">{data.migrationVersion || '—'}</code>
                  {data.isMigrationBehind ? (
                    <Badge tone="amber">Tertinggal</Badge>
                  ) : (
                    <Badge tone="green">Terbaru</Badge>
                  )}
                </span>
              }
            />
          </div>
          <p className="mt-3 text-[12px] text-muted">Versi migrasi terbaru: <code>{data.latestMigrationVersion || '—'}</code></p>
          {data.subscription && (
            <p className="mt-2 text-[12.5px] text-muted">
              Langganan{' '}
              <b className={data.subscription.status === 'ACTIVE' ? 'text-emerald-600' : 'text-amber-600'}>
                {data.subscription.status === 'ACTIVE' ? 'Aktif' : data.subscription.status}
              </b>
              {' · '}paket {data.subscription.plan}
              {' · '}{data.subscription.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'}
              {' · '}kuota {data.subscription.userQuota} user
              {data.subscription.trialEndsAt ? ` · trial s.d. ${fmtDateTime(data.subscription.trialEndsAt)}` : ''}
            </p>
          )}
          {data.isMigrationBehind && (
            <div className="mt-4">
              <button onClick={runMigrate} disabled={busy !== ''} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                <RotateCcw className="h-4 w-4" /> Jalankan Migrasi ke {data.latestMigrationVersion}
              </button>
            </div>
          )}
        </Card>

        <Card className="!p-5">
          <h2 className="text-[15px] font-bold text-ink">Provisioning</h2>
          {jobs.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Belum ada job provisioning untuk tenant ini.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {jobs.map((j: any) => {
                const jb = jobBadge(j.status);
                return (
                  <div key={j.id} className="border border-line rounded-btn p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone={jb.tone}>{jb.label}</Badge>
                      <span className="text-[12px] text-muted">{fmtDateTime(j.createdAt)}</span>
                    </div>
                    <p className="mt-2 text-[13px] text-ink">
                      Langkah: <b>{j.step || '—'}</b>{' · '}percobaan: {j.attempts}
                      {j.finishedAt ? ` · selesai ${fmtDateTime(j.finishedAt)}` : ''}
                    </p>
                    {j.errorMessage && (
                      <p className="mt-1 text-[12.5px] text-danger break-words whitespace-pre-wrap">{j.errorMessage}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {jobs[0]?.status === 'FAILED' && (
            <div className="mt-4">
              <button onClick={retryProvisioning} disabled={busy !== ''} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
                <RotateCcw className="h-4 w-4" /> Ulangi Provisioning
              </button>
              <p className="mt-2 text-[12px] text-muted">Mengulang dari langkah yang gagal — database dan role yang sudah dibuat dipakai kembali.</p>
            </div>
          )}
        </Card>
      </div>)}

      {tab === 'database' && (
      <Card className="!p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold text-ink flex items-center gap-2"><Download className="h-4 w-4 text-muted" /> Backup Database</h2>
          <button onClick={makeBackup} disabled={busy !== ''} className="btn-primary !py-2 text-[13px] disabled:opacity-50">
            Buat Backup
          </button>
        </div>
        {backups.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Belum ada backup untuk tenant ini.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px] table-cards">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">File</th>
                  <th className="py-2 pr-3 font-semibold">Ukuran</th>
                  <th className="py-2 pr-3 font-semibold">Dibuat</th>
                  <th className="py-2 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b: any, idx: number) => (
                  <tr key={b.filename} className="border-b border-line last:border-0">
                    <td data-label="No" className="py-2.5 pr-3 text-center text-muted">{idx + 1}</td>
                    <td data-label="File" className="py-2.5 pr-3"><code className="text-[12px] break-all">{b.filename}</code></td>
                    <td data-label="Ukuran" className="py-2.5 pr-3 text-muted">{formatBytes(b.sizeBytes)}</td>
                    <td data-label="Dibuat" className="py-2.5 pr-3 text-muted">{fmtDateTime(b.createdAt)}</td>
                    <td data-label="Aksi" className="py-2.5 text-right">
                      <ActionMenu
                        items={[{ label: 'Restore', icon: History, disabled: busy !== '', onClick: () => restoreBackup(b.filename) }]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[12px] text-muted">
          Restore mengganti SELURUH isi database tenant ini dengan isi file backup, lalu menjalankan migrasi ke versi terbaru. Restore meminta kode tenant sebagai konfirmasi.
        </p>
      </Card>)}

      {tab === 'paket' && (
        <SubscriptionSection tenantId={tenantId} tenantCode={data.tenantCode} companyName={data.companyName} onTenantChanged={load} />
      )}

      {tab === 'info' && <InfoTab data={data} reg={reg} regState={regState} organization={data.organization ?? null} canManage={data.canManageProfile === true} onSaved={load} />}
      {tab === 'master' && <MasterTab reg={reg} regState={regState} />}
      {tab === 'pengguna' && <UsersTab data={data} />}
      {tab === 'dokumen' && <DocumentsTab reg={reg} regState={regState} />}
      {tab === 'audit' && <AuditTab jobs={jobs} />}

      {/* Zona Bahaya selalu tampil di bawah tab — suspend menyangkut seluruh tenant, bukan hanya database. */}
      <Card className="!p-5 !border-red-200">
        <h2 className="text-[15px] font-bold text-danger">Zona Bahaya</h2>
        <p className="mt-2 text-[13px] text-muted">
          {suspended
            ? `Tenant "${data.companyName}" saat ini di-suspend: pengguna tenant TIDAK BISA login. Aktifkan kembali untuk memulihkan akses. Data tenant tidak dihapus.`
            : `Suspend tenant "${data.companyName}": pengguna tenant TIDAK BISA login sampai tenant diaktifkan kembali. Data tenant tidak dihapus.`}
        </p>
        <p className="mt-1 text-[13px] text-muted">
          Tidak ada tombol hapus database di halaman ini — penghapusan database tenant hanya boleh dilakukan lewat prosedur retensi/pemulihan yang disetujui administrator.
        </p>
        <div className="mt-4">
          <button
            onClick={toggleSuspend}
            disabled={busy !== ''}
            className={cn('!py-2 text-[13px] disabled:opacity-50', suspended ? 'btn-primary' : 'btn-danger')}
          >
            {suspended ? (<><Play className="h-4 w-4" /> Aktifkan Kembali Tenant</>) : (<><Pause className="h-4 w-4" /> Suspend Tenant</>)}
          </button>
        </div>
      </Card>
    </div>
  );
}
