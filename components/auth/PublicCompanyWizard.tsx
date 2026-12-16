'use client';

// Wizard publik 5 tab (Fase 6 Company Management 2.1, Q4 + Q9).
// Dibangun dari komponen tab /perusahaan yang di-refactor (controlled,
// tanpa tombol Simpan sendiri) — BUKAN duplikasi field manual seperti
// OfficeWizard: Akun Master = MasterAccountTab (+ email + kata sandi),
// Perusahaan = CompanyInfoTab (+ pajak, logo disembunyikan — belum ada
// tenant), Dokumen = RegistrationDocumentsFields (sama dengan /register),
// Paket = PackageSelection (PricingCard), Review = pola ReviewSection.
// Submit memakai endpoint pendaftaran Jalur B yang sudah ada
// (POST /api/public/registrations) — alur /register TIDAK diubah.
// Kata sandi Akun Master WAJIB di sini (Q9); hanya hash yang disimpan
// server. Setelah disetujui, pembayaran = invoice + transfer (lihat
// kotak "Langkah berikutnya" di Review).
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import { Logo } from '@/components/ui/primitives';
import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { useAuthConfig } from '@/components/auth/useAuthConfig';
import { apiJson } from '@/lib/calendar/client';
import { formatIDR } from '@/lib/modular';
import {
  MasterAccountTab,
  masterAccountFromAccount,
  validateMasterAccount,
  type MasterAccountValue,
} from '@/components/perusahaan/MasterAccountTab';
import {
  CompanyInfoTab,
  companyInfoFromOrganization,
  companyTaxFromTax,
  validateCompanyInfo,
  validateCompanyTax,
  type CompanyInfoValue,
  type CompanyTaxValue,
} from '@/components/perusahaan/CompanyInfoTab';
import {
  PowerOfAttorneyField,
  RegistrationDocumentsFields,
  useRegistrationDocuments,
  validateRegistrationDocuments,
  validFile,
} from '@/components/auth/RegistrationDocumentsFields';
import {
  PackageSelection,
  type PackageSelectionValue,
} from '@/components/perusahaan/PackageSelection';
import {
  ConsentCheckboxes,
  allConsentsChecked,
  EMPTY_CONSENTS,
  type ConsentsValue,
} from '@/components/auth/ConsentCheckboxes';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import {
  DIGITIZED_LABELS,
  HEARD_FROM_OPTIONS,
  VOLUME_LABELS,
  type RegistrationFormSuccess,
} from '@/components/auth/RegistrationForm';
import {
  POSITION_OTHER,
  industryLabelFor,
  powerOfAttorneyRequiredForPosition,
} from '@/lib/perusahaan/constants';
import { computePackageTotal, type PricingCatalog } from '@/lib/pricing-client';
import {
  normalizeWebsite,
  socialLinksToJson,
} from '@/lib/perusahaan/company-fields';
import { RegistrationStepper } from '@/components/auth/RegistrationStepper';
import type { OrganizationProfile } from '@/components/perusahaan/PerusahaanClient';

const STEPS = ['Akun Pemilik', 'Perusahaan', 'Dokumen', 'Paket', 'Periksa Ulang'];

/** Organisasi kosong — wizard berjalan sebelum tenant ada. */
const EMPTY_ORG: OrganizationProfile = {
  id: '',
  name: '',
  // Fase 7 tambahan 2: brand + website + medsos (kosong di wizard baru).
  brandName: null,
  website: null,
  socialLinks: null,
  phone: null,
  email: null,
  address: null,
  businessType: null,
  entityForm: null,
  industry: null,
  customIndustryName: null,
  country: null,
  province: null,
  city: null,
  district: null,
  village: null,
  postalCode: null,
  latitude: null,
  longitude: null,
  logoPath: null,
  profileStatus: 'BELUM_LENGKAP',
  profileCompletedAt: null,
  createdAt: null,
  updatedAt: null,
};

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="break-words text-right font-medium text-ink">{value}</span>
    </p>
  );
}

function ReviewSection({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-input border border-line p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[14px] font-bold text-ink">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          className="text-[13px] font-semibold text-brand hover:underline"
        >
          Ubah
        </button>
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function digitsOnly(v: string): string {
  return v.replace(/\D/g, '');
}

export function PublicCompanyWizard({
  onSuccess,
}: {
  onSuccess?: (data: RegistrationFormSuccess) => void;
}) {
  const authCfg = useAuthConfig();
  const turnstileSiteKey = authCfg?.turnstileSiteKey ?? null;

  const [catalog, setCatalog] = useState<PricingCatalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [step, setStep] = useState(1);
  const [maxStep, setMaxStep] = useState(1);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [consents, setConsents] = useState<ConsentsValue>(EMPTY_CONSENTS);
  // Fase 7: kunci idempotency submit — dibuat SEKALI saat wizard mount;
  // submit ganda (klik ganda) memakai kunci yang sama sehingga server
  // mengembalikan pendaftaran yang sudah ada, bukan membuat yang kedua.
  // Wizard berpindah ke layar sukses setelah submit berhasil, jadi kunci
  // ini tidak pernah dipakai untuk pendaftaran lain.
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  /* ---- Langkah 1: Akun Master ---- */
  const [master, setMaster] = useState<MasterAccountValue>(() => masterAccountFromAccount(null));
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');

  /* ---- Langkah 2: Perusahaan (+ kebutuhan penggunaan) ---- */
  const [company, setCompany] = useState<CompanyInfoValue>(() =>
    companyInfoFromOrganization(EMPTY_ORG),
  );
  const [tax, setTax] = useState<CompanyTaxValue>(() => companyTaxFromTax(null));
  const [employeeCount3mo, setEmployeeCount3mo] = useState('');
  const [neededModules, setNeededModules] = useState<string[]>([]);
  const [dataDigitized, setDataDigitized] = useState('');
  const [wantsBranding, setWantsBranding] = useState<'YA' | 'TIDAK' | ''>('');
  const [docVolume, setDocVolume] = useState('');
  const [heardFrom, setHeardFrom] = useState('');
  const [heardFromDetail, setHeardFromDetail] = useState('');

  /* ---- Langkah 3: Dokumen (komponen bersama dengan /register) ---- */
  const docs = useRegistrationDocuments();

  /* ---- Langkah 4: Paket ---- */
  const [pkg, setPkg] = useState<PackageSelectionValue>({
    userTierId: '',
    storageTierId: '',
    moduleKeys: [],
    billingCycle: 'MONTHLY',
  });
  const [startChoice, setStartChoice] = useState<'TRIAL' | 'PAID'>('TRIAL');

  useEffect(() => {
    apiJson<PricingCatalog>('/api/public/pricing')
      .then(setCatalog)
      .catch((e: any) => setCatalogError(e?.message || 'Gagal memuat katalog paket.'));
  }, []);

  const trialEnabled = catalog?.settings.trialEnabled ?? true;
  useEffect(() => {
    if (catalog && catalog.settings.trialEnabled === false) setStartChoice('PAID');
  }, [catalog]);

  const selectedUserTier = useMemo(
    () => catalog?.userTiers.find((t) => t.id === pkg.userTierId) ?? null,
    [catalog, pkg.userTierId],
  );
  const selectedStorageTier = useMemo(
    () => catalog?.storageTiers.find((t) => t.id === pkg.storageTierId) ?? null,
    [catalog, pkg.storageTierId],
  );
  const priceSummary = useMemo(() => {
    if (!catalog) return null;
    return computePackageTotal(catalog, {
      userTierId: pkg.userTierId,
      storageTierId: pkg.storageTierId,
      moduleKeys: pkg.moduleKeys,
      billingCycle: pkg.billingCycle,
    });
  }, [catalog, pkg]);
  const cycleLabel = pkg.billingCycle === 'YEARLY' ? 'per tahun' : 'per bulan';

  const legalEntityType =
    company.businessType === 'BADAN_USAHA' ? company.entityForm : 'Perseorangan';
  const businessField = industryLabelFor(company.industry, company.customIndustryName) ?? '';
  const picPosition =
    master.position === POSITION_OTHER ? master.customPosition : master.position;

  function goToStep(n: number) {
    setStep(n);
    setMaxStep((m) => Math.max(m, n));
    // Isian berubah setelah review → persetujuan harus dicentang ulang.
    setConsents(EMPTY_CONSENTS);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function validateStep1(): boolean {
    const e: Record<string, string> = {};
    const mErr = validateMasterAccount(master);
    if (mErr) e.master = mErr;
    // Posisi Staff atau Lainnya wajib melampirkan Surat Kuasa Pendaftaran
    // (field upload tampil di bawah Posisi Jabatan di langkah ini).
    if (powerOfAttorneyRequiredForPosition(master.position)) {
      if (!docs.powerOfAttorneyDoc) {
        e.powerOfAttorneyDoc = 'Surat Kuasa Pendaftaran wajib diunggah bila pendaftar berposisi Staff atau Lainnya.';
      } else {
        const m = validFile(docs.powerOfAttorneyDoc);
        if (m) e.powerOfAttorneyDoc = m;
      }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      e.adminEmail = 'Email akun pemilik tidak valid.';
    }
    if (adminPassword.length < 10) e.adminPassword = 'Kata sandi minimal 10 karakter.';
    else if (adminPassword !== adminPasswordConfirm) {
      e.adminPasswordConfirm = 'Konfirmasi kata sandi tidak cocok.';
    }
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateStep2(): boolean {
    const e: Record<string, string> = {};
    const cErr = validateCompanyInfo(company);
    if (cErr) e.company = cErr;
    const tErr = validateCompanyTax(tax);
    if (tErr) e.tax = tErr;
    // Jalur B mewajibkan telepon perusahaan (angka 8–15 digit).
    const phone = digitsOnly(company.phone);
    if (!phone) e.companyPhone = 'Telepon perusahaan wajib diisi.';
    else if (!/^\d{8,15}$/.test(phone)) {
      e.companyPhone = 'Telepon perusahaan hanya boleh berisi angka (8–15 digit).';
    }
    const n = Number(employeeCount3mo);
    if (!employeeCount3mo || !Number.isFinite(n) || n < 1) {
      e.employeeCount3mo = 'Isi perkiraan jumlah pengguna (minimal 1).';
    }
    if (!dataDigitized) e.dataDigitized = 'Pilih status digitalisasi data.';
    if (!wantsBranding) e.wantsBranding = 'Pilih Ya atau Tidak.';
    if (!docVolume) e.docVolume = 'Pilih perkiraan volume dokumen.';
    if (!heardFrom) e.heardFrom = 'Pilih dari mana Anda mengenal WOORK.';
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateStep3(): boolean {
    const e = validateRegistrationDocuments(
      docs,
      legalEntityType === 'KOPERASI',
      powerOfAttorneyRequiredForPosition(master.position),
      // Jenis Usaha dari tab perusahaan — aturan dokumen per jenis usaha
      // (UMKM memakai NIB) berlaku sama seperti di /register.
      company.businessType || null,
    );
    const merged = { ...e, ...docs.docErrors };
    setFieldErrors(merged);
    return Object.keys(merged).length === 0;
  }

  function validateStep4(): boolean {
    const e: Record<string, string> = {};
    if (!pkg.userTierId) e.userTierId = 'Pilih paket jumlah pengguna.';
    if (!pkg.storageTierId) e.storageTierId = 'Pilih paket penyimpanan.';
    if (
      selectedUserTier &&
      selectedStorageTier &&
      selectedStorageTier.capacityGb !== null &&
      selectedStorageTier.capacityGb < selectedUserTier.minStorageGb
    ) {
      e.storageTierId = `Penyimpanan minimum untuk paket pengguna ini adalah ${selectedUserTier.minStorageGb} GB.`;
    }
    if (startChoice === 'PAID' && pkg.moduleKeys.length === 0) {
      e.moduleKeys = 'Berlangganan berbayar wajib memilih minimal 1 modul berbayar.';
    }
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function nextStep() {
    setServerError('');
    if (step === 1 && !validateStep1()) return;
    if (step === 2 && !validateStep2()) return;
    if (step === 3 && !validateStep3()) return;
    if (step === 4 && !validateStep4()) return;
    goToStep(Math.min(5, step + 1));
  }

  async function onSubmit() {
    setServerError('');
    if (!validateStep3() || !validateStep4()) return;
    if (!allConsentsChecked(consents)) {
      setServerError(
        'Mohon centang ketiga persetujuan (Syarat & Ketentuan, Kebijakan Privasi, dan paket) sebelum mengirim pendaftaran.',
      );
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
        adminName: master.name.trim(),
        adminEmail: adminEmail.trim(),
        adminPhone: digitsOnly(master.phone),
        // Posisi jabatan Akun Master = picPosition di wizard ini (admin
        // sekaligus PIC) — sudah diselesaikan (teks bebas bila 'Lainnya').
        adminPosition: picPosition,
        wantsBranding: wantsBranding === 'YA',
        docVolume,
        heardFrom,
        heardFromDetail: heardFromDetail.trim(),
      };
      const fd = new FormData();
      fd.append('companyName', company.name.trim());
      // Fase 7 tambahan 2: brand + website + medsos (opsional).
      if (company.brandName.trim()) fd.append('brandName', company.brandName.trim());
      const normalizedWebsite = normalizeWebsite(company.website);
      if (normalizedWebsite) fd.append('website', normalizedWebsite);
      const socialJson = socialLinksToJson(company.socialLinks);
      if (socialJson) fd.append('socialLinks', socialJson);
      fd.append('legalEntityType', legalEntityType);
      fd.append('businessField', businessField);
      fd.append('companyAddress', company.address.trim());
      fd.append('city', company.region.city.trim());
      fd.append('companyPhone', digitsOnly(company.phone));
      fd.append('picName', master.name.trim());
      fd.append('picPosition', picPosition);
      fd.append('picEmail', adminEmail.trim());
      fd.append('picPhone', digitsOnly(master.phone));
      fd.append('userTierId', pkg.userTierId);
      fd.append('storageTierId', pkg.storageTierId);
      fd.append('moduleKeys', JSON.stringify(pkg.moduleKeys));
      fd.append('billingCycle', pkg.billingCycle);
      fd.append('startChoice', startChoice);
      // Status NPWP mengikuti langkah Dokumen (radio + file/pernyataan) —
      // BUKAN isian angka di tab pajak: Jalur B hanya menyimpan file
      // NPWP/pernyataan, bukan nomornya (nomor NPWP dilengkapi di
      // /perusahaan setelah kantor dibuat).
      fd.append('npwpStatus', docs.npwpStatus);
      if (docs.npwpStatus === 'NO_NPWP') {
        fd.append('npwpStatement', docs.npwpStatement.trim());
      }
      fd.append('selfAssessment', JSON.stringify(selfAssessment));
      fd.append('identityDocType', docs.identityDocType);
      if (legalEntityType === 'KOPERASI') {
        fd.append('cooperativeDocType', docs.cooperativeDocType);
      }
      fd.append('adminPassword', adminPassword);
      fd.append('consents', JSON.stringify({ terms: true, privacy: true, package: true }));
      if (turnstileToken) fd.append('turnstileToken', turnstileToken);
      if (docs.identityDoc) fd.append('identityDoc', docs.identityDoc);
      if (docs.ktpDoc) fd.append('ktpDoc', docs.ktpDoc);
      if (docs.npwpDoc) fd.append('npwpDoc', docs.npwpDoc);
      if (docs.cooperativeDoc) fd.append('cooperativeDoc', docs.cooperativeDoc);
      if (docs.powerOfAttorneyDoc) fd.append('powerOfAttorneyDoc', docs.powerOfAttorneyDoc);
      for (const f of docs.supportingDocs) fd.append('supportingDocs', f);
      // Fase 7: kunci idempotency submit (satu kunci per pengisian wizard).
      fd.append('idempotencyKey', idempotencyKeyRef.current);
      const data = await apiJson<{ registrationId: string; statusToken: string | null; status: string }>(
        '/api/public/registrations',
        { method: 'POST', body: fd },
      );
      onSuccess?.(data);
    } catch (err: any) {
      setServerError(err?.message || 'Pendaftaran gagal dikirim. Silakan coba lagi.');
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-5 hidden lg:block">
        <Logo />
      </div>
      <h1 className="text-[24px] font-bold text-ink">Daftarkan Perusahaan Anda</h1>

      {/* Indikator langkah */}
      <div className="mt-6">
        <RegistrationStepper
          steps={STEPS}
          currentStep={step}
          onStepClick={(n) => goToStep(n)}
          maxReachableStep={maxStep}
        />
      </div>

      {serverError && (
        <p className="mt-4 rounded-input border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-danger">
          {serverError}
        </p>
      )}
      {catalogError && (
        <p className="mt-4 rounded-input border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
          {catalogError}
        </p>
      )}

      {/* ======================= LANGKAH 1: AKUN MASTER ======================= */}
      {step === 1 && (
        <div className="mt-6 space-y-4">
          {fieldErrors.master && <p className="text-[13px] text-danger">{fieldErrors.master}</p>}
          <MasterAccountTab
            masterAccount={null}
            value={master}
            onChange={(v) => {
              // Pindah ke posisi yang tidak wajib surat kuasa -> file yang
              // sudah dipilih dibuang (tidak ikut terkirim).
              if (!powerOfAttorneyRequiredForPosition(v.position) && docs.powerOfAttorneyDoc) {
                docs.setPowerOfAttorneyDoc(null);
              }
              setMaster(v);
            }}
            canManage
            emailField={
              <Field label="Email akun pemilik *" error={fieldErrors.adminEmail}>
                <Input
                  type="email"
                  placeholder="admin@perusahaan.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  autoComplete="email"
                />
                <p className="mt-1 text-[12px] text-muted">
                  Email login Administrator pertama — dipakai untuk masuk setelah
                  pendaftaran disetujui.
                </p>
              </Field>
            }
          />
          {powerOfAttorneyRequiredForPosition(master.position) && (
            <div className="card p-4 sm:p-6">
              <PowerOfAttorneyField docs={docs} error={fieldErrors.powerOfAttorneyDoc} />
            </div>
          )}
          <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
            <Field label="Kata Sandi *" error={fieldErrors.adminPassword}>
              <PasswordInput
                placeholder="Minimal 8 karakter"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                autoComplete="new-password"
              />
              <PasswordStrength password={adminPassword} />
            </Field>
            <Field label="Konfirmasi Kata Sandi *" error={fieldErrors.adminPasswordConfirm}>
              <PasswordInput
                placeholder="Ulangi kata sandi"
                value={adminPasswordConfirm}
                onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
          </div>
        </div>
      )}

      {/* ======================= LANGKAH 2: PERUSAHAAN ======================= */}
      {step === 2 && (
        <div className="mt-6 space-y-4">
          {fieldErrors.company && <p className="text-[13px] text-danger">{fieldErrors.company}</p>}
          {fieldErrors.tax && <p className="text-[13px] text-danger">{fieldErrors.tax}</p>}
          {fieldErrors.companyPhone && (
            <p className="text-[13px] text-danger">{fieldErrors.companyPhone}</p>
          )}
          <CompanyInfoTab
            organization={EMPTY_ORG}
            tax={null}
            value={company}
            onChange={setCompany}
            taxValue={tax}
            onTaxChange={setTax}
            canManage
            onLogoChanged={() => undefined}
            hideLogo
            hideTax
          />
          <div className="card space-y-3 p-4 sm:p-6">
            <h2 className="text-base font-semibold text-ink">Kebutuhan Penggunaan</h2>
            <p className="text-sm text-muted">
              Jawaban ini membantu Master menyiapkan workspace Anda (self assessment).
            </p>
            <Field label="Perkiraan jumlah pengguna dalam 3 bulan pertama" error={fieldErrors.employeeCount3mo}>
              <Input
                type="number"
                min={1}
                placeholder="Contoh: 10"
                value={employeeCount3mo}
                onChange={(e) => setEmployeeCount3mo(e.target.value)}
              />
            </Field>
            <Field label="Modul yang paling dibutuhkan" optional>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(catalog?.modules ?? []).map((m) => (
                  <label key={m.moduleKey} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#087BFF]"
                      checked={neededModules.includes(m.moduleKey)}
                      onChange={() =>
                        setNeededModules((cur) =>
                          cur.includes(m.moduleKey)
                            ? cur.filter((k) => k !== m.moduleKey)
                            : [...cur, m.moduleKey],
                        )
                      }
                    />
                    <span>{m.name}</span>
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Data perusahaan sudah terdigitalisasi?" error={fieldErrors.dataDigitized}>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(['ALL', 'PARTIAL', 'NONE'] as const).map((v) => (
                  <label key={v} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                    <input
                      type="radio"
                      name="dataDigitized"
                      className="h-4 w-4 accent-[#087BFF]"
                      checked={dataDigitized === v}
                      onChange={() => setDataDigitized(v)}
                    />
                    <span>{DIGITIZED_LABELS[v]}</span>
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Apakah perusahaan ingin memakai logo dan warna sendiri sejak awal?" error={fieldErrors.wantsBranding}>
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
            <Field label="Perkiraan dokumen yang diunggah per bulan" error={fieldErrors.docVolume}>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {([
                  { value: 'LOW', label: 'Sedikit' },
                  { value: 'MEDIUM', label: 'Sedang' },
                  { value: 'HIGH', label: 'Banyak' },
                ] as const).map((o) => (
                  <label key={o.value} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                    <input
                      type="radio"
                      name="docVolume"
                      className="h-4 w-4 accent-[#087BFF]"
                      checked={docVolume === o.value}
                      onChange={() => setDocVolume(o.value)}
                    />
                    <span>{o.label}</span>
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Dari mana Anda mengenal WOORK?" error={fieldErrors.heardFrom}>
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
        </div>
      )}

      {/* ======================= LANGKAH 3: DOKUMEN ======================= */}
      {step === 3 && (
        <RegistrationDocumentsFields
          docs={docs}
          errors={{ ...fieldErrors, ...docs.docErrors }}
          isCooperative={legalEntityType === 'KOPERASI'}
          businessType={company.businessType || null}
        />
      )}

      {/* ======================= LANGKAH 4: PAKET ======================= */}
      {step === 4 && (
        <div className="mt-6 space-y-4">
          {trialEnabled ? (
            <Field label="Mulai dengan">
              <div className="flex gap-2">
                {([
                  { value: 'TRIAL', label: 'Trial 30 hari' },
                  { value: 'PAID', label: 'Langsung berlangganan' },
                ] as const).map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => setStartChoice(o.value)}
                    className={
                      'flex-1 rounded-input border px-3 py-2.5 text-[13px] font-semibold transition-colors ' +
                      (startChoice === o.value ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:text-ink')
                    }
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </Field>
          ) : (
            <p className="rounded-input border border-line bg-canvas px-3 py-2 text-[13px] text-muted">
              Trial sedang dinonaktifkan oleh Administrator Pusat — pendaftaran langsung
              berlangganan.
            </p>
          )}
          {catalogError && <p className="text-[13px] text-danger">{catalogError}</p>}
          {!catalog && !catalogError && <p className="text-sm text-muted">Memuat katalog paket…</p>}
          {catalog && (
            <PackageSelection
              catalog={catalog}
              value={pkg}
              onChange={setPkg}
              errors={fieldErrors}
            />
          )}
        </div>
      )}

      {/* ======================= LANGKAH 5: REVIEW ======================= */}
      {step === 5 && (
        <div className="mt-6 space-y-3">
          <h2 className="text-[16px] font-bold text-ink">Review Pendaftaran</h2>
          <p className="text-[13px] text-muted">
            Periksa kembali semua isian Anda sebelum dikirim. Klik Ubah untuk memperbaiki
            bagian terkait.
          </p>

          <ReviewSection title="Akun Pemilik" onEdit={() => goToStep(1)}>
            <ReviewRow label="Nama lengkap" value={master.name} />
            <ReviewRow label="Email" value={adminEmail} />
            <ReviewRow label="Jabatan" value={picPosition || '—'} />
            <ReviewRow label="Nomor HP penanggung jawab" value={master.phone} />
            <ReviewRow label="Kata sandi" value={adminPassword ? 'Sudah dibuat (tersimpan terenkripsi)' : '—'} />
          </ReviewSection>

          <ReviewSection title="Informasi Perusahaan" onEdit={() => goToStep(2)}>
            <ReviewRow label="Nama perusahaan" value={company.name} />
            <ReviewRow label="Nama Brand / Merek Dagang" value={company.brandName || '—'} />
            <ReviewRow label="Website Perusahaan" value={company.website || '—'} />
            <ReviewRow
              label="Media sosial"
              value={
                company.socialLinks.length > 0
                  ? company.socialLinks.map((s) => `${s.platform}: ${s.url}`).join(' | ')
                  : '—'
              }
            />
            <ReviewRow label="Telepon perusahaan" value={company.phone || '—'} />
            <ReviewRow
              label="Jenis usaha"
              value={company.businessType === 'UMKM' ? 'UMKM / Perorangan' : company.businessType === 'BADAN_USAHA' ? 'Badan Usaha' : '—'}
            />
            <ReviewRow label="Bentuk badan usaha" value={legalEntityType} />
            <ReviewRow label="Industri" value={businessField || '—'} />
            <ReviewRow label="Email perusahaan" value={company.email || '—'} />
            <ReviewRow
              label="Alamat"
              value={[company.address, company.region.village, company.region.district, company.region.city, company.region.province].filter(Boolean).join(', ') || '—'}
            />
            <ReviewRow label="Kode pos" value={company.region.postalCode || '—'} />
          </ReviewSection>

          <ReviewSection title="Dokumen Verifikasi" onEdit={() => goToStep(3)}>
            <ReviewRow label="Dokumen identitas" value={docs.identityDoc ? docs.identityDoc.name : 'Belum diunggah'} />
            <ReviewRow label="KTP penanggung jawab" value={docs.ktpDoc ? docs.ktpDoc.name : 'Belum diunggah'} />
            <ReviewRow label="NPWP perusahaan" value={docs.npwpDoc ? docs.npwpDoc.name : docs.npwpStatus === 'NO_NPWP' ? 'Belum memiliki NPWP (pernyataan)' : 'Belum diunggah'} />
            {legalEntityType === 'KOPERASI' && (
              <ReviewRow label="Dokumen koperasi" value={docs.cooperativeDoc ? docs.cooperativeDoc.name : 'Belum diunggah'} />
            )}
            <ReviewRow
              label="Surat Kuasa Pendaftaran"
              value={
                docs.powerOfAttorneyDoc
                  ? docs.powerOfAttorneyDoc.name
                  : powerOfAttorneyRequiredForPosition(master.position)
                    ? 'Belum diunggah'
                    : 'Tidak diperlukan'
              }
            />
            <ReviewRow label="Dokumen pendukung" value={docs.supportingDocs.length > 0 ? docs.supportingDocs.map((f) => f.name).join(', ') : '—'} />
          </ReviewSection>

          <ReviewSection title="Paket & Langganan" onEdit={() => goToStep(4)}>
            <ReviewRow label="Paket jumlah pengguna" value={selectedUserTier?.name ?? '—'} />
            <ReviewRow label="Paket penyimpanan" value={selectedStorageTier?.name ?? '—'} />
            <ReviewRow
              label="Modul"
              value={pkg.moduleKeys.length > 0 ? pkg.moduleKeys.map((k) => catalog?.modules.find((m) => m.moduleKey === k)?.name ?? k).join(', ') : '—'}
            />
            <ReviewRow label="Siklus pembayaran" value={pkg.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'} />
            <ReviewRow label="Mulai dengan" value={startChoice === 'TRIAL' ? 'Trial 30 hari' : 'Langsung berlangganan'} />
            {priceSummary && (selectedUserTier || selectedStorageTier || pkg.moduleKeys.length > 0) && (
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

          <ConsentCheckboxes
            value={consents}
            onChange={setConsents}
            packageSummary={[
              selectedUserTier?.name,
              selectedStorageTier?.name,
              pkg.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan',
            ].filter(Boolean).join(' + ')}
          />

          <div className="rounded-input border border-line bg-canvas px-4 py-3 text-[13px] text-muted">
            <p className="font-semibold text-ink">Langkah berikutnya: Pembayaran</p>
            <p className="mt-1">
              Setelah Master menyetujui pendaftaran ini, invoice diterbitkan untuk paket
              di atas dan dibayar dengan transfer bank (total transfer sudah termasuk
              kode unik). Anda dapat mengecek status pendaftaran lewat tautan yang
              tampil setelah mengirim — setelah masuk, tagihan ada di menu Langganan.
            </p>
          </div>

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
          <Button
            type="button"
            variant="secondary"
            className="flex-1 !py-3"
            onClick={() => {
              setServerError('');
              setStep((s) => Math.max(1, s - 1));
            }}
          >
            Kembali
          </Button>
        )}
        {step < 5 ? (
          <Button
            type="button"
            className="flex-1 !py-3"
            onClick={nextStep}
            disabled={docs.processingFiles > 0}
          >
            {docs.processingFiles > 0 ? 'Mengompres file…' : step === 4 ? 'Lihat Review' : 'Lanjut'}
          </Button>
        ) : (
          <Button
            type="button"
            loading={submitting}
            disabled={!allConsentsChecked(consents) || docs.processingFiles > 0}
            className="flex-1 !py-3"
            onClick={() => void onSubmit()}
          >
            Kirim Pendaftaran
          </Button>
        )}
      </div>

      <p className="mt-6 text-center text-[13px] text-muted">
        Sudah memiliki akun?{' '}
        <Link href="/login" className="font-semibold text-brand hover:underline">
          Masuk
        </Link>
        {' · '}
        <Link href="/register" className="font-semibold text-brand hover:underline">
          Pendaftaran lama (5 langkah)
        </Link>
      </p>
    </div>
  );
}
