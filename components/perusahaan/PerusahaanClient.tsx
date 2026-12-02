'use client';

// Halaman Manajemen Perusahaan — parent (Fase 2 Company Management 2.1).
//
// Q4: tombol Simpan/Draft/Batal dikelola DI SINI (parent), bukan di dalam
// komponen tab — tab (MasterAccountTab, CompanyInfoTab) adalah controlled
// form (value + onChange + slot `actions`) sehingga bisa dipakai ulang
// wizard publik 5 tab (Fase 6). Dokumen sudah controlled sejak awal.
//
// Header profil lengkap (data nyata dari GET /api/perusahaan/profil;
// field yang belum ada datanya menampilkan "data belum tersedia" —
// TIDAK ada angka/label palsu).

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ChangePasswordCard,
  MasterAccountTab,
  masterAccountFromAccount,
  masterAccountPayload,
  validateMasterAccount,
  type MasterAccountValue,
} from './MasterAccountTab';
import {
  CompanyInfoTab,
  companyInfoFromOrganization,
  companyInfoPayload,
  companyTaxFromTax,
  companyTaxPayload,
  validateCompanyInfo,
  validateCompanyTax,
  type CompanyInfoValue,
  type CompanyTaxValue,
} from './CompanyInfoTab';
import { DocumentsTab } from './DocumentsTab';
import { PackageTab } from './PackageTab';
import { ReviewTab } from './ReviewTab';
import {
  BUSINESS_TYPE_LABEL,
  entityFormLabelFor,
  industryLabelFor,
} from '@/lib/perusahaan/constants';

// ---------------------------------------------------------------------------
// Tipe data (sesuai respons GET /api/perusahaan/profil)
// ---------------------------------------------------------------------------

export interface MasterAccount {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  jobTitle: string | null;
}

export interface OrganizationProfile {
  id: string;
  name: string;
  // Fase 7 tambahan 2: brand + website + medsos (JSON string).
  brandName: string | null;
  website: string | null;
  socialLinks: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  businessType: string | null;
  entityForm: string | null;
  industry: string | null;
  customIndustryName: string | null;
  country: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  village: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  logoPath: string | null;
  profileStatus: string;
  /** Fase 5: status verifikasi perusahaan aktif (Q10) — terpisah dari
      `verification` (status verifikasi pendaftaran). */
  verificationStatus?: string;
  profileCompletedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TaxData {
  npwp15: string | null;
  npwp16: string | null;
  taxDate: string | null;
  taxpayerName: string | null;
  isTaxpayer: boolean;
  /** Baca saja (kompatibilitas) — tidak lagi ditulis (Q1). */
  taxIdNumber: string | null;
}

export interface CompanyDoc {
  id: string;
  docType: string;
  label: string | null;
  originalName: string;
  mimeType: string;
  originalSize: number;
  compressedSize: number;
  status: string;
  /** Fase 4: status kompresi PDF (NONE | QUEUED | COMPRESSING | COMPLETED | FAILED | SKIPPED_SIGNED). */
  compressionStatus: string | null;
  /** Fase 4: metode kompresi (qpdf | ghostscript-ebook | ghostscript-screen | kept-original | skipped-signed). */
  compressionMethod: string | null;
  /** Fase 5: metadata lengkap dokumen (boleh null untuk dokumen lama). */
  documentVersion?: number;
  checksum?: string | null;
  securityStatus?: string | null;
  compressionSavingsPct?: number | null;
  originalMimeType?: string | null;
  finalMimeType?: string | null;
  uploadedByName: string;
  uploadedAt: string;
}

export interface Completeness {
  percent: number;
  status: string;
  missing: string[];
  requiredFields: number;
  filledFields: number;
  requiredDocs: number;
  uploadedDocs: number;
  totalDocs: number;
}

export interface TenantInfo {
  tenantCode: string;
  tenantStatus: string;
  createdAt: string;
}

export interface SubscriptionInfo {
  lifecycleStatus: string;
  billingCycle: string | null;
  userTierName: string | null;
  storageTierName: string | null;
  moduleNames: string[];
  userQuota: number | null;
  trialEndsAt: string | null;
  currentPeriodEndsAt: string | null;
}

export interface VerificationInfo {
  status: string;
  decidedAt: string | null;
}

export interface ProfileData {
  organization: OrganizationProfile;
  masterAccount: MasterAccount | null;
  tax: TaxData | null;
  documents: CompanyDoc[];
  completeness: Completeness;
  tenant: TenantInfo | null;
  subscription: SubscriptionInfo | null;
  verification: VerificationInfo | null;
}

/** Helper fetch API WOORK (respons dibungkus { success, data }). */
// apiJson kanonis tinggal di lib/api-client.ts (LANGKAH 8 Fase 1) —
// di-import + di-re-export dari sini supaya import lama (MasterAccountTab,
// CompanyInfoTab, DocumentUploadCard) tetap berfungsi DAN pemakaian lokal
// di file ini tetap jalan (re-export saja tidak membawa nama ke scope lokal).
import { apiJson } from '@/lib/api-client';
export { apiJson };

const TABS = [
  { key: 'master', label: 'Akun Master' },
  { key: 'perusahaan', label: 'Informasi Perusahaan' },
  { key: 'dokumen', label: 'Dokumen Perusahaan' },
  { key: 'paket', label: 'Paket' },
  { key: 'review', label: 'Review' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

const TENANT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Aktif',
  SUSPENDED: 'Ditangguhkan',
  PENDING_PROVISIONING: 'Menunggu Provisioning',
  DEACTIVATED: 'Nonaktif',
  DELETED: 'Dihapus',
  FAILED: 'Gagal',
};

const VERIFICATION_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Menunggu verifikasi Master',
  NEEDS_REVISION: 'Perlu revisi',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return 'data belum tersedia';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'data belum tersedia';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function PerusahaanClient({ canManage }: { canManage: boolean }) {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabKey>('master');

  // ---- State form (controlled, dimiliki parent — Q4) ----
  const [masterValue, setMasterValue] = useState<MasterAccountValue | null>(null);
  const [companyValue, setCompanyValue] = useState<CompanyInfoValue | null>(null);
  const [taxValue, setTaxValue] = useState<CompanyTaxValue | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingTax, setSavingTax] = useState(false);
  const [savingMaster, setSavingMaster] = useState(false);
  // Form diinisialisasi SEKALI per perusahaan (bukan tiap load) supaya
  // editan yang belum disimpan di satu tab tidak hilang saat tab lain
  // memuat ulang profil (mis. setelah upload dokumen/logo).
  const initializedOrgId = useRef<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiJson<ProfileData>('/api/perusahaan/profil');
      setProfile(data);
      if (initializedOrgId.current !== data.organization.id) {
        initializedOrgId.current = data.organization.id;
        setMasterValue(masterAccountFromAccount(data.masterAccount));
        setCompanyValue(companyInfoFromOrganization(data.organization));
        setTaxValue(companyTaxFromTax(data.tax));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal memuat profil perusahaan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="p-4 sm:p-6">
        <div className="card p-6 text-sm text-muted">Memuat Manajemen Perusahaan…</div>
      </div>
    );
  }

  if (!profile || !masterValue || !companyValue || !taxValue) {
    return (
      <div className="p-4 sm:p-6">
        <div className="card p-6">
          <p className="text-sm text-danger">Profil perusahaan tidak dapat dimuat.</p>
          <button type="button" className="btn-secondary mt-4" onClick={() => load()}>
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  const org = profile.organization;
  const c = profile.completeness;
  const isComplete = c.status === 'LENGKAP';
  const logoUrl = org.logoPath ? `/api/office/logo?orgId=${org.id}` : null;
  const packageLabel =
    profile.subscription?.userTierName || profile.subscription?.storageTierName
      ? [profile.subscription.userTierName, profile.subscription.storageTierName]
          .filter(Boolean)
          .join(' + ')
      : 'data belum tersedia';

  // ---- Simpan (dikelola parent) ----
  async function saveMaster() {
    if (!masterValue) return;
    const err = validateMasterAccount(masterValue);
    if (err) {
      toast.error(err);
      return;
    }
    setSavingMaster(true);
    try {
      await apiJson('/api/perusahaan/akun-master', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(masterAccountPayload(masterValue)),
      });
      toast.success('Akun Master berhasil disimpan.');
      await load(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan Akun Master.');
    } finally {
      setSavingMaster(false);
    }
  }

  async function saveCompany(validate: boolean) {
    if (!companyValue) return;
    if (validate) {
      const err = validateCompanyInfo(companyValue);
      if (err) {
        toast.error(err);
        return;
      }
    }
    setSaving(true);
    try {
      await apiJson('/api/perusahaan/profil', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(companyInfoPayload(companyValue)),
      });
      toast.success(
        validate ? 'Informasi perusahaan berhasil disimpan.' : 'Draft berhasil disimpan.',
      );
      await load(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan informasi perusahaan.');
    } finally {
      setSaving(false);
    }
  }

  async function saveTax() {
    if (!taxValue) return;
    const err = validateCompanyTax(taxValue);
    if (err) {
      toast.error(err);
      return;
    }
    setSavingTax(true);
    try {
      await apiJson('/api/perusahaan/pajak', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(companyTaxPayload(taxValue)),
      });
      toast.success('Informasi pajak berhasil disimpan.');
      await load(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan informasi pajak.');
    } finally {
      setSavingTax(false);
    }
  }

  const resetMaster = () => {
    if (profile) setMasterValue(masterAccountFromAccount(profile.masterAccount));
  };
  const resetCompany = () => {
    if (profile) setCompanyValue(companyInfoFromOrganization(profile.organization));
  };
  const resetTax = () => {
    if (profile) setTaxValue(companyTaxFromTax(profile.tax));
  };

  return (
    <div className="p-4 sm:p-6 space-y-4 sm:space-y-6">
      {/* Header profil lengkap — data nyata; yang belum ada datanya
          menampilkan "data belum tersedia" (bukan angka/label palsu). */}
      <div className="card p-4 sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt="Logo perusahaan"
              className="h-16 w-16 shrink-0 rounded-card border border-line bg-white object-contain p-1"
            />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-card border border-dashed border-line text-[11px] text-muted">
              Belum ada logo
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="truncate text-xl font-bold text-ink">{org.name || '—'}</h1>
                <p className="mt-0.5 text-sm text-muted">
                  Company ID: <span className="font-medium text-ink">{org.id}</span>
                  {' · '}
                  Tenant ID:{' '}
                  <span className="font-medium text-ink">
                    {profile.tenant?.tenantCode ?? 'data belum tersedia'}
                  </span>
                </p>
              </div>
              <span className={isComplete ? 'badge-green' : 'badge-amber'}>
                {isComplete ? 'Lengkap' : 'Belum Lengkap'}
              </span>
            </div>
            <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Jenis usaha</dt>
                <dd className="font-medium text-ink">
                  {org.businessType
                    ? (BUSINESS_TYPE_LABEL[org.businessType as keyof typeof BUSINESS_TYPE_LABEL] ??
                      org.businessType)
                    : 'data belum tersedia'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Bentuk badan usaha</dt>
                <dd className="font-medium text-ink">
                  {entityFormLabelFor(org.entityForm) ?? 'data belum tersedia'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Industri</dt>
                <dd className="font-medium text-ink">
                  {industryLabelFor(org.industry, org.customIndustryName) ?? 'data belum tersedia'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Paket</dt>
                <dd className="font-medium text-ink">{packageLabel}</dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Status tenant</dt>
                <dd className="font-medium text-ink">
                  {profile.tenant
                    ? (TENANT_STATUS_LABEL[profile.tenant.tenantStatus] ??
                      profile.tenant.tenantStatus)
                    : 'data belum tersedia'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Status verifikasi</dt>
                <dd className="font-medium text-ink">
                  {profile.verification
                    ? (VERIFICATION_LABEL[profile.verification.status] ??
                      profile.verification.status)
                    : 'data belum tersedia'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Tanggal registrasi</dt>
                <dd className="font-medium text-ink">
                  {formatDateTime(profile.tenant?.createdAt ?? null)}
                </dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-muted">Terakhir diperbarui</dt>
                <dd className="font-medium text-ink">{formatDateTime(org.updatedAt)}</dd>
              </div>
            </dl>
          </div>
        </div>
        <div className="mt-4">
          <div className="flex items-center justify-between text-[13px] text-muted">
            <span>Kelengkapan profil</span>
            <span className="font-semibold text-ink">{c.percent}%</span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div
              className={`h-full rounded-full transition-all ${isComplete ? 'bg-emerald-500' : 'bg-brand'}`}
              style={{ width: `${c.percent}%` }}
            />
          </div>
          <p className="mt-2 text-[13px] text-muted">
            {c.filledFields} dari {c.requiredFields} data wajib terisi
            {' · '}
            {c.uploadedDocs} dari {c.requiredDocs} dokumen wajib terunggah
            {c.totalDocs > c.requiredDocs ? ` · total ${c.totalDocs} dokumen` : ''}
          </p>
          {c.missing.length > 0 && (
            <p className="mt-1 text-[13px] text-amber-700 dark:text-amber-300">
              Masih kurang: {c.missing.join(', ')}.
            </p>
          )}
        </div>
      </div>

      {/* Tab — di HP jadi pill geser horizontal */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
              tab === t.key
                ? 'bg-brand text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-line text-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!canManage && (
        <p className="rounded-card border border-line bg-white dark:bg-slate-900 px-4 py-3 text-sm text-muted">
          Anda hanya dapat melihat data perusahaan. Perubahan membutuhkan hak akses
          PERUSAHAAN_MANAGE.
        </p>
      )}

      {tab === 'master' && (
        <div className="space-y-4 sm:space-y-6">
          <MasterAccountTab
            masterAccount={profile.masterAccount}
            value={masterValue}
            onChange={setMasterValue}
            canManage={canManage}
            actions={
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={saveMaster}
                  disabled={!canManage || savingMaster}
                >
                  {savingMaster ? 'Menyimpan…' : 'Simpan Perubahan'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={resetMaster}
                  disabled={!canManage}
                >
                  Batal
                </button>
              </div>
            }
          />
          <ChangePasswordCard />
        </div>
      )}
      {tab === 'perusahaan' && (
        <CompanyInfoTab
          organization={profile.organization}
          tax={profile.tax}
          value={companyValue}
          onChange={setCompanyValue}
          taxValue={taxValue}
          onTaxChange={setTaxValue}
          canManage={canManage}
          onLogoChanged={() => load(true)}
          companyActions={
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                className="btn-primary"
                onClick={() => void saveCompany(true)}
                disabled={!canManage || saving}
              >
                {saving ? 'Menyimpan…' : 'Simpan Perubahan'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void saveCompany(false)}
                disabled={!canManage || saving}
              >
                Simpan Draft
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={resetCompany}
                disabled={!canManage}
              >
                Batal
              </button>
            </div>
          }
          taxActions={
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                className="btn-primary"
                onClick={() => void saveTax()}
                disabled={!canManage || savingTax}
              >
                {savingTax ? 'Menyimpan…' : 'Simpan Pajak'}
              </button>
              <button type="button" className="btn-ghost" onClick={resetTax} disabled={!canManage}>
                Batal
              </button>
            </div>
          }
        />
      )}
      {tab === 'dokumen' && (
        <DocumentsTab
          businessType={profile.organization.businessType}
          documents={profile.documents}
          canManage={canManage}
          onChanged={() => load(true)}
        />
      )}
      {tab === 'paket' && <PackageTab subscription={profile.subscription} />}
      {tab === 'review' && <ReviewTab profile={profile} onNavigate={setTab} />}
    </div>
  );
}
