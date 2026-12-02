'use client';

// Tab Informasi Perusahaan — CONTROLLED (Fase 2 Company Management 2.1,
// Q4): komponen ini HANYA merender field + memanggil onChange; tombol
// Simpan/Draft/Batal dikelola parent (PerusahaanClient) dan diteruskan
// lewat props companyActions / taxActions — supaya komponen yang sama
// bisa dipakai ulang wizard publik 5 tab (Fase 6) dengan tombolnya
// sendiri. Upload logo adalah aksi langsung (bukan Simpan): pilih file
// (klik / drag-drop) -> crop di LogoCropperModal -> kompresi otomatis
// profil D (Fase 3) -> POST branding -> onLogoChanged (parent memuat ulang).
//
// Perubahan Fase 2 di file ini:
// - Telepon perusahaan OPSIONAL (validasi hanya bila diisi).
// - Pajak Q1: taxIdNumber TIDAK LAGI DITULIS (field dihapus; nilai lama
//   hanya dibaca dan ditampilkan sebagai catatan); taxDate = "Tanggal
//   terdaftar sebagai Pengusaha Kena Pajak (PKP)".

import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Field, Input } from '@/components/ui/input';
import { SmartAutocomplete, CUSTOM_OPTION_VALUE } from '@/components/ui/SmartAutocomplete';
import {
  BUSINESS_TYPE_LABEL,
  formatBytes,
  isValidPhone,
} from '@/lib/perusahaan/constants';
import { useMasterData } from '@/lib/perusahaan/master-data';
import { compressLogo, type CompressResult } from '@/lib/perusahaan/compress-client';
import { SocialLinksEditor } from '@/components/perusahaan/SocialLinksEditor';
import {
  MAX_BRAND_NAME_LENGTH,
  normalizeSocialLinks,
  normalizeWebsite,
  parseSocialLinksJson,
  type SocialLink,
} from '@/lib/perusahaan/company-fields';
import type { OrganizationProfile, TaxData } from './PerusahaanClient';
import { RegionPicker, type RegionValue } from './RegionPicker';
import { MapPicker } from './MapPicker';
import { LogoCropperModal } from './LogoCropperModal';

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Nilai form Informasi Perusahaan (controlled). */
export interface CompanyInfoValue {
  name: string;
  // Fase 7 tambahan 2: brand + website + medsos (semua opsional).
  brandName: string;
  website: string;
  socialLinks: SocialLink[];
  phone: string;
  businessType: string;
  entityForm: string;
  industry: string;
  customIndustryName: string;
  email: string;
  address: string;
  region: RegionValue;
  latitude: number | null;
  longitude: number | null;
}

/** Nilai form Informasi Pajak (controlled). */
export interface CompanyTaxValue {
  npwp15: string;
  npwp16: string;
  taxDate: string;
  taxpayerName: string;
  isTaxpayer: boolean;
}

export function companyInfoFromOrganization(org: OrganizationProfile): CompanyInfoValue {
  return {
    name: org.name ?? '',
    brandName: org.brandName ?? '',
    website: org.website ?? '',
    socialLinks: parseSocialLinksJson(org.socialLinks ?? null),
    phone: org.phone ?? '',
    businessType: org.businessType ?? '',
    entityForm: org.entityForm ?? '',
    industry: org.industry ?? '',
    customIndustryName: org.customIndustryName ?? '',
    email: org.email ?? '',
    address: org.address ?? '',
    region: {
      country: org.country || 'Indonesia',
      province: org.province ?? '',
      city: org.city ?? '',
      district: org.district ?? '',
      village: org.village ?? '',
      postalCode: org.postalCode ?? '',
    },
    latitude: org.latitude ?? null,
    longitude: org.longitude ?? null,
  };
}

export function companyTaxFromTax(tax: TaxData | null): CompanyTaxValue {
  return {
    npwp15: tax?.npwp15 ?? '',
    npwp16: tax?.npwp16 ?? '',
    taxDate: tax?.taxDate ?? '',
    taxpayerName: tax?.taxpayerName ?? '',
    isTaxpayer: tax?.isTaxpayer ?? false,
  };
}

/** Validasi client (cermin server di app/api/perusahaan/profil/route.ts). */
export function validateCompanyInfo(v: CompanyInfoValue): string | null {
  if (!v.name.trim() || v.name.trim().length < 2) return 'Nama perusahaan minimal 2 karakter.';
  // Fase 7 tambahan 2: brand + website + medsos opsional — bila diisi
  // harus valid.
  if (v.brandName.trim().length > MAX_BRAND_NAME_LENGTH)
    return 'Nama Brand / Merek Dagang terlalu panjang (maks 200 karakter).';
  try {
    normalizeWebsite(v.website);
  } catch (e) {
    return e instanceof Error ? e.message : 'Alamat website tidak valid.';
  }
  try {
    normalizeSocialLinks(v.socialLinks);
  } catch (e) {
    return e instanceof Error ? e.message : 'Data media sosial tidak valid.';
  }
  // Telepon opsional: hanya divalidasi bila diisi.
  if (v.phone.trim() && !isValidPhone(v.phone)) return 'Nomor telepon perusahaan tidak valid.';
  if (v.businessType !== 'UMKM' && v.businessType !== 'BADAN_USAHA')
    return 'Jenis usaha wajib dipilih.';
  if (v.businessType === 'BADAN_USAHA' && !v.entityForm)
    return 'Bentuk badan usaha wajib dipilih untuk jenis usaha Badan Usaha.';
  if (!v.industry) return 'Industri wajib dipilih.';
  if (v.industry === 'LAINNYA' && v.customIndustryName.trim().length < 2)
    return 'Nama industri wajib diisi bila memilih Lainnya.';
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim()))
    return 'Format email perusahaan tidak valid.';
  if (v.region.postalCode && !/^[0-9]{3,10}$/.test(v.region.postalCode))
    return 'Kode pos hanya boleh berisi angka.';
  return null;
}

export function companyInfoPayload(v: CompanyInfoValue) {
  return {
    name: v.name.trim(),
    // Fase 7 tambahan 2: website dinormalisasi (https:// bila tanpa
    // skema); medsos diserialisasi ke JSON (null bila kosong).
    brandName: v.brandName.trim() || null,
    website: normalizeWebsite(v.website),
    // Medsos dikirim sebagai array (JSON body) — server memvalidasi +
    // menyerialisasi ke kolom JSON. Null bila kosong.
    socialLinks: v.socialLinks.length > 0 ? normalizeSocialLinks(v.socialLinks) : null,
    phone: v.phone.trim() || null,
    businessType: v.businessType,
    entityForm: v.businessType === 'BADAN_USAHA' ? v.entityForm || null : null,
    industry: v.industry,
    customIndustryName:
      v.industry === 'LAINNYA' ? v.customIndustryName.trim() || null : null,
    email: v.email.trim() || null,
    address: v.address.trim() || null,
    country: v.region.country || 'Indonesia',
    province: v.region.province.trim() || null,
    city: v.region.city.trim() || null,
    district: v.region.district.trim() || null,
    village: v.region.village.trim() || null,
    postalCode: v.region.postalCode.trim() || null,
    latitude: v.latitude,
    longitude: v.longitude,
  };
}

export function validateCompanyTax(v: CompanyTaxValue): string | null {
  const digits = (s: string) => s.replace(/[^0-9]/g, '');
  if (digits(v.npwp15).length > 15) return 'NPWP 15 digit maksimal 15 angka.';
  if (digits(v.npwp16).length > 16) return 'NPWP 16 digit maksimal 16 angka.';
  if (v.taxDate && Number.isNaN(new Date(v.taxDate).getTime()))
    return 'Tanggal terdaftar sebagai PKP tidak valid.';
  return null;
}

export function companyTaxPayload(v: CompanyTaxValue) {
  const digits = (s: string) => s.replace(/[^0-9]/g, '');
  return {
    npwp15: digits(v.npwp15) || null,
    npwp16: digits(v.npwp16) || null,
    taxDate: v.taxDate || null,
    taxpayerName: v.taxpayerName.trim() || null,
    isTaxpayer: v.isTaxpayer,
    // Q1: taxIdNumber sengaja TIDAK dikirim — server tidak lagi menulisnya.
  };
}

export function CompanyInfoTab({
  organization,
  tax,
  value,
  onChange,
  taxValue,
  onTaxChange,
  canManage,
  companyActions,
  taxActions,
  onLogoChanged,
  hideLogo,
  hideTax,
}: {
  organization: OrganizationProfile;
  tax: TaxData | null;
  value: CompanyInfoValue;
  onChange: (v: CompanyInfoValue) => void;
  taxValue: CompanyTaxValue;
  onTaxChange: (v: CompanyTaxValue) => void;
  canManage: boolean;
  /** Tombol aksi seksi perusahaan (dikelola parent). */
  companyActions?: ReactNode;
  /** Tombol aksi seksi pajak (dikelola parent). */
  taxActions?: ReactNode;
  /** Dipanggil setelah logo berhasil diunggah/dihapus. */
  onLogoChanged: () => void;
  /**
   * Fase 6: sembunyikan seksi logo (wizard publik — belum ada tenant,
   * endpoint branding butuh sesi kantor; logo diunggah setelah kantor
   * dibuat, seperti OfficeWizard). Default false (/perusahaan tetap sama).
   */
  hideLogo?: boolean;
  /**
   * Fase 6: sembunyikan seksi pajak (wizard publik — Jalur B tidak
   * menyimpan nomor NPWP; pajak dilengkapi di /perusahaan setelah kantor
   * dibuat). Default false.
   */
  hideTax?: boolean;
}) {
  // Master data via API publik (fallback konstanta bila endpoint belum ada).
  const industryData = useMasterData('industries');
  const entityData = useMasterData('entity-types');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [dragOverLogo, setDragOverLogo] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  /** Progress kompresi logo (string kosong = tidak mengompres). */
  const [logoProgress, setLogoProgress] = useState('');
  /** Laporan ukuran live dari kompresi logo terakhir. */
  const [logoCompress, setLogoCompress] = useState<Pick<
    CompressResult,
    'originalSize' | 'compressedSize' | 'savingsPercent'
  > | null>(null);
  const logoAbortRef = useRef<AbortController | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const patch = (p: Partial<CompanyInfoValue>) => onChange({ ...value, ...p });
  const patchTax = (p: Partial<CompanyTaxValue>) => onTaxChange({ ...taxValue, ...p });

  function pickLogoFile(file: File | undefined | null) {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      toast.error('Logo hanya menerima PNG, JPG, JPEG, atau WebP.');
      return;
    }
    // Buka cropper dulu; upload terjadi setelah pengguna menekan
    // "Gunakan Logo Ini" di modal.
    setCropFile(file);
  }

  async function uploadLogo(blob: Blob, fileName: string) {
    setCropFile(null);
    setUploadingLogo(true);
    setLogoCompress(null);
    try {
      const asFile =
        blob instanceof File ? blob : new File([blob], fileName, { type: blob.type });
      // Fase 3: kompresi logo profil D (sisi maks 512px, target ~1 MB) —
      // tetap jalan SETELAH crop (LogoCropperModal). Bila hasil kompresi
      // lebih besar dari aslinya, file asli yang dipakai.
      setLogoProgress('Mengompres logo… 0%');
      const ctrl = new AbortController();
      logoAbortRef.current = ctrl;
      const res = await compressLogo(asFile, {
        maxBytes: LOGO_MAX_BYTES,
        signal: ctrl.signal,
        onProgress: (p) => setLogoProgress(`Mengompres logo… ${p}%`),
      });
      logoAbortRef.current = null;
      setLogoProgress('');
      if (res.cancelled) {
        toast.info('Kompresi logo dibatalkan.');
        return;
      }
      if (res.inputTooLarge) {
        toast.error('Logo melebihi batas input 10 MB. Gunakan gambar yang lebih kecil.');
        return;
      }
      if (res.overLimit) {
        toast.error('Logo masih melebihi 2 MB setelah kompresi. Gunakan gambar yang lebih kecil.');
        return;
      }
      if (res.wasCompressed) {
        setLogoCompress({
          originalSize: res.originalSize,
          compressedSize: res.compressedSize,
          savingsPercent: res.savingsPercent,
        });
      }
      const upload: Blob = res.blob;
      const fd = new FormData();
      fd.append('logo', upload, fileName);
      const r = await fetch('/api/admin/office/branding', { method: 'POST', body: fd });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal mengunggah logo.');
      toast.success('Logo perusahaan diperbarui.');
      onLogoChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengunggah logo.');
    } finally {
      setUploadingLogo(false);
      setLogoProgress('');
    }
  }

  async function removeLogo() {
    if (!confirm('Hapus logo perusahaan?')) return;
    try {
      const r = await fetch('/api/admin/office/branding', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'logo' }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal menghapus logo.');
      toast.success('Logo dihapus.');
      onLogoChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menghapus logo.');
    }
  }

  /** Alamat hasil reverse geocode: isi bila alamat masih kosong. */
  function handlePlaceFound(displayName: string) {
    if (!value.address.trim()) patch({ address: displayName });
  }

  const logoUrl = organization.logoPath
    ? `/api/office/logo?orgId=${organization.id}`
    : null;
  // Q1: nilai taxIdNumber lama (bila ada dan berbeda dari npwp16) hanya
  // ditampilkan sebagai catatan — tidak bisa diubah, tidak ditulis ulang.
  const legacyTaxId =
    tax?.taxIdNumber && tax.taxIdNumber !== taxValue.npwp16
      ? tax.taxIdNumber
      : null;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* ============ Informasi Umum ============ */}
      <div className="card p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Informasi Umum Perusahaan</h2>
          <p className="mt-0.5 text-sm text-muted">
            Identitas resmi perusahaan yang ditampilkan pada profil WOORK.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nama Perusahaan / Usaha *">
            <Input
              value={value.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="Nama perusahaan"
              disabled={!canManage}
              maxLength={200}
            />
          </Field>
          <Field label="Nomor Telepon Perusahaan" optional>
            <Input
              value={value.phone}
              onChange={(e) => patch({ phone: e.target.value })}
              placeholder="+6221xxxxxxx"
              disabled={!canManage}
              inputMode="tel"
            />
            <p className="mt-1 text-[12px] text-muted">
              Opsional — boleh dikosongkan.
            </p>
          </Field>
        </div>

        {/* Fase 7 tambahan 2: field baru Bagian 2 — tepat setelah Nama Perusahaan/Usaha. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nama Brand / Merek Dagang" optional>
            <Input
              value={value.brandName}
              onChange={(e) => patch({ brandName: e.target.value })}
              placeholder="Merek dagang perusahaan"
              disabled={!canManage}
              maxLength={200}
            />
          </Field>
          <Field label="Website Perusahaan" optional>
            <Input
              value={value.website}
              onChange={(e) => patch({ website: e.target.value })}
              placeholder="https://perusahaan.com"
              disabled={!canManage}
              inputMode="url"
              maxLength={500}
            />
            <p className="mt-1 text-[12px] text-muted">
              Opsional — boleh dikosongkan. Skema ditambahkan otomatis bila tidak ditulis.
            </p>
          </Field>
        </div>
        <SocialLinksEditor
          value={value.socialLinks}
          onChange={(socialLinks) => patch({ socialLinks })}
          disabled={!canManage}
        />

        <Field label="Jenis Usaha *">
          <div className="grid gap-3 sm:grid-cols-2">
            {(['UMKM', 'BADAN_USAHA'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => patch({ businessType: t })}
                disabled={!canManage}
                aria-pressed={value.businessType === t}
                className={`rounded-card border p-4 text-left transition-colors ${
                  value.businessType === t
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
          {organization.businessType && value.businessType !== organization.businessType && (
            <p className="mt-1 text-[12px] text-amber-700 dark:text-amber-300">
              Jenis usaha berubah — dokumen yang sudah diunggah tidak dihapus, hanya disesuaikan
              daftar wajibnya.
            </p>
          )}
        </Field>

        {value.businessType === 'BADAN_USAHA' && (
          <Field label="Bentuk Badan Usaha *">
            <SmartAutocomplete
              options={entityData.options}
              value={value.entityForm}
              onChange={(v) => patch({ entityForm: v })}
              placeholder="— Pilih bentuk badan usaha —"
              searchPlaceholder="Ketik untuk mencari bentuk badan usaha…"
              loading={entityData.loading}
              error={entityData.error}
              onRetry={entityData.retry}
              disabled={!canManage}
              aria-label="Bentuk badan usaha"
            />
          </Field>
        )}

        <Field label="Industri *">
          <SmartAutocomplete
            options={industryData.options}
            value={value.industry === 'LAINNYA' ? CUSTOM_OPTION_VALUE : value.industry}
            customValue={value.customIndustryName}
            onChange={(v, prefill) => {
              if (v === CUSTOM_OPTION_VALUE) {
                patch({ industry: 'LAINNYA', customIndustryName: prefill ?? '' });
              } else {
                patch({ industry: v, customIndustryName: '' });
              }
            }}
            placeholder="Ketik untuk mencari industri…"
            searchPlaceholder="Ketik untuk mencari industri…"
            allowCustom
            loading={industryData.loading}
            error={industryData.error}
            onRetry={industryData.retry}
            disabled={!canManage}
            aria-label="Industri"
          />
          <p className="mt-1 text-[12px] text-muted">
            Coba ketik alias, mis. “KSPPS” untuk Koperasi Simpan Pinjam Syariah.
          </p>
        </Field>

        {value.industry === 'LAINNYA' && (
          <Field label="Nama Industri (Lainnya) *">
            <Input
              value={value.customIndustryName}
              onChange={(e) => patch({ customIndustryName: e.target.value })}
              placeholder="Tulis nama industri"
              disabled={!canManage}
              maxLength={200}
            />
            <p className="mt-1 text-[12px] text-muted">
              Disimpan khusus untuk perusahaan ini (tidak masuk daftar industri global).
            </p>
          </Field>
        )}

        <Field label="Email Perusahaan" optional>
          <Input
            value={value.email}
            onChange={(e) => patch({ email: e.target.value })}
            placeholder="info@perusahaan.com"
            disabled={!canManage}
            inputMode="email"
          />
          <p className="mt-1 text-[12px] text-muted">
            Kontak resmi perusahaan. Tidak harus sama dengan email Akun Master.
          </p>
        </Field>

        <Field label="Alamat Lengkap" optional>
          <textarea
            className="input min-h-[72px] resize-y"
            value={value.address}
            onChange={(e) => patch({ address: e.target.value })}
            placeholder="Nama jalan, nomor gedung/bangunan, blok/nomor unit, RT/RW"
            disabled={!canManage}
            maxLength={500}
          />
        </Field>

        <RegionPicker
          value={value.region}
          onChange={(p) => patch({ region: { ...value.region, ...p } })}
          disabled={!canManage}
        />

        <Field label="Lokasi Kantor Pusat" optional>
          <MapPicker
            latitude={value.latitude}
            longitude={value.longitude}
            onChange={(lat, lng) => patch({ latitude: lat, longitude: lng })}
            onPlaceFound={handlePlaceFound}
            disabled={!canManage}
          />
          <p className="mt-1 text-[12px] text-muted">
            Pilih sendiri titik kantor pusat di peta, atau pakai tombol “Lokasi saya” di dalam
            peta (meminta izin lokasi browser). Bila alamat masih kosong, alamat hasil peta
            akan mengisinya.
          </p>
        </Field>

        {!hideLogo && (
        <Field label="Logo Perusahaan" optional>
          <div
            className={`flex flex-wrap items-center gap-3 rounded-input border p-3 transition-colors ${
              dragOverLogo
                ? 'border-brand bg-brand-50 dark:bg-brand-900/20'
                : 'border-dashed border-line'
            }`}
            onDragOver={(e) => {
              if (!canManage) return;
              e.preventDefault();
              setDragOverLogo(true);
            }}
            onDragLeave={() => setDragOverLogo(false)}
            onDrop={(e) => {
              if (!canManage) return;
              e.preventDefault();
              setDragOverLogo(false);
              pickLogoFile(e.dataTransfer.files?.[0]);
            }}
          >
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Logo perusahaan"
                className="h-16 w-16 rounded-card border border-line bg-white object-contain p-1"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-card border border-dashed border-line text-[11px] text-muted">
                Belum ada logo
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  pickLogoFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn-secondary !py-2 !px-3 text-[13px]"
                onClick={() => logoInputRef.current?.click()}
                disabled={!canManage || uploadingLogo}
              >
                {uploadingLogo ? logoProgress || 'Mengunggah…' : logoUrl ? 'Ganti Logo' : 'Upload Logo'}
              </button>
              {logoProgress && (
                <button
                  type="button"
                  className="btn-ghost !py-2 !px-3 text-[13px] text-danger"
                  onClick={() => logoAbortRef.current?.abort()}
                >
                  Batalkan kompresi
                </button>
              )}
              {logoUrl && (
                <button
                  type="button"
                  className="btn-ghost !py-2 !px-3 text-[13px] text-danger"
                  onClick={() => void removeLogo()}
                  disabled={!canManage}
                >
                  Hapus
                </button>
              )}
            </div>
            <p className="w-full text-[12px] text-muted">
              Seret gambar ke sini atau klik Upload — lalu atur potongan logo (1:1) sebelum
              disimpan.
            </p>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            PNG, JPG, JPEG, atau WebP. Maksimal 2 MB — gambar dikompres otomatis
            (maks 512 × 512 px, target ~1 MB) setelah dipotong.
          </p>
          {logoCompress && (
            <p className="mt-1 text-[12px] text-muted">
              Logo dikompres: {formatBytes(logoCompress.originalSize)} →{' '}
              {formatBytes(logoCompress.compressedSize)} (hemat {logoCompress.savingsPercent}%)
            </p>
          )}
        </Field>
        )}
        {hideLogo && (
          <p className="text-[12px] text-muted">
            Logo dapat diunggah setelah kantor dibuat, dari tab Informasi Perusahaan.
          </p>
        )}

        {companyActions}
      </div>

      {/* ============ Informasi Pajak ============ */}
      {!hideTax && (
      <div className="card p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Informasi Pajak</h2>
          <p className="mt-0.5 text-sm text-muted">
            Semua field opsional — dapat diisi bertahap tanpa menghambat penyimpanan.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="NPWP 15 Digit (Format Lama)" optional>
            <Input
              value={taxValue.npwp15}
              onChange={(e) =>
                patchTax({ npwp15: e.target.value.replace(/[^0-9]/g, '').slice(0, 15) })
              }
              placeholder="15 digit angka"
              disabled={!canManage}
              inputMode="numeric"
              maxLength={15}
            />
          </Field>
          <Field label="NPWP 16 Digit (Format Baru)" optional>
            <Input
              value={taxValue.npwp16}
              onChange={(e) =>
                patchTax({ npwp16: e.target.value.replace(/[^0-9]/g, '').slice(0, 16) })
              }
              placeholder="16 digit angka"
              disabled={!canManage}
              inputMode="numeric"
              maxLength={16}
            />
            <p className="mt-1 text-[12px] text-muted">
              Nomor 16 digit kanonis — satu-satunya nomor pajak yang disimpan.
            </p>
          </Field>
          <Field label="Tanggal terdaftar sebagai Pengusaha Kena Pajak (PKP)" optional>
            <Input
              type="date"
              value={taxValue.taxDate}
              onChange={(e) => patchTax({ taxDate: e.target.value })}
              disabled={!canManage}
            />
            <p className="mt-1 text-[12px] text-muted">
              Tanggal perusahaan terdaftar sebagai Pengusaha Kena Pajak (PKP).
            </p>
          </Field>
          <Field label="Nama Wajib Pajak" optional>
            <Input
              value={taxValue.taxpayerName}
              onChange={(e) => patchTax({ taxpayerName: e.target.value })}
              placeholder="Nama sesuai dokumen perpajakan"
              disabled={!canManage}
              maxLength={200}
            />
          </Field>
        </div>

        <Field label="Wajib Pajak NPWP" optional>
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={taxValue.isTaxpayer}
              onClick={() => patchTax({ isTaxpayer: !taxValue.isTaxpayer })}
              disabled={!canManage}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                taxValue.isTaxpayer ? 'bg-brand' : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  taxValue.isTaxpayer ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
            <span className="text-sm text-ink">{taxValue.isTaxpayer ? 'Ya' : 'Tidak'}</span>
          </div>
        </Field>

        {legacyTaxId && (
          <p className="rounded-input border border-line bg-canvas px-3 py-2 text-[12px] text-muted">
            Catatan: tersimpan nomor identifikasi pajak lama “{legacyTaxId}” yang berbeda dari
            NPWP 16 digit di atas. Nomor lama ini tidak lagi dipakai atau ditulis ulang —
            yang berlaku adalah NPWP 16 digit.
          </p>
        )}

        {taxActions}
      </div>
      )}
      {hideTax && (
        <p className="text-[12px] text-muted">
          Informasi pajak (NPWP dan seterusnya) dilengkapi setelah kantor dibuat, dari
          tab Informasi Perusahaan.
        </p>
      )}

      {cropFile && (
        <LogoCropperModal
          file={cropFile}
          onSave={(blob, name) => void uploadLogo(blob, name)}
          onClose={() => setCropFile(null)}
        />
      )}
    </div>
  );
}
