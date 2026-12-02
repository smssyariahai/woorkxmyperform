'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input, Field, PasswordInput } from '@/components/ui/input';
import { Logo } from '@/components/ui/primitives';
import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { useAuthConfig } from '@/components/auth/useAuthConfig';
import { SmartAutocomplete, CUSTOM_OPTION_VALUE } from '@/components/ui/SmartAutocomplete';
import { useMasterData } from '@/lib/perusahaan/master-data';
import { ENTITY_FORMS } from '@/lib/perusahaan/constants';
import { apiJson } from '@/lib/calendar/client';
import { formatIDR } from '@/lib/modular';
import { computePackageTotal, type PricingCatalog } from '@/lib/pricing-client';
import {
  ConsentCheckboxes,
  allConsentsChecked,
  EMPTY_CONSENTS,
  type ConsentsValue,
} from '@/components/auth/ConsentCheckboxes';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import {
  cooperativeDocTypeLabel,
  fileLabel,
  identityDocTypeLabel,
  useRegistrationDocuments,
  RegistrationDocumentsFields,
  validateRegistrationDocuments,
  type RegistrationExistingDocument,
} from '@/components/auth/RegistrationDocumentsFields';
import { SocialLinksEditor } from '@/components/perusahaan/SocialLinksEditor';
import { RegistrationStepper } from '@/components/auth/RegistrationStepper';
import {
  MAX_BRAND_NAME_LENGTH,
  normalizeSocialLinks,
  normalizeWebsite,
  parseSocialLinksJson,
  socialLinksToJson,
  type SocialLink,
} from '@/lib/perusahaan/company-fields';

/* Tipe katalog (sesuai GET /api/public/pricing — getCatalogForRegistration).
   Satu sumber tipe: lib/pricing-client.ts (dipakai juga PricingCard +
   wizard publik). */
type Catalog = PricingCatalog;

/* ------------------------------------------------------------------ */
/* Props — dipakai /register (mode create) dan /register/resubmit      */
/* ------------------------------------------------------------------ */

export interface RegistrationSelfAssessment {
  employeeCount3mo?: number;
  neededModules?: string[];
  dataDigitized?: string;
  adminName?: string;
  adminEmail?: string;
  adminPhone?: string;
  wantsBranding?: boolean;
  docVolume?: string;
  heardFrom?: string;
  heardFromDetail?: string;
}

export interface RegistrationInitialData {
  companyName?: string;
  // Fase 7 tambahan 2: brand + website + medsos (prefill resubmit).
  brandName?: string;
  website?: string;
  socialLinksJson?: string;
  legalEntityType?: string;
  businessField?: string;
  companyAddress?: string;
  city?: string;
  companyPhone?: string;
  picName?: string;
  picPosition?: string;
  picEmail?: string;
  picPhone?: string;
  nib?: string;
  userTierId?: string;
  storageTierId?: string;
  moduleKeys?: string[];
  billingCycle?: 'MONTHLY' | 'YEARLY';
  startChoice?: 'TRIAL' | 'PAID';
  selfAssessment?: RegistrationSelfAssessment;
  npwpStatus?: 'HAS_NPWP' | 'NO_NPWP';
  npwpStatement?: string;
  identityDocType?: string;
  cooperativeDocType?: string;
  documents?: RegistrationExistingDocument[];
}

export interface RegistrationFormSuccess {
  registrationId: string;
  statusToken: string;
  status: string;
}

export interface RegistrationFormProps {
  mode: 'create' | 'resubmit';
  initialData?: RegistrationInitialData;
  /** Diperlukan untuk mode resubmit: id + token pendaftaran yang diperbaiki. */
  registrationId?: string;
  statusToken?: string;
  onSuccess?: (data: RegistrationFormSuccess) => void;
}

// Fase 2 Company Management 2.1 (Q8): pendaftaran memakai 24 kode bentuk
// badan usaha (ENTITY_FORMS) yang sama dengan /perusahaan + OfficeWizard,
// dan nilai yang DISIMPAN kini juga kode 24 itu apa adanya
// (normalizeLegalEntityType di lib/tenant/legal-entity.ts). Pemetaan
// 24 -> legacy (ENTITY_FORM_TO_LEGAL) DIHAPUS — tidak lagi diperlukan.
// Yang tersisa hanya pemetaan BALIK untuk mode resubmit: nilai legacy lama
// ('Koperasi' dsb.) dipetakan ke kode 24 setaranya; 'Lainnya' legacy tidak
// bisa dipetakan unik -> pengguna memilih ulang bentuknya.
const LEGAL_TO_ENTITY_FORM: Record<string, string> = {
  PT: 'PT',
  CV: 'CV',
  Koperasi: 'KOPERASI',
  Yayasan: 'YAYASAN',
  Firma: 'FIRMA',
  Perseorangan: 'PT_PERORANGAN',
};

/** Selesaikan nilai legalEntityType lama/baru menjadi kode 24 ('' bila tak terpeta). */
function resolveEntityForm(value: string | undefined): string {
  if (!value) return '';
  if ((ENTITY_FORMS as readonly string[]).includes(value)) return value;
  return LEGAL_TO_ENTITY_FORM[value] ?? '';
}
const HEARD_FROM_OPTIONS = ['Pencarian Google', 'Media sosial', 'Rekomendasi teman / rekan', 'Iklan', 'Acara / pameran', 'Lainnya'];

// Opsi self assessment — diekspor untuk wizard publik (satu sumber label).
export const DIGITIZED_LABELS: Record<string, string> = {
  ALL: 'Sudah semua',
  PARTIAL: 'Sebagian',
  NONE: 'Belum sama sekali',
};

export const VOLUME_LABELS: Record<string, string> = {
  LOW: 'Sedikit',
  MEDIUM: 'Sedang',
  HIGH: 'Banyak',
};

export { HEARD_FROM_OPTIONS };

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="text-right font-medium text-ink break-words">{value}</span>
    </p>
  );
}

function ReviewSection({ title, onEdit, children }: { title: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <div className="rounded-input border border-line p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[14px] font-bold text-ink">{title}</h3>
        <button type="button" onClick={onEdit} className="text-[13px] font-semibold text-brand hover:underline">
          Ubah
        </button>
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

const STEPS = ['Perusahaan & Paket', 'Self Assessment', 'Dokumen', 'Review'];

export function RegistrationForm({ mode, initialData, registrationId, statusToken, onSuccess }: RegistrationFormProps) {
  const authCfg = useAuthConfig();
  const turnstileSiteKey = authCfg?.turnstileSiteKey ?? null;

  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [step, setStep] = useState(1);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Fase 6: tiga persetujuan terpisah (menggantikan 1 checkbox umum).
  const [consents, setConsents] = useState<ConsentsValue>(EMPTY_CONSENTS);
  // Fase 7: kunci idempotency submit — dibuat SEKALI saat form mount;
  // submit ganda (klik ganda) memakai kunci yang sama sehingga server
  // mengembalikan pendaftaran yang sudah ada, bukan membuat yang kedua.
  // Form berpindah ke layar sukses setelah submit berhasil, jadi kunci
  // ini tidak pernah dipakai untuk pendaftaran lain.
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  const sa = initialData?.selfAssessment;

  /* ---- Langkah 1 ---- */
  const [companyName, setCompanyName] = useState(initialData?.companyName ?? '');
  // Fase 7 tambahan 2: brand + website + medsos (semua opsional).
  const [brandName, setBrandName] = useState(initialData?.brandName ?? '');
  const [website, setWebsite] = useState(initialData?.website ?? '');
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>(() =>
    parseSocialLinksJson(initialData?.socialLinksJson ?? null),
  );
  // Bentuk badan usaha = kode 24 (Fase 2, Q8): nilai yang dipilih di
  // combobox LANGSUNG menjadi legalEntityType yang dikirim ke server
  // (tanpa pemetaan legacy). Nilai lama dari mode resubmit diselesaikan
  // dulu ke kode 24 ('' bila tak terpeta -> pilih ulang).
  const [entityForm, setEntityForm] = useState(
    resolveEntityForm(initialData?.legalEntityType ?? 'PT'),
  );
  const [legalEntityType, setLegalEntityType] = useState(
    resolveEntityForm(initialData?.legalEntityType ?? 'PT'),
  );
  const [businessField, setBusinessField] = useState(initialData?.businessField ?? '');
  // Master data via API publik (fallback konstanta bila endpoint belum ada).
  const industryData = useMasterData('industries');
  const entityData = useMasterData('entity-types');
  // businessField menyimpan TEKS LABEL industri (bukan code) agar tampilan
  // admin/verifikasi tidak berubah — opsi memakai label sebagai value.
  const industryLabelOptions = useMemo(
    () => industryData.options.map((o) => ({ ...o, value: o.label })),
    [industryData.options],
  );
  const businessFieldKnown = industryLabelOptions.some((o) => o.value === businessField);
  const [companyAddress, setCompanyAddress] = useState(initialData?.companyAddress ?? '');
  const [city, setCity] = useState(initialData?.city ?? '');
  const [companyPhone, setCompanyPhone] = useState((initialData?.companyPhone ?? '').replace(/\D/g, ''));
  const [picName, setPicName] = useState(initialData?.picName ?? '');
  const [picPosition, setPicPosition] = useState(initialData?.picPosition ?? '');
  const [picEmail, setPicEmail] = useState(initialData?.picEmail ?? '');
  const [picPhone, setPicPhone] = useState((initialData?.picPhone ?? '').replace(/\D/g, ''));
  const [nib, setNib] = useState(initialData?.nib ?? '');
  const [userTierId, setUserTierId] = useState(initialData?.userTierId ?? '');
  const [storageTierId, setStorageTierId] = useState(initialData?.storageTierId ?? '');
  const [moduleKeys, setModuleKeys] = useState<string[]>(initialData?.moduleKeys ?? []);
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>(initialData?.billingCycle ?? 'MONTHLY');
  const [startChoice, setStartChoice] = useState<'TRIAL' | 'PAID'>(initialData?.startChoice ?? 'TRIAL');

  /* ---- Langkah 2 ---- */
  const [employeeCount3mo, setEmployeeCount3mo] = useState(
    sa?.employeeCount3mo !== undefined && sa?.employeeCount3mo !== null ? String(sa.employeeCount3mo) : '',
  );
  const [neededModules, setNeededModules] = useState<string[]>(sa?.neededModules ?? []);
  const [dataDigitized, setDataDigitized] = useState(sa?.dataDigitized ?? '');
  const [adminName, setAdminName] = useState(sa?.adminName ?? '');
  const [adminEmail, setAdminEmail] = useState(sa?.adminEmail ?? '');
  const [adminPhone, setAdminPhone] = useState(sa?.adminPhone ?? '');
  const [wantsBranding, setWantsBranding] = useState<'YA' | 'TIDAK' | ''>(
    sa?.wantsBranding === true ? 'YA' : sa?.wantsBranding === false ? 'TIDAK' : '',
  );
  const [docVolume, setDocVolume] = useState(sa?.docVolume ?? '');
  const [heardFrom, setHeardFrom] = useState(sa?.heardFrom ?? '');
  const [heardFromDetail, setHeardFromDetail] = useState(sa?.heardFromDetail ?? '');
  // Fase 6 (Q9): kata sandi Akun Master — OPSIONAL di /register (bila
  // diisi, admin pertama bisa langsung masuk setelah disetujui; bila
  // kosong, tetap jalur OAuth/lupa-password seperti sebelumnya).
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');

  /* ---- Langkah 3 ---- */
  // Bidang dokumen hidup di komponen bersama (dipakai juga wizard publik).
  const docs = useRegistrationDocuments({
    identityDocType: initialData?.identityDocType ?? 'NIB',
    npwpStatus: initialData?.npwpStatus ?? 'HAS_NPWP',
    npwpStatement: initialData?.npwpStatement ?? '',
    cooperativeDocType: initialData?.cooperativeDocType ?? 'SK_KOPERASI',
  });
  const processingFiles = docs.processingFiles;

  useEffect(() => {
    apiJson<Catalog>('/api/public/pricing')
      .then(setCatalog)
      .catch((e: any) => setCatalogError(e?.message || 'Gagal memuat katalog paket.'));
  }, []);

  /* Trial dimatikan Master (Pengaturan Sistem) → pendaftaran langsung
     berlangganan; pilihan trial tidak ditawarkan. */
  const trialEnabled = catalog?.settings.trialEnabled ?? true;
  useEffect(() => {
    if (catalog && catalog.settings.trialEnabled === false) setStartChoice('PAID');
  }, [catalog]);

  const selectedUserTier = useMemo(
    () => catalog?.userTiers.find((t) => t.id === userTierId) ?? null,
    [catalog, userTierId],
  );
  const selectedStorageTier = useMemo(
    () => catalog?.storageTiers.find((t) => t.id === storageTierId) ?? null,
    [catalog, storageTierId],
  );

  /* Storage yang tersedia: hanya opsi capacityGb >= minimum tier pengguna.
     Tier kapasitas null (di atas 2 TB) selalu memenuhi minimum. */
  const storageOptions = useMemo(() => {
    if (!catalog) return [];
    const min = selectedUserTier?.minStorageGb ?? 0;
    return catalog.storageTiers.map((t) => ({
      tier: t,
      disabled: t.capacityGb !== null && t.capacityGb < min,
    }));
  }, [catalog, selectedUserTier]);

  /* Ringkasan harga live (dasar + PPN + total) per siklus yang dipilih.
     Satu sumber hitung: lib/pricing-client.ts (dipakai juga PricingCard +
     wizard publik). */
  const priceSummary = useMemo(() => {
    if (!catalog) return null;
    return computePackageTotal(catalog, {
      userTierId,
      storageTierId,
      moduleKeys,
      billingCycle,
    });
  }, [catalog, userTierId, storageTierId, moduleKeys, billingCycle]);

  function toggle(list: string[], key: string, set: (v: string[]) => void) {
    set(list.includes(key) ? list.filter((x) => x !== key) : [...list, key]);
  }

  function validateStep1(): boolean {
    const e: Record<string, string> = {};
    if (!companyName.trim()) e.companyName = 'Nama perusahaan wajib diisi.';
    // Fase 7 tambahan 2: brand + website + medsos opsional — bila diisi
    // harus valid.
    if (brandName.trim().length > MAX_BRAND_NAME_LENGTH) e.brandName = 'Nama Brand / Merek Dagang terlalu panjang (maks 200 karakter).';
    try {
      normalizeWebsite(website);
    } catch (err) {
      e.website = err instanceof Error ? err.message : 'Alamat website tidak valid.';
    }
    try {
      normalizeSocialLinks(socialLinks);
    } catch (err) {
      e.socialLinks = err instanceof Error ? err.message : 'Data media sosial tidak valid.';
    }
    if (!businessField.trim()) e.businessField = 'Bidang usaha wajib diisi.';
    if (!companyAddress.trim()) e.companyAddress = 'Alamat perusahaan wajib diisi.';
    if (!city.trim()) e.city = 'Kota wajib diisi.';
    if (!companyPhone.trim()) e.companyPhone = 'Telepon perusahaan wajib diisi.';
    else if (!/^\d{8,15}$/.test(companyPhone.trim())) e.companyPhone = 'Telepon perusahaan hanya boleh berisi angka (8–15 digit).';
    if (!picName.trim()) e.picName = 'Nama penanggung jawab wajib diisi.';
    if (!picPosition.trim()) e.picPosition = 'Jabatan penanggung jawab wajib diisi.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(picEmail.trim())) e.picEmail = 'Email penanggung jawab tidak valid.';
    if (!picPhone.trim()) e.picPhone = 'Telepon penanggung jawab wajib diisi.';
    else if (!/^\d{8,15}$/.test(picPhone.trim())) e.picPhone = 'Telepon penanggung jawab hanya boleh berisi angka (8–15 digit).';
    if (!userTierId) e.userTierId = 'Pilih batas jumlah pengguna.';
    if (!storageTierId) e.storageTierId = 'Pilih batas storage.';
    if (selectedUserTier && selectedStorageTier && selectedStorageTier.capacityGb !== null && selectedStorageTier.capacityGb < selectedUserTier.minStorageGb) {
      e.storageTierId = `Storage minimum untuk tier ini adalah ${selectedUserTier.minStorageGb} GB.`;
    }
    if (startChoice === 'PAID' && moduleKeys.length === 0) e.moduleKeys = 'Berlangganan berbayar wajib memilih minimal 1 modul berbayar.';
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateStep2(): boolean {
    const e: Record<string, string> = {};
    const n = Number(employeeCount3mo);
    if (!employeeCount3mo || !Number.isFinite(n) || n < 1) e.employeeCount3mo = 'Isi perkiraan jumlah pengguna (minimal 1).';
    if (!dataDigitized) e.dataDigitized = 'Pilih status digitalisasi data.';
    if (!adminName.trim()) e.adminName = 'Nama calon Administrator wajib diisi.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) e.adminEmail = 'Email calon Administrator tidak valid.';
    if (!adminPhone.trim()) e.adminPhone = 'Telepon calon Administrator wajib diisi.';
    // Fase 6 (Q9): kata sandi opsional — bila salah satu diisi, keduanya
    // wajib cocok dan minimal 8 karakter.
    if (adminPassword || adminPasswordConfirm) {
      if (adminPassword.length < 8) e.adminPassword = 'Kata sandi minimal 8 karakter.';
      else if (adminPassword !== adminPasswordConfirm) e.adminPasswordConfirm = 'Konfirmasi kata sandi tidak cocok.';
    }
    if (!wantsBranding) e.wantsBranding = 'Pilih Ya atau Tidak.';
    if (!docVolume) e.docVolume = 'Pilih perkiraan volume dokumen.';
    if (!heardFrom) e.heardFrom = 'Pilih dari mana Anda mengenal WOORK.';
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateStep3(): boolean {
    const e = validateRegistrationDocuments(docs, legalEntityType === 'KOPERASI');
    const merged = { ...e, ...docs.docErrors };
    setFieldErrors(merged);
    return Object.keys(merged).length === 0;
  }

  function goToStep(n: 1 | 2 | 3 | 4) {
    setStep(n);
    // Isian berubah setelah review → persetujuan harus dicentang ulang.
    setConsents(EMPTY_CONSENTS);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function nextStep() {
    setServerError('');
    if (step === 1 && !validateStep1()) return;
    if (step === 2 && !validateStep2()) return;
    if (step === 3 && !validateStep3()) return;
    setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function onSubmit() {
    setServerError('');
    if (!validateStep3()) return;
    if (!allConsentsChecked(consents)) {
      setServerError('Mohon centang ketiga persetujuan (Syarat & Ketentuan, Kebijakan Privasi, dan paket) sebelum mengirim pendaftaran.');
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setServerError('Mohon selesaikan verifikasi keamanan terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    try {
      const selfAssessment = {
        employeeCount3mo: Number(employeeCount3mo),
        neededModules,
        dataDigitized,
        adminName: adminName.trim(),
        adminEmail: adminEmail.trim(),
        adminPhone: adminPhone.trim(),
        wantsBranding: wantsBranding === 'YA',
        docVolume,
        heardFrom,
        heardFromDetail: heardFromDetail.trim(),
      };
      const fd = new FormData();
      fd.append('companyName', companyName.trim());
      // Fase 7 tambahan 2: brand + website + medsos (opsional).
      if (brandName.trim()) fd.append('brandName', brandName.trim());
      const normalizedWebsite = normalizeWebsite(website);
      if (normalizedWebsite) fd.append('website', normalizedWebsite);
      const socialJson = socialLinksToJson(socialLinks);
      if (socialJson) fd.append('socialLinks', socialJson);
      fd.append('legalEntityType', legalEntityType);
      fd.append('businessField', businessField.trim());
      fd.append('companyAddress', companyAddress.trim());
      fd.append('city', city.trim());
      fd.append('companyPhone', companyPhone.trim());
      fd.append('picName', picName.trim());
      fd.append('picPosition', picPosition.trim());
      fd.append('picEmail', picEmail.trim());
      fd.append('picPhone', picPhone.trim());
      if (nib.trim()) fd.append('nib', nib.trim());
      fd.append('userTierId', userTierId);
      fd.append('storageTierId', storageTierId);
      fd.append('moduleKeys', JSON.stringify(moduleKeys));
      fd.append('billingCycle', billingCycle);
      fd.append('startChoice', startChoice);
      fd.append('npwpStatus', docs.npwpStatus);
      if (docs.npwpStatus === 'NO_NPWP') fd.append('npwpStatement', docs.npwpStatement.trim());
      fd.append('selfAssessment', JSON.stringify(selfAssessment));
      fd.append('identityDocType', docs.identityDocType);
      if (legalEntityType === 'KOPERASI') fd.append('cooperativeDocType', docs.cooperativeDocType);
      if (turnstileToken) fd.append('turnstileToken', turnstileToken);
      // Fase 6: kata sandi Akun Master (opsional — hanya bila diisi) +
      // tiga persetujuan terpisah (wajib, sudah dicek di atas).
      if (adminPassword) fd.append('adminPassword', adminPassword);
      fd.append('consents', JSON.stringify({ terms: true, privacy: true, package: true }));
      if (docs.identityDoc) fd.append('identityDoc', docs.identityDoc);
      if (docs.ktpDoc) fd.append('ktpDoc', docs.ktpDoc);
      if (docs.npwpDoc) fd.append('npwpDoc', docs.npwpDoc);
      if (docs.cooperativeDoc) fd.append('cooperativeDoc', docs.cooperativeDoc);
      for (const f of docs.supportingDocs) fd.append('supportingDocs', f);
      if (mode === 'create') {
        // Fase 7: kunci idempotency (hanya create — resubmit memakai
        // pendaftaran yang sudah ada, bukan membuat yang baru).
        fd.append('idempotencyKey', idempotencyKeyRef.current);
        const data = await apiJson<{ registrationId: string; statusToken: string; status: string }>(
          '/api/public/registrations',
          { method: 'POST', body: fd },
        );
        onSuccess?.(data);
      } else {
        const data = await apiJson<{ id: string; status: string }>(
          `/api/public/registrations/${encodeURIComponent(registrationId ?? '')}/resubmit?token=${encodeURIComponent(statusToken ?? '')}`,
          { method: 'POST', body: fd },
        );
        onSuccess?.({ registrationId: data.id, statusToken: statusToken ?? '', status: data.status });
      }
    } catch (err: any) {
      setServerError(err?.message || 'Pendaftaran gagal dikirim. Silakan coba lagi.');
      setSubmitting(false);
    }
  }

  const cycleLabel = billingCycle === 'YEARLY' ? 'per tahun' : 'per bulan';

  return (
    <div>
      <div className="mb-5 hidden lg:block">
        <Logo />
      </div>
      {mode === 'create' ? (
        <>
          <h1 className="text-[24px] font-bold text-ink">Daftarkan Perusahaan Anda</h1>
          <p className="mt-1 text-sm text-muted">
            Isi formulir, jawab self assessment, unggah dokumen, lalu periksa kembali sebelum dikirim — Master akan memverifikasi pendaftaran Anda.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-[24px] font-bold text-ink">Perbaiki Pendaftaran</h1>
          <p className="mt-1 text-sm text-muted">
            Master meminta perbaikan pada pendaftaran Anda. Perbaiki data di bawah ini, lalu kirim ulang — pendaftaran kembali menunggu verifikasi.
          </p>
        </>
      )}

      {/* Indikator langkah */}
      <div className="mt-6">
        <RegistrationStepper steps={STEPS} currentStep={step} />
      </div>

      {catalogError && (
        <div className="mt-6 rounded-input border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-danger" role="alert">
          {catalogError}
        </div>
      )}
      {serverError && (
        <div className="mt-6 rounded-input border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-danger" role="alert">
          {serverError}
        </div>
      )}

      {/* ======================= LANGKAH 1 ======================= */}
      {step === 1 && (
        <div className="mt-6 space-y-3">
          <h2 className="text-[16px] font-bold text-ink">Perusahaan &amp; Paket</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Nama perusahaan" error={fieldErrors.companyName}>
              <Input placeholder="PT Maju Bersama" autoComplete="organization" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            </Field>
            <Field label="Bentuk badan usaha" error={fieldErrors.legalEntityType}>
              <SmartAutocomplete
                options={entityData.options}
                value={entityForm}
                onChange={(v) => {
                  setEntityForm(v);
                  if (v) setLegalEntityType(v);
                }}
                placeholder="— Pilih bentuk badan usaha —"
                searchPlaceholder="Ketik untuk mencari bentuk badan usaha…"
                loading={entityData.loading}
                error={entityData.error}
                onRetry={entityData.retry}
                aria-label="Bentuk badan usaha"
              />
            </Field>
          </div>
          {/* Fase 7 tambahan 2: field baru Bagian 2 — tepat setelah Nama Perusahaan/Usaha. */}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Nama Brand / Merek Dagang" optional error={fieldErrors.brandName}>
              <Input placeholder="Merek dagang perusahaan" value={brandName} onChange={(e) => setBrandName(e.target.value)} maxLength={200} />
            </Field>
            <Field label="Website Perusahaan" optional error={fieldErrors.website}>
              <Input placeholder="https://perusahaan.com" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={500} />
            </Field>
          </div>
          <SocialLinksEditor value={socialLinks} onChange={setSocialLinks} error={fieldErrors.socialLinks} />
          <Field label="Bidang usaha" error={fieldErrors.businessField}>
            <SmartAutocomplete
              options={industryLabelOptions}
              value={businessFieldKnown ? businessField : businessField ? CUSTOM_OPTION_VALUE : ''}
              customValue={businessField}
              onChange={(v, prefill) => {
                if (v === CUSTOM_OPTION_VALUE) setBusinessField(prefill ?? businessField);
                else setBusinessField(v);
              }}
              placeholder="Contoh: Perdagangan, Koperasi Simpan Pinjam, Jasa"
              searchPlaceholder="Ketik untuk mencari bidang usaha…"
              allowCustom
              loading={industryData.loading}
              error={industryData.error}
              onRetry={industryData.retry}
              aria-label="Bidang usaha"
            />
          </Field>
          <Field label="Alamat perusahaan" error={fieldErrors.companyAddress}>
            <textarea className="input min-h-[56px] resize-y" placeholder="Jalan, nomor, kelurahan, kecamatan" value={companyAddress} onChange={(e) => setCompanyAddress(e.target.value)} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Kota" error={fieldErrors.city}>
              <Input placeholder="Jakarta" autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} />
            </Field>
            <Field label="Telepon perusahaan" error={fieldErrors.companyPhone}>
              <Input placeholder="021xxxxxxx / 62812xxxxxxx" autoComplete="tel" inputMode="numeric" value={companyPhone} onChange={(e) => setCompanyPhone(e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Nama penanggung jawab (PIC)" error={fieldErrors.picName}>
              <Input placeholder="Budi Santoso" autoComplete="name" value={picName} onChange={(e) => setPicName(e.target.value)} />
            </Field>
            <Field label="Jabatan PIC" error={fieldErrors.picPosition}>
              <Input placeholder="Direktur / Manager" value={picPosition} onChange={(e) => setPicPosition(e.target.value)} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Email PIC" error={fieldErrors.picEmail}>
              <Input type="email" placeholder="nama@perusahaan.com" autoComplete="email" value={picEmail} onChange={(e) => setPicEmail(e.target.value)} />
            </Field>
            <Field label="Telepon PIC (WhatsApp)" error={fieldErrors.picPhone}>
              <Input placeholder="62812xxxxxxx" autoComplete="tel" inputMode="numeric" value={picPhone} onChange={(e) => setPicPhone(e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <Field label="NIB / identitas badan usaha" optional error={fieldErrors.nib}>
            <Input placeholder="Nomor Induk Berusaha" value={nib} onChange={(e) => setNib(e.target.value)} />
            <p className="mt-1 text-[12px] text-muted">NIB dipakai untuk hak Trial 1x — satu perusahaan hanya berhak trial satu kali.</p>
          </Field>

          <div className="rounded-input border border-line p-4 space-y-3">
            <h3 className="text-[14px] font-bold text-ink">Pilih paket</h3>
            <Field label="Batas jumlah pengguna" error={fieldErrors.userTierId}>
              <select
                className="input"
                value={userTierId}
                onChange={(e) => { setUserTierId(e.target.value); setStorageTierId(''); }}
                disabled={!catalog}
              >
                <option value="">{catalog ? '— Pilih tier pengguna —' : 'Memuat katalog…'}</option>
                {catalog?.userTiers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.monthlyPrice !== null ? ` — ${formatIDR(t.monthlyPrice)}/bln` : ' — Harga khusus'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Batas storage" error={fieldErrors.storageTierId}>
              <select className="input" value={storageTierId} onChange={(e) => setStorageTierId(e.target.value)} disabled={!catalog || !userTierId}>
                <option value="">{!userTierId ? 'Pilih tier pengguna dulu' : '— Pilih tier storage —'}</option>
                {storageOptions.map(({ tier, disabled }) => (
                  <option key={tier.id} value={tier.id} disabled={disabled}>
                    {tier.name}{tier.monthlyPrice !== null ? ` — ${formatIDR(tier.monthlyPrice)}/bln` : ' — Harga khusus'}
                    {disabled ? ' (di bawah minimum tier pengguna)' : ''}
                  </option>
                ))}
              </select>
              {selectedUserTier && (
                <p className="mt-1 text-[12px] text-muted">
                  Storage minimum untuk tier {selectedUserTier.name} adalah {selectedUserTier.minStorageGb} GB.
                </p>
              )}
            </Field>
            <Field label="Modul yang ingin dipakai" error={fieldErrors.moduleKeys}>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                {catalog?.modules.map((m) => (
                  <label key={m.moduleKey} className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded accent-[#087BFF]"
                      checked={moduleKeys.includes(m.moduleKey)}
                      onChange={() => toggle(moduleKeys, m.moduleKey, setModuleKeys)}
                    />
                    <span>
                      <span className="font-semibold">{m.name}</span>
                      <span className="text-muted"> — {formatIDR(m.monthlyPrice)}/bln</span>
                    </span>
                  </label>
                ))}
                {!catalog && <p className="text-[13px] text-muted">Memuat modul…</p>}
              </div>
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Siklus pembayaran">
                <div className="flex gap-2">
                  {(['MONTHLY', 'YEARLY'] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setBillingCycle(c)}
                      className={
                        'flex-1 rounded-input border px-3 py-2.5 text-[13px] font-semibold transition-colors ' +
                        (billingCycle === c ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:text-ink')
                      }
                    >
                      {c === 'MONTHLY' ? 'Bulanan' : 'Tahunan (hemat 2 bulan)'}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Mulai dengan">
                {trialEnabled ? (
                  <div className="flex gap-2">
                    {(['TRIAL', 'PAID'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setStartChoice(c)}
                        className={
                          'flex-1 rounded-input border px-3 py-2.5 text-[13px] font-semibold transition-colors ' +
                          (startChoice === c ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:text-ink')
                        }
                      >
                        {c === 'TRIAL' ? 'Trial 30 hari' : 'Langsung berlangganan'}
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="rounded-input border border-line bg-canvas px-3 py-2.5 text-[13px] font-semibold text-ink">
                      Langsung berlangganan
                    </div>
                    <p className="mt-1 text-[12px] text-muted">
                      Trial sedang dinonaktifkan oleh Administrator Pusat.
                    </p>
                  </>
                )}
              </Field>
            </div>

            {/* Ringkasan harga live */}
            {priceSummary && (selectedUserTier || selectedStorageTier || moduleKeys.length > 0) && (
              <div className="rounded-input bg-canvas px-4 py-3 text-[13px]">
                <p className="font-bold text-ink">Ringkasan harga {cycleLabel}</p>
                {priceSummary.items.map((it) => (
                  <p key={it.label} className="mt-1 flex justify-between text-muted">
                    <span>{it.label}</span>
                    <span>{it.amount === null ? 'Harga khusus' : formatIDR(it.amount)}</span>
                  </p>
                ))}
                {priceSummary.custom ? (
                  <p className="mt-2 font-semibold text-ink">Harga khusus (hubungi Master) — total akan dinegosiasikan.</p>
                ) : (
                  <>
                    <p className="mt-1 flex justify-between text-muted">
                      <span>PPN ({catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}%)</span>
                      <span>{formatIDR(priceSummary.ppn)}</span>
                    </p>
                    <p className="mt-2 flex justify-between border-t border-line pt-2 font-bold text-ink">
                      <span>Total {cycleLabel}</span>
                      <span>{formatIDR(priceSummary.total)}</span>
                    </p>
                    {startChoice === 'TRIAL' && (
                      <p className="mt-1 text-muted">Gratis selama 30 hari trial — tagihan pertama diterbitkan saat Anda memilih berlangganan berbayar.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================= LANGKAH 2 ======================= */}
      {step === 2 && (
        <div className="mt-6 space-y-3">
          <h2 className="text-[16px] font-bold text-ink">Self Assessment</h2>
          <p className="text-[13px] text-muted">Jawaban Anda membantu Master memahami kebutuhan perusahaan dan mempercepat verifikasi.</p>
          <Field label="1. Berapa karyawan yang akan memakai WOORK dalam 3 bulan pertama?" error={fieldErrors.employeeCount3mo}>
            <Input type="number" min={1} placeholder="Contoh: 25" value={employeeCount3mo} onChange={(e) => setEmployeeCount3mo(e.target.value)} />
          </Field>
          <Field label="2. Modul apa yang paling dibutuhkan? (boleh pilih lebih dari satu)">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {catalog?.modules.map((m) => (
                <label key={m.moduleKey} className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded accent-[#087BFF]"
                    checked={neededModules.includes(m.moduleKey)}
                    onChange={() => toggle(neededModules, m.moduleKey, setNeededModules)}
                  />
                  <span className="font-semibold">{m.name}</span>
                </label>
              ))}
              {!catalog && <p className="text-[13px] text-muted">Memuat modul…</p>}
            </div>
          </Field>
          <Field label="3. Apakah data karyawan / anggota sudah terdigitalisasi?" error={fieldErrors.dataDigitized}>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {[
                { value: 'ALL', label: 'Sudah semua' },
                { value: 'PARTIAL', label: 'Sebagian' },
                { value: 'NONE', label: 'Belum sama sekali' },
              ].map((o) => (
                <label key={o.value} className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer">
                  <input type="radio" name="dataDigitized" className="h-4 w-4 accent-[#087BFF]" checked={dataDigitized === o.value} onChange={() => setDataDigitized(o.value)} />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
          </Field>
          <div className="rounded-input border border-line p-4 space-y-3">
            <p className="text-[14px] font-bold text-ink">4. Siapa yang akan menjadi Administrator perusahaan?</p>
            <p className="text-[12px] text-muted">Orang ini menjadi Administrator pertama bila pendaftaran disetujui. Bila kata sandi diisi di bawah, ia bisa langsung masuk dengan email + kata sandi itu; bila dikosongkan, kata sandi diatur lewat lupa-password.</p>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Nama Administrator" error={fieldErrors.adminName}>
                <Input placeholder="Nama lengkap" value={adminName} onChange={(e) => setAdminName(e.target.value)} />
              </Field>
              <Field label="Email Administrator" error={fieldErrors.adminEmail}>
                <Input type="email" placeholder="admin@perusahaan.com" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
              </Field>
            </div>
            <Field label="Telepon Administrator" error={fieldErrors.adminPhone}>
              <Input placeholder="62812xxxxxxx" value={adminPhone} onChange={(e) => setAdminPhone(e.target.value)} />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Kata sandi Administrator" optional error={fieldErrors.adminPassword}>
                <PasswordInput placeholder="Minimal 8 karakter (opsional)" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} autoComplete="new-password" />
                <PasswordStrength password={adminPassword} />
              </Field>
              <Field label="Konfirmasi kata sandi" optional error={fieldErrors.adminPasswordConfirm}>
                <PasswordInput placeholder="Ulangi kata sandi" value={adminPasswordConfirm} onChange={(e) => setAdminPasswordConfirm(e.target.value)} autoComplete="new-password" />
              </Field>
            </div>
          </div>
          <Field label="5. Apakah perusahaan ingin memakai logo dan warna sendiri sejak awal?" error={fieldErrors.wantsBranding}>
            <div className="flex gap-2">
              {(['YA', 'TIDAK'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setWantsBranding(v)}
                  className={
                    'flex-1 rounded-input border px-3 py-2.5 text-[13px] font-semibold transition-colors ' +
                    (wantsBranding === v ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:text-ink')
                  }
                >
                  {v === 'YA' ? 'Ya' : 'Tidak'}
                </button>
              ))}
            </div>
          </Field>
          <Field label="6. Perkiraan dokumen yang diunggah per bulan" error={fieldErrors.docVolume}>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {[
                { value: 'LOW', label: 'Sedikit' },
                { value: 'MEDIUM', label: 'Sedang' },
                { value: 'HIGH', label: 'Banyak' },
              ].map((o) => (
                <label key={o.value} className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer">
                  <input type="radio" name="docVolume" className="h-4 w-4 accent-[#087BFF]" checked={docVolume === o.value} onChange={() => setDocVolume(o.value)} />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label="7. Dari mana Anda mengenal WOORK?" error={fieldErrors.heardFrom}>
            <select className="input" value={heardFrom} onChange={(e) => setHeardFrom(e.target.value)}>
              <option value="">— Pilih —</option>
              {HEARD_FROM_OPTIONS.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
            <Input
              className="mt-2"
              placeholder="Keterangan tambahan (opsional)"
              value={heardFromDetail}
              onChange={(e) => setHeardFromDetail(e.target.value)}
            />
          </Field>
        </div>
      )}

      {/* ======================= LANGKAH 3 ======================= */}
      {step === 3 && (
        <RegistrationDocumentsFields
          docs={docs}
          errors={{ ...fieldErrors, ...docs.docErrors }}
          isCooperative={legalEntityType === 'KOPERASI'}
          existingDocuments={initialData?.documents}
          showResubmitNote={mode === 'resubmit'}
        />
      )}

      {/* ======================= LANGKAH 4 ======================= */}
      {step === 4 && (
        <div className="mt-6 space-y-3">
          <h2 className="text-[16px] font-bold text-ink">Review Pendaftaran</h2>
          <p className="text-[13px] text-muted">Periksa kembali semua isian Anda sebelum dikirim. Klik Ubah untuk memperbaiki bagian terkait.</p>

          <ReviewSection title="Perusahaan & Paket" onEdit={() => goToStep(1)}>
            <ReviewRow label="Nama perusahaan" value={companyName} />
            <ReviewRow label="Nama Brand / Merek Dagang" value={brandName || '—'} />
            <ReviewRow label="Website Perusahaan" value={website || '—'} />
            <ReviewRow
              label="Media sosial"
              value={
                socialLinks.length > 0
                  ? socialLinks.map((s) => `${s.platform}: ${s.url}`).join(' | ')
                  : '—'
              }
            />
            <ReviewRow label="Bentuk badan usaha" value={legalEntityType} />
            <ReviewRow label="Bidang usaha" value={businessField} />
            <ReviewRow label="Alamat perusahaan" value={companyAddress} />
            <ReviewRow label="Kota" value={city} />
            <ReviewRow label="Telepon perusahaan" value={companyPhone} />
            <ReviewRow label="Penanggung jawab" value={`${picName} — ${picPosition}`} />
            <ReviewRow label="Email PIC" value={picEmail} />
            <ReviewRow label="Telepon PIC (WhatsApp)" value={picPhone} />
            <ReviewRow label="NIB" value={nib.trim() || '—'} />
            <ReviewRow label="Batas pengguna" value={selectedUserTier?.name ?? '—'} />
            <ReviewRow label="Batas storage" value={selectedStorageTier?.name ?? '—'} />
            <ReviewRow label="Modul" value={moduleKeys.length > 0 ? moduleKeys.map((k) => catalog?.modules.find((m) => m.moduleKey === k)?.name ?? k).join(', ') : '—'} />
            <ReviewRow label="Siklus pembayaran" value={billingCycle === 'YEARLY' ? 'Tahunan (hemat 2 bulan)' : 'Bulanan'} />
            <ReviewRow label="Mulai dengan" value={startChoice === 'TRIAL' ? 'Trial 30 hari' : 'Langsung berlangganan'} />
            {priceSummary && (selectedUserTier || selectedStorageTier || moduleKeys.length > 0) && (
              <div className="mt-2 rounded-input bg-canvas px-3 py-2 text-[13px]">
                {priceSummary.custom ? (
                  <p className="font-semibold text-ink">Harga khusus (hubungi Master) — total akan dinegosiasikan.</p>
                ) : (
                  <>
                    {priceSummary.items.map((it) => (
                      <p key={it.label} className="mt-1 flex justify-between text-muted">
                        <span>{it.label}</span>
                        <span>{it.amount === null ? 'Harga khusus' : formatIDR(it.amount)}</span>
                      </p>
                    ))}
                    <p className="mt-1 flex justify-between text-muted">
                      <span>PPN ({catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}%)</span>
                      <span>{formatIDR(priceSummary.ppn)}</span>
                    </p>
                    <p className="mt-1 flex justify-between border-t border-line pt-1 font-bold text-ink">
                      <span>Total {cycleLabel}</span>
                      <span>{formatIDR(priceSummary.total)}</span>
                    </p>
                  </>
                )}
              </div>
            )}
          </ReviewSection>

          <ReviewSection title="Self Assessment" onEdit={() => goToStep(2)}>
            <ReviewRow label="Karyawan 3 bulan pertama" value={employeeCount3mo ? `${employeeCount3mo} orang` : '—'} />
            <ReviewRow label="Modul paling dibutuhkan" value={neededModules.length > 0 ? neededModules.map((k) => catalog?.modules.find((m) => m.moduleKey === k)?.name ?? k).join(', ') : '—'} />
            <ReviewRow label="Data sudah terdigitalisasi" value={DIGITIZED_LABELS[dataDigitized] ?? '—'} />
            <ReviewRow label="Administrator" value={`${adminName} — ${adminEmail}`} />
            <ReviewRow label="Telepon Administrator" value={adminPhone} />
            <ReviewRow label="Logo & warna sendiri" value={wantsBranding === 'YA' ? 'Ya' : wantsBranding === 'TIDAK' ? 'Tidak' : '—'} />
            <ReviewRow label="Volume dokumen / bulan" value={VOLUME_LABELS[docVolume] ?? '—'} />
            <ReviewRow label="Mengenal WOORK dari" value={heardFromDetail.trim() ? `${heardFrom} — ${heardFromDetail.trim()}` : heardFrom || '—'} />
          </ReviewSection>

          <ReviewSection title="Dokumen Verifikasi" onEdit={() => goToStep(3)}>
            {mode === 'resubmit' && (
              <p className="text-[12px] text-muted">Dokumen lama akan diganti dengan unggahan baru di bawah ini.</p>
            )}
            <ReviewRow label={identityDocTypeLabel(docs.identityDocType)} value={fileLabel(docs.identityDoc)} />
            <ReviewRow label="KTP penanggung jawab" value={fileLabel(docs.ktpDoc)} />
            {docs.npwpStatus === 'HAS_NPWP' ? (
              <ReviewRow label="NPWP perusahaan" value={fileLabel(docs.npwpDoc)} />
            ) : (
              <ReviewRow label="NPWP perusahaan" value={`Belum memiliki NPWP — ${docs.npwpStatement.trim()}`} />
            )}
            {legalEntityType === 'KOPERASI' && (
              <ReviewRow label={cooperativeDocTypeLabel(docs.cooperativeDocType)} value={fileLabel(docs.cooperativeDoc)} />
            )}
            <ReviewRow label="Dokumen pendukung" value={docs.supportingDocs.length > 0 ? docs.supportingDocs.map((f) => f.name).join(', ') : '—'} />
          </ReviewSection>

          {/* Fase 6: tiga persetujuan terpisah (menggantikan 1 checkbox umum). */}
          <ConsentCheckboxes
            value={consents}
            onChange={setConsents}
            packageSummary={[
              selectedUserTier?.name,
              selectedStorageTier?.name,
              billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan',
            ].filter(Boolean).join(' + ')}
          />

          <p className="rounded-input border border-line bg-canvas px-4 py-3 text-[12.5px] text-muted">
            Langkah berikutnya setelah pendaftaran disetujui Master:{' '}
            <span className="font-semibold text-ink">pembayaran</span> — invoice
            diterbitkan untuk paket di atas dan dibayar dengan transfer bank
            (total transfer sudah termasuk kode unik). Setelah masuk, tagihan
            dapat dilihat di menu Langganan.
          </p>

          {turnstileSiteKey && (
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              onVerify={setTurnstileToken}
              onExpire={() => setTurnstileToken(null)}
            />
          )}
        </div>
      )}

      {/* Navigasi langkah */}
      <div className="mt-6 flex gap-3">
        {step > 1 && (
          <Button type="button" variant="secondary" className="flex-1 !py-3" onClick={() => { setServerError(''); setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4); }}>
            Kembali
          </Button>
        )}
        {step < 4 ? (
          <Button type="button" className="flex-1 !py-3" onClick={nextStep} disabled={processingFiles > 0}>
            {processingFiles > 0 ? 'Mengompres file…' : step === 3 ? 'Lihat Review' : 'Lanjut'}
          </Button>
        ) : (
          <Button type="button" loading={submitting} disabled={!allConsentsChecked(consents) || processingFiles > 0} className="flex-1 !py-3" onClick={onSubmit}>
            {mode === 'resubmit' ? 'Kirim Ulang Pendaftaran' : 'Kirim Pendaftaran'}
          </Button>
        )}
      </div>

      {mode === 'create' && (
        <p className="mt-6 text-center text-[13px] text-muted">
          Sudah memiliki akun?{' '}
          <Link href="/login" className="font-semibold text-brand hover:underline">
            Masuk
          </Link>
        </p>
      )}
    </div>
  );
}
