// OfficeWizard — formulir "Buat Kantor" 3-tab + Paket + Review.
// Phase 3 (Master Admin / Tenant / Sidebar, 2026-11-28).
//
// Struktur (5 tahap):
//   1. Akun Master        — nama, posisi (POSITIONS + "Lainnya"), email,
//                           kata sandi (min. 8, akun admin BARU), HP PIC.
//   2. Informasi Perusahaan — field /perusahaan (CompanyInfoTab) yang
//                           diadaptasi ke mode create: nama, telepon, jenis
//                           usaha, bentuk badan usaha, industri, email,
//                           alamat, RegionPicker, MapPicker, logo, pajak.
//   3. Dokumen Perusahaan — daftar dokumen mengikuti jenis usaha
//                           (docTypesFor), pola upload RegistrationForm /
//                           DocumentUploadCard (validasi tipe/ukuran,
//                           kompresi foto, daftar file terpilih).
//   4. Paket Langganan     — pemilih katalog dinamis (dipertahankan dari
//                           wizard lama: tier + storage + 5 modul + siklus
//                           + ringkasan harga + PPN).
//   5. Review             — ringkasan 3 tab + paket, tiap seksi punya
//                           tombol Ubah (pola RegistrationForm tahap 4).
//
// Pemakaian ulang /perusahaan (TANPA mengubah modul itu — mode edit):
//   - lib/perusahaan/constants.ts: POSITIONS, ENTITY_FORMS, INDUSTRIES,
//     docTypesFor, formatBytes, isValidPhone.
//   - components/perusahaan/RegionPicker + MapPicker (controlled, bisa
//     dipakai langsung di wizard).
//   - lib/perusahaan/compress-client.ts: compressImageForDocType /
//     compressLogo (logo + foto dokumen, profil A-D, Fase 3).
// MasterAccountTab / CompanyInfoTab / DocumentsTab sendiri TIDAK dipakai
// langsung — ketiganya terikat mode edit (PUT /api/perusahaan/* + tombol
// Simpan sendiri); field + validasinya ditiru di sini sebagai controlled
// input wizard (lihat komentar per seksi).
//
// Penyimpanan (dua tahap, jujur):
//   1. Submit JSON ke POST /api/super/offices (tetap) — route membuat
//      tenant + baris TenantRegistration APPROVED berisi profil (lihat
//      route; kolom yang tidak punya tempat khusus diarsipkan sebagai JSON
//      `wizardPhase3` di selfAssessmentJson).
//   2. Dokumen diunggah SETELAH tenant dibuat ke
//      POST /api/super/tenants/[id]/registration-documents — file tersimpan
//      fisik di uploads/registrations/<registrationId>/ (penyimpanan yang
//      sama dengan Jalur B) + baris TenantRegistrationDocument. Bila upload
//      tahap 2 gagal, tenant tetap jadi dan kegagalannya ditampilkan di
//      layar sukses (tidak pura-pura tersimpan).
// Logo TIDAK bisa diunggah saat create: POST /api/admin/office/branding
// memakai sesi kantor legacy (ctx.organizationId), bukan super-admin —
// file logo hanya dicatat metadatanya; admin tenant mengunggahnya lewat
// /perusahaan setelah provisioning selesai.
//
// Bentuk badan usaha (Fase 2 Company Management 2.1, Q8): kode 24
// ENTITY_FORMS dipakai apa adanya sebagai legalEntityType pendaftaran
// (normalizeLegalEntityType di lib/tenant/legal-entity.ts menerima 24
// kode). Pemetaan 24 -> 7 nilai legacy DIHAPUS — tidak lagi diperlukan.
// UMKM (tanpa bentuk badan usaha) -> 'Perseorangan', sesuai turunan
// deriveBusinessType (Perseorangan -> UMKM).
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card } from '@/components/ui/primitives';
import { Field, Input, PasswordInput } from '@/components/ui/input';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ClipboardCheck,
  FileText,
  KeyRound,
  Wallet,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatIDR } from '@/lib/modular';
import { SocialLinksEditor } from '@/components/perusahaan/SocialLinksEditor';
import {
  normalizeSocialLinks,
  normalizeWebsite,
  socialLinksToJson,
  type SocialLink,
} from '@/lib/perusahaan/company-fields';
import {
  BUSINESS_TYPE_LABEL,
  ENTITY_FORM_LABEL,
  INDUSTRY_LABEL,
  POSITION_OTHER,
  docTypesFor,
  formatBytes,
  type DocTypeDef,
} from '@/lib/perusahaan/constants';
import {
  COMPRESSION_PROFILES,
  compressImageForDocType,
  compressLogo,
  profileForDocType,
} from '@/lib/perusahaan/compress-client';
import { SmartAutocomplete, CUSTOM_OPTION_VALUE } from '@/components/ui/SmartAutocomplete';
import {
  useMasterData,
  positionOptionsFromConstants,
} from '@/lib/perusahaan/master-data';
import { RegionPicker, type RegionValue } from '@/components/perusahaan/RegionPicker';
import { MapPicker } from '@/components/perusahaan/MapPicker';

/* ------------------------------------------------------------------ */
/* Bentuk badan usaha: kode 24 dipakai apa adanya (Fase 2, Q8).        */
/* ------------------------------------------------------------------ */

/** Turunkan legalEntityType dari pilihan Tab 2. '' = belum bisa ditentukan. */
export function legalEntityTypeFor(
  businessType: string,
  entityForm: string,
): string {
  if (businessType === 'UMKM') return 'Perseorangan';
  if (businessType === 'BADAN_USAHA' && entityForm) {
    return entityForm;
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* Tipe katalog (sama dengan GET /api/public/pricing).                 */
/* ------------------------------------------------------------------ */

interface Catalog {
  userTiers: { id: string; name: string; minStorageGb: number; monthlyPrice: number | null; yearlyPrice: number | null }[];
  storageTiers: { id: string; name: string; capacityGb: number | null; monthlyPrice: number | null; yearlyPrice: number | null }[];
  modules: { moduleKey: string; name: string; monthlyPrice: number | null; yearlyPrice: number | null }[];
  settings: { ppnRateBps: number; invoiceValidityHours: number; trialEnabled: boolean };
}

type Stage = 1 | 2 | 3 | 4 | 5;

interface WizardDocFile {
  file: File;
  label: string;
  originalSize: number;
  /** % penghematan kompresi (0 bila tidak dikompres). */
  savingsPercent?: number;
}

interface PendingDocMeta {
  docType: string;
  label: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/* Validator dokumen pendaftaran di server hanya menerima PDF/JPG/PNG
   (validateRegistrationFile) — WebP DITOLAK di sana, jadi picker dokumen
   wizard juga tidak menawarkan WebP (berbeda dari /perusahaan yang
   membolehkan WebP karena penyimpanannya berbeda). */
const PHOTO_ACCEPT = 'image/jpeg,image/png';
const PHOTO_MIME = ['image/jpeg', 'image/png'];
const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';

function digitsOnly(v: string): string {
  return v.replace(/\D/g, '');
}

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

export function OfficeWizard() {
  const [stage, setStage] = useState<Stage>(1);
  const [maxStage, setMaxStage] = useState<Stage>(1);
  const [busy, setBusy] = useState(false);
  const [submitPhase, setSubmitPhase] = useState<'creating' | 'uploading-docs' | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [done, setDone] = useState<any | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  /* ---- Tab 1 — Akun Master (pola MasterAccountTab + password create) ---- */
  // KEPUTUSAN (Phase 3): /perusahaan tidak punya field kata sandi karena
  // itu mode edit — di wizard create ini kata sandi WAJIB ADA (akun admin
  // baru dibuat bersama tenant, seperti wizard lama).
  const [adminName, setAdminName] = useState('');
  const [position, setPosition] = useState('');
  const [customPosition, setCustomPosition] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [picPhone, setPicPhone] = useState('');

  /* ---- Tab 2 — Informasi Perusahaan (pola CompanyInfoTab) ---- */
  const [companyName, setCompanyName] = useState('');
  // Fase 7 tambahan 2: brand + website + medsos (semua opsional).
  const [brandName, setBrandName] = useState('');
  const [website, setWebsite] = useState('');
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>([]);
  const [companyPhone, setCompanyPhone] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [entityForm, setEntityForm] = useState('');
  const [industry, setIndustry] = useState('');
  // Industri custom (Fase 1): industry = 'LAINNYA' + nama ketikan.
  const [customIndustryName, setCustomIndustryName] = useState('');
  // Master data via API publik (fallback konstanta bila endpoint belum ada).
  const industryData = useMasterData('industries');
  const entityData = useMasterData('entity-types');
  const positionOptions = useMemo(() => positionOptionsFromConstants(), []);
  const [companyEmail, setCompanyEmail] = useState('');
  const [address, setAddress] = useState('');
  const [nib, setNib] = useState('');
  const [region, setRegion] = useState<RegionValue>({
    country: 'Indonesia',
    province: '',
    city: '',
    district: '',
    village: '',
    postalCode: '',
  });
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  /** Laporan ukuran live logo: ukuran awal -> akhir + % hemat. */
  const [logoCompressNote, setLogoCompressNote] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  // Pajak (pola CompanyInfoTab — semua opsional).
  const [npwp15, setNpwp15] = useState('');
  const [npwp16, setNpwp16] = useState('');
  const [taxDate, setTaxDate] = useState('');
  const [taxpayerName, setTaxpayerName] = useState('');
  const [isTaxpayer, setIsTaxpayer] = useState(false);

  /* ---- Tab 3 — Dokumen Perusahaan (pola DocumentsTab + upload card) ---- */
  const [docFiles, setDocFiles] = useState<Record<string, WizardDocFile[]>>({});
  const [docLabels, setDocLabels] = useState<Record<string, string>>({});
  /** Progress kompresi dokumen yang sedang berjalan (null = tidak ada). */
  const [compressNote, setCompressNote] = useState<string | null>(null);
  const compressAbortRef = useRef<AbortController | null>(null);

  /* ---- Tahap 4 — Paket Langganan (dipertahankan dari wizard lama) ---- */
  const [userTierId, setUserTierId] = useState('');
  const [storageTierId, setStorageTierId] = useState('');
  const [modules, setModules] = useState<string[]>([]);
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');

  useEffect(() => {
    fetch('/api/public/pricing')
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setCatalog(j.data);
      })
      .catch(() => {});
  }, []);

  // Bersihkan preview logo saat komponen dilepas / logo diganti.
  useEffect(() => {
    return () => {
      if (logoPreview) URL.revokeObjectURL(logoPreview);
    };
  }, [logoPreview]);

  const legalEntityType = legalEntityTypeFor(businessType, entityForm);
  const picPosition = position === POSITION_OTHER ? customPosition.trim() : position;
  const docDefs = useMemo(() => docTypesFor(businessType || null), [businessType]);

  const selectedUserTier = useMemo(
    () => catalog?.userTiers.find((t) => t.id === userTierId) ?? null,
    [catalog, userTierId],
  );
  const selectedStorageTier = useMemo(
    () => catalog?.storageTiers.find((t) => t.id === storageTierId) ?? null,
    [catalog, storageTierId],
  );

  /* Storage yang tersedia: hanya opsi capacityGb >= minimum tier pengguna. */
  const storageOptions = useMemo(() => {
    if (!catalog) return [];
    const min = selectedUserTier?.minStorageGb ?? 0;
    return catalog.storageTiers.map((t) => ({
      tier: t,
      disabled: t.capacityGb !== null && t.capacityGb < min,
    }));
  }, [catalog, selectedUserTier]);

  /* Ringkasan harga live (dasar + PPN + total) per siklus yang dipilih. */
  const priceSummary = useMemo(() => {
    if (!catalog) return null;
    const priceOf = (row: { monthlyPrice: number | null; yearlyPrice: number | null }) =>
      billingCycle === 'YEARLY' ? row.yearlyPrice : row.monthlyPrice;
    const items: { label: string; amount: number | null }[] = [];
    let base = 0;
    let custom = false;
    if (selectedUserTier) {
      const a = priceOf(selectedUserTier);
      items.push({ label: selectedUserTier.name, amount: a });
      if (a === null) custom = true; else base += a;
    }
    if (selectedStorageTier) {
      const a = priceOf(selectedStorageTier);
      items.push({ label: selectedStorageTier.name, amount: a });
      if (a === null) custom = true; else base += a;
    }
    for (const key of modules) {
      const m = catalog.modules.find((x) => x.moduleKey === key);
      if (m) {
        const a = priceOf(m);
        items.push({ label: m.name, amount: a });
        if (a !== null) base += a;
      }
    }
    const ppn = Math.round((base * (catalog.settings.ppnRateBps ?? 1100)) / 10000);
    return { items, base, ppn, total: base + ppn, custom };
  }, [catalog, selectedUserTier, selectedStorageTier, modules, billingCycle]);

  const cycleLabel = billingCycle === 'YEARLY' ? 'tahunan' : 'bulanan';

  /* Trial dimatikan Master (Pengaturan Sistem) → tenant baru langsung
     berlangganan (berbayar, wajib ≥1 modul). */
  const trialEnabled = catalog?.settings.trialEnabled ?? true;

  const totalDocFiles = useMemo(
    () => Object.values(docFiles).reduce((n, list) => n + list.length, 0),
    [docFiles],
  );

  const pendingDocuments: PendingDocMeta[] = useMemo(() => {
    const out: PendingDocMeta[] = [];
    for (const [docType, list] of Object.entries(docFiles)) {
      for (const d of list) {
        out.push({
          docType,
          label: d.label || null,
          fileName: d.file.name,
          mimeType: d.file.type,
          fileSize: d.file.size,
        });
      }
    }
    return out;
  }, [docFiles]);

  function toggleModule(key: string) {
    setModules((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  }

  function goToStage(n: Stage) {
    setStage(n);
    setMaxStage((cur) => (n > cur ? n : cur));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------- Validasi per tab ------------------------- */

  function validTab1(): boolean {
    const e: Record<string, string> = {};
    if (!adminName.trim() || adminName.trim().length < 2) e.adminName = 'Nama lengkap minimal 2 karakter.';
    if (!position) e.position = 'Posisi jabatan wajib dipilih.';
    else if (position === POSITION_OTHER && customPosition.trim().length < 2) e.customPosition = 'Nama jabatan wajib diisi bila memilih Lainnya.';
    if (!EMAIL_RE.test(adminEmail.trim())) e.adminEmail = 'Format email admin tidak valid.';
    if (adminPassword.length < 8) e.adminPassword = 'Kata sandi minimal 8 karakter.';
    if (!/^\d{8,15}$/.test(picPhone.trim())) e.picPhone = 'Nomor HP PIC hanya boleh berisi angka (8–15 digit).';
    setFieldErrors(e);
    if (Object.keys(e).length > 0) toast.error('Lengkapi data Akun Master terlebih dahulu.');
    return Object.keys(e).length === 0;
  }

  function validTab2(): boolean {
    const e: Record<string, string> = {};
    if (!companyName.trim() || companyName.trim().length < 2) e.companyName = 'Nama perusahaan minimal 2 karakter.';
    if (!/^\d{8,15}$/.test(companyPhone.trim())) e.companyPhone = 'Nomor telepon perusahaan hanya boleh berisi angka (8–15 digit).';
    if (businessType !== 'UMKM' && businessType !== 'BADAN_USAHA') e.businessType = 'Jenis usaha wajib dipilih.';
    if (businessType === 'BADAN_USAHA' && !entityForm) e.entityForm = 'Bentuk badan usaha wajib dipilih untuk jenis usaha Badan Usaha.';
    if (!industry) e.industry = 'Industri wajib dipilih.';
    if (industry === 'LAINNYA' && customIndustryName.trim().length < 2) e.industry = 'Nama industri wajib diisi bila memilih Lainnya.';
    if (companyEmail.trim() && !EMAIL_RE.test(companyEmail.trim())) e.companyEmail = 'Format email perusahaan tidak valid.';
    // Fase 7 tambahan 2: brand + website + medsos opsional — bila diisi
    // harus valid (website + tiap URL medsos).
    if (brandName.trim().length > 200) e.brandName = 'Nama Brand / Merek Dagang terlalu panjang (maks 200 karakter).';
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
    if (region.postalCode && !/^[0-9]{3,10}$/.test(region.postalCode)) e.postalCode = 'Kode pos hanya boleh berisi angka.';
    const digits = (v: string) => v.replace(/[^0-9]/g, '');
    if (digits(npwp15).length > 15) e.npwp15 = 'NPWP 15 digit maksimal 15 angka.';
    if (digits(npwp16).length > 16) e.npwp16 = 'NPWP 16 digit maksimal 16 angka.';
    if (taxDate && Number.isNaN(new Date(taxDate).getTime())) e.taxDate = 'Tanggal terdaftar sebagai PKP tidak valid.';
    setFieldErrors(e);
    if (Object.keys(e).length > 0) toast.error('Lengkapi data Informasi Perusahaan terlebih dahulu.');
    return Object.keys(e).length === 0;
  }

  function validTab3(): boolean {
    const missing = docDefs.filter((d) => d.required && (docFiles[d.key]?.length ?? 0) === 0);
    if (missing.length > 0) {
      toast.error(`Dokumen wajib belum diunggah: ${missing.map((d) => d.label).join(', ')}.`);
      return false;
    }
    return true;
  }

  function validPackage(): boolean {
    if (!userTierId) { toast.error('Pilih tier pengguna.'); return false; }
    if (!storageTierId) { toast.error('Pilih tier storage.'); return false; }
    if (!trialEnabled && modules.length === 0) {
      toast.error('Trial sedang dinonaktifkan — langganan berbayar wajib memilih minimal 1 modul berbayar.');
      return false;
    }
    return true;
  }

  function nextFrom(s: Stage) {
    if (s === 1 && !validTab1()) return;
    if (s === 2 && !validTab2()) return;
    if (s === 3 && !validTab3()) return;
    goToStage((s + 1) as Stage);
  }

  /* ------------------- Upload logo & dokumen (client) ------------------- */

  async function pickLogo(f: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) {
      toast.error('Logo hanya menerima PNG, JPG, JPEG, atau WebP.');
      return;
    }
    setUploadingLogo(true);
    setLogoCompressNote(null);
    try {
      // Fase 3: kompresi logo profil D (sisi maks 512px, target ~1 MB,
      // tipe asli dipertahankan) — progress nyata + bisa dibatalkan.
      setCompressNote('Mengompres logo… 0%');
      const ctrl = new AbortController();
      compressAbortRef.current = ctrl;
      const res = await compressLogo(f, {
        maxBytes: LOGO_MAX_BYTES,
        signal: ctrl.signal,
        onProgress: (p) => setCompressNote(`Mengompres logo… ${p}%`),
      });
      compressAbortRef.current = null;
      setCompressNote(null);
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
      let blob: Blob = res.blob;
      let name = f.name;
      if (blob.type === 'image/jpeg' && !/\.jpe?g$/i.test(name)) {
        name = name.replace(/\.[^.]+$/, '') + '.jpg';
      }
      const stored = new File([blob], name, { type: blob.type });
      if (res.wasCompressed) {
        setLogoCompressNote(
          `Logo dikompres: ${formatBytes(res.originalSize)} → ${formatBytes(res.compressedSize)} (hemat ${res.savingsPercent}%)`,
        );
      }
      if (logoPreview) URL.revokeObjectURL(logoPreview);
      setLogoFile(stored);
      setLogoPreview(URL.createObjectURL(stored));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal memproses logo.');
    } finally {
      setUploadingLogo(false);
      setCompressNote(null);
    }
  }

  function removeLogo() {
    if (logoPreview) URL.revokeObjectURL(logoPreview);
    setLogoFile(null);
    setLogoPreview(null);
    setLogoCompressNote(null);
  }

  /** Ganti jenis usaha: dokumen yang sudah dipilih tidak lagi berlaku
      (daftar dokumen mengikuti jenis usaha) — direset dengan pemberitahuan. */
  function changeBusinessType(t: string) {
    if (t !== businessType) {
      setBusinessType(t);
      setEntityForm('');
      if (totalDocFiles > 0) {
        setDocFiles({});
        setDocLabels({});
        toast.info('Jenis usaha berubah — pilihan dokumen direset, silakan unggah ulang di Tab Dokumen.');
      }
    }
  }

  async function pickDocFile(def: DocTypeDef, f: File) {
    const isFoto = def.category === 'FOTO';
    const okType = isFoto ? PHOTO_MIME.includes(f.type) : f.type === 'application/pdf';
    if (!okType) {
      toast.error(
        isFoto
          ? 'Foto hanya menerima JPG atau PNG.'
          : 'Dokumen ini hanya menerima file PDF.',
      );
      return;
    }
    const label = docLabels[def.key] ?? '';
    if (def.labelPrompt && def.labelOptions && !label) {
      toast.error(`Pilih ${def.labelPrompt.toLowerCase()} terlebih dahulu.`);
      return;
    }
    if (def.labelPrompt && !def.labelOptions && !label.trim()) {
      toast.error(`Isi ${def.labelPrompt.toLowerCase()} terlebih dahulu.`);
      return;
    }
    let fileToStore = f;
    const originalSize = f.size;
    let savingsPercent = 0;
    if (isFoto) {
      // Fase 3: kompresi client-side via browser-image-compression
      // (profil per docType, Web Worker + EXIF + progress + cancel).
      // Target efektif = min(target profil, batas dokumen server).
      setCompressNote(`Mengompres ${def.label}… 0%`);
      const ctrl = new AbortController();
      compressAbortRef.current = ctrl;
      const res = await compressImageForDocType(f, def.key, {
        maxBytes: def.maxBytes,
        signal: ctrl.signal,
        onProgress: (p) => setCompressNote(`Mengompres ${def.label}… ${p}%`),
      });
      compressAbortRef.current = null;
      setCompressNote(null);
      if (res.cancelled) {
        toast.info('Kompresi dibatalkan.');
        return;
      }
      if (res.inputTooLarge) {
        const profile = COMPRESSION_PROFILES[profileForDocType(def.key)];
        toast.error(
          `Foto melebihi batas input ${formatBytes(profile.maxInputBytes)} untuk ${profile.label.toLowerCase()}. Gunakan foto yang lebih kecil.`,
        );
        return;
      }
      if (res.overLimit) {
        toast.error(
          `Foto masih melebihi ${formatBytes(def.maxBytes)} setelah kompresi. Gunakan foto yang lebih kecil.`,
        );
        return;
      }
      savingsPercent = res.savingsPercent;
      let name = f.name;
      if (res.blob.type === 'image/jpeg' && !/\.jpe?g$/i.test(name)) {
        name = name.replace(/\.[^.]+$/, '') + '.jpg';
      }
      fileToStore = new File([res.blob], name, { type: res.blob.type });
    } else if (f.size > def.maxBytes) {
      toast.error(`Ukuran file melebihi ${formatBytes(def.maxBytes)}.`);
      return;
    }
    const entry: WizardDocFile = {
      file: fileToStore,
      label: label.trim(),
      originalSize,
      savingsPercent,
    };
    setDocFiles((cur) => {
      const list = cur[def.key] ?? [];
      const next = def.multiple ? [...list, entry] : [entry];
      return { ...cur, [def.key]: next };
    });
    setDocLabels((cur) => ({ ...cur, [def.key]: '' }));
  }

  function removeDocFile(defKey: string, idx: number) {
    setDocFiles((cur) => {
      const list = (cur[defKey] ?? []).filter((_, i) => i !== idx);
      return { ...cur, [defKey]: list };
    });
  }

  /* ------------------------------ Submit ------------------------------ */

  async function submit() {
    if (!validTab1() || !validTab2() || !validTab3() || !validPackage()) return;
    setBusy(true);
    setSubmitPhase('creating');
    try {
      const companyAddress = [address.trim(), region.village.trim(), region.district.trim(), region.city.trim(), region.province.trim(), region.postalCode.trim()]
        .filter(Boolean)
        .join(', ');
      const digits = (v: string) => v.replace(/[^0-9]/g, '');
      // Tahap 1 — buat tenant + profil (JSON). Dokumen & logo TIDAK ikut
      // di body ini: file dikirim terpisah pada tahap 2.
      const r = await fetch('/api/super/offices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: companyName.trim(),
          // Fase 7 tambahan 2: brand + website + medsos (opsional).
          brandName: brandName.trim() || null,
          website: normalizeWebsite(website),
          socialLinks: socialLinksToJson(socialLinks),
          adminName: adminName.trim(),
          adminEmail: adminEmail.trim(),
          adminPassword,
          userTierId,
          storageTierId,
          modules,
          billingCycle,
          // Profil perusahaan (Phase 3) — disimpan route ke
          // TenantRegistration APPROVED (lihat route).
          legalEntityType,
          businessType,
          entityForm: businessType === 'BADAN_USAHA' ? entityForm : null,
          industry,
          customIndustryName: industry === 'LAINNYA' ? customIndustryName.trim() || null : null,
          businessField:
            industry === 'LAINNYA'
              ? customIndustryName.trim()
              : industry
                ? INDUSTRY_LABEL[industry] ?? industry
                : '',
          picPosition,
          picPhone: picPhone.trim(),
          companyPhone: companyPhone.trim(),
          companyEmail: companyEmail.trim() || null,
          companyAddress,
          addressRaw: address.trim() || null,
          city: region.city.trim(),
          province: region.province.trim(),
          district: region.district.trim(),
          village: region.village.trim(),
          postalCode: region.postalCode.trim(),
          country: region.country || 'Indonesia',
          latitude,
          longitude,
          nib: nib.trim() || null,
          tax: {
            npwp15: digits(npwp15) || null,
            npwp16: digits(npwp16) || null,
            taxDate: taxDate || null,
            taxpayerName: taxpayerName.trim() || null,
            isTaxpayer,
          },
          logoMeta: logoFile
            ? { fileName: logoFile.name, size: logoFile.size, mimeType: logoFile.type }
            : null,
          pendingDocuments,
        }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      const created = j.data;

      // Tahap 2 — unggah dokumen ke arsip pendaftaran tenant baru.
      // File fisik tersimpan di uploads/registrations/<registrationId>/.
      // Kegagalan di sini TIDAK membatalkan tenant yang sudah dibuat.
      let docsUploaded = 0;
      let docsFailed: { fileName: string; error: string }[] = [];
      let docsWarning: string | undefined;
      if (totalDocFiles > 0) {
        if (!created.registrationId) {
          docsWarning = 'Profil pendaftaran tidak tersimpan (lihat peringatan di atas) sehingga dokumen tidak dapat diunggah. Unggah ulang dokumen dari halaman Detail Tenant setelah tersedia.';
        } else {
          setSubmitPhase('uploading-docs');
          try {
            const fd = new FormData();
            fd.append('registrationId', created.registrationId);
            for (const [docType, list] of Object.entries(docFiles)) {
              for (const d of list) {
                fd.append('files', d.file);
                fd.append('docTypes', docType);
                fd.append('labels', d.label);
              }
            }
            const rr = await fetch(`/api/super/tenants/${created.id}/registration-documents`, {
              method: 'POST',
              body: fd,
            });
            const jj = await rr.json();
            if (!jj.success) throw new Error(jj.message);
            docsUploaded = jj.data.uploaded ?? 0;
            docsFailed = jj.data.failed ?? [];
          } catch (e: any) {
            docsWarning = e?.message || 'Gagal mengunggah dokumen.';
          }
        }
      }

      setDone({
        ...created,
        docsTotal: totalDocFiles,
        docsUploaded,
        docsFailed,
        docsWarning,
        logoPending: Boolean(logoFile),
      });
      toast.success(
        trialEnabled
          ? `Kantor "${companyName.trim()}" dibuat — trial gratis 14 hari.`
          : `Kantor "${companyName.trim()}" dibuat — langganan langsung aktif.`,
      );
    } catch (e: any) {
      toast.error(e.message || 'Gagal membuat kantor.');
    } finally {
      setBusy(false);
      setSubmitPhase(null);
    }
  }

  const stages = [
    { n: 1 as Stage, label: 'Akun Master', icon: KeyRound },
    { n: 2 as Stage, label: 'Informasi Perusahaan', icon: Building2 },
    { n: 3 as Stage, label: 'Dokumen', icon: FileText },
    { n: 4 as Stage, label: 'Paket Langganan', icon: Wallet },
    { n: 5 as Stage, label: 'Review', icon: ClipboardCheck },
  ];

  /* --------------------------- Layar sukses --------------------------- */

  if (done) {
    return (
      <div className="mx-auto max-w-[640px] space-y-5">
        <Card className="!p-6 space-y-4 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <Check className="h-6 w-6" />
          </span>
          <h1 className="text-[20px] font-bold text-ink">Kantor &ldquo;{done.name}&rdquo; dibuat</h1>
          <p className="text-sm leading-relaxed text-muted">
            Situs publik: <b className="text-ink">{done.siteUrl}</b>
            {done.dnsOk ? '' : ` (DNS gagal: ${done.dnsError || 'periksa nanti'})`}
            <br />
            {done.subscription.trialEndsAt ? (
              <>
                Trial <b className="text-ink">gratis 14 hari</b> sampai{' '}
                <b className="text-ink">{new Date(done.subscription.trialEndsAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</b>
                {' '}— admin kantor bisa langsung login, tanpa menunggu invoice.
              </>
            ) : (
              <>
                Langganan <b className="text-ink">aktif</b> sampai{' '}
                <b className="text-ink">{new Date(done.subscription.currentPeriodEndsAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</b>
                {' '}— admin kantor bisa langsung login, tanpa menunggu invoice.
              </>
            )}
          </p>
          <div className="space-y-1.5 rounded-btn border border-line bg-canvas p-4 text-left text-[13.5px]">
            <p className="flex justify-between"><span className="text-muted">Kode tenant</span><b>{done.tenantCode}</b></p>
            <p className="flex justify-between"><span className="text-muted">Tier pengguna</span><b>{selectedUserTier?.name ?? '—'}</b></p>
            <p className="flex justify-between"><span className="text-muted">Tier storage</span><b>{selectedStorageTier?.name ?? '—'}</b></p>
            <p className="flex justify-between"><span className="text-muted">Modul berbayar</span><b>{modules.length > 0 ? modules.map((k) => catalog?.modules.find((m) => m.moduleKey === k)?.name ?? k).join(', ') : 'Tidak ada (hanya modul non-berbayar)'}</b></p>
            <p className="flex justify-between"><span className="text-muted">Bentuk badan usaha</span><b>{legalEntityType || '—'}</b></p>
            <p className="flex justify-between"><span className="text-muted">Profil perusahaan</span><b>{done.registrationId ? 'Tersimpan' : 'Tidak tersimpan'}</b></p>
            {done.docsTotal > 0 && (
              <p className="flex justify-between"><span className="text-muted">Dokumen terunggah</span><b>{done.docsUploaded} dari {done.docsTotal}</b></p>
            )}
            {priceSummary && !priceSummary.custom && (
              <p className="flex justify-between border-t border-line pt-2">
                <span className="text-muted">Total {cycleLabel} (setelah trial)</span>
                <b>{formatIDR(priceSummary.total)}</b>
              </p>
            )}
            {priceSummary?.custom && (
              <p className="text-muted">Harga khusus — total akan dinegosiasikan dengan Master.</p>
            )}
          </div>
          {done.packageSyncWarning && (
            <div className="rounded-btn border border-amber-200 bg-amber-50 px-4 py-3 text-left text-[13px]">
              <p className="font-bold text-ink">Modul paket belum tersinkron</p>
              <p className="mt-1 text-muted">{done.packageSyncWarning} Atur ulang paket di halaman tenant.</p>
            </div>
          )}
          {done.profileWarning && (
            <div className="rounded-btn border border-amber-200 bg-amber-50 px-4 py-3 text-left text-[13px]">
              <p className="font-bold text-ink">Profil perusahaan tidak tersimpan</p>
              <p className="mt-1 text-muted">{done.profileWarning} Tenant tetap dibuat; lengkapi profil dari halaman Detail Tenant.</p>
            </div>
          )}
          {(done.docsWarning || (done.docsFailed && done.docsFailed.length > 0)) && (
            <div className="rounded-btn border border-amber-200 bg-amber-50 px-4 py-3 text-left text-[13px]">
              <p className="font-bold text-ink">Sebagian dokumen belum terunggah</p>
              {done.docsWarning && <p className="mt-1 text-muted">{done.docsWarning}</p>}
              {done.docsFailed.map((f: { fileName: string; error: string }) => (
                <p key={f.fileName} className="mt-1 text-muted">{f.fileName} — {f.error}</p>
              ))}
              <p className="mt-1 text-muted">Dokumen yang gagal dapat diunggah ulang dari halaman Detail Tenant (tab Dokumen) setelah tersedia.</p>
            </div>
          )}
          {done.logoPending && (
            <div className="rounded-btn border border-line bg-canvas px-4 py-3 text-left text-[13px]">
              <p className="font-bold text-ink">Logo belum terunggah</p>
              <p className="mt-1 text-muted">
                Logo ({logoFile?.name}) baru dicatat — belum ada jalur unggah logo untuk tenant
                baru di sisi Master. Admin tenant dapat mengunggahnya lewat menu Manajemen
                Perusahaan setelah provisioning selesai.
              </p>
            </div>
          )}
          <div className="flex justify-center gap-2">
            <Link href={`/admin/tenants/${done.id}`} className="btn-primary !py-2 text-[13px]">
              Lihat Tenant
            </Link>
            <Link href="/admin/offices" className="btn-ghost !py-2 text-[13px]">Kembali ke Daftar Kantor</Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[720px] space-y-5">
      <div>
        <Link href="/admin/offices" className="mb-3 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-muted hover:text-brand">
          <ArrowLeft className="h-4 w-4" /> Kembali ke Daftar Kantor
        </Link>
        <h1 className="text-[22px] font-bold text-ink">Buat Kantor Baru</h1>
        <p className="text-sm text-muted">Kantor dibuat beserta admin OWNER dan paket langganan. {trialEnabled ? 'Trial gratis 14 hari, tanpa invoice.' : 'Trial sedang dinonaktifkan — langganan langsung aktif.'}</p>
      </div>

      {/* Indikator tahap — klik hanya untuk kembali ke tahap yang sudah dilewati */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {stages.map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => s.n <= maxStage && setStage(s.n)}
            disabled={s.n > maxStage}
            className={cn(
              'flex flex-1 items-center gap-2 whitespace-nowrap rounded-btn border px-3 py-2.5 text-left transition-colors',
              stage === s.n ? 'border-brand bg-brand-50 text-brand-700' : 'border-line text-muted',
              s.n > maxStage && 'opacity-50',
            )}
          >
            <s.icon className="h-4 w-4 shrink-0" />
            <span className="text-[12.5px] font-semibold leading-tight">
              <span className="block text-[10.5px] font-bold uppercase tracking-wide opacity-70">Tahap {s.n}</span>
              {s.label}
            </span>
          </button>
        ))}
      </div>

      <Card className="!p-6 space-y-4">
        {/* ================= TAB 1 — AKUN MASTER ================= */}
        {stage === 1 && (
          <>
            <p className="text-[13px] text-muted">Akun ini menjadi pemilik (OWNER) kantor dan bisa langsung login setelah kantor dibuat.</p>
            <Field label="Nama Lengkap *" error={fieldErrors.adminName}>
              <Input value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="Nama lengkap akun master" maxLength={200} />
            </Field>
            <Field label="Posisi Jabatan *" error={fieldErrors.position}>
              <SmartAutocomplete
                options={positionOptions}
                value={position}
                onChange={(v) => setPosition(v)}
                placeholder="— Pilih posisi jabatan —"
                searchPlaceholder="Ketik untuk mencari jabatan…"
                aria-label="Posisi jabatan"
              />
            </Field>
            {position === POSITION_OTHER && (
              <Field label="Nama Jabatan *" error={fieldErrors.customPosition}>
                <Input value={customPosition} onChange={(e) => setCustomPosition(e.target.value)} placeholder="Tulis nama jabatan" maxLength={100} />
              </Field>
            )}
            <Field label="Email *" error={fieldErrors.adminEmail}>
              <Input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@kantor.id" />
            </Field>
            <Field label="Kata Sandi *" error={fieldErrors.adminPassword}>
              <PasswordInput value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} placeholder="Min. 8 karakter" autoComplete="new-password" />
              <p className="mt-1 text-[12px] text-muted">Kata sandi awal akun admin baru — berbeda dari /perusahaan (mode edit) yang tidak punya field ini.</p>
            </Field>
            <Field label="Nomor HP PIC *" error={fieldErrors.picPhone}>
              <Input value={picPhone} onChange={(e) => setPicPhone(digitsOnly(e.target.value))} placeholder="08xxxxxxxxxx" inputMode="numeric" autoComplete="tel" />
              <p className="mt-1 text-[12px] text-muted">Kontak utama untuk komunikasi terkait pengelolaan perusahaan.</p>
            </Field>
          </>
        )}

        {/* ============ TAB 2 — INFORMASI PERUSAHAAN ============ */}
        {stage === 2 && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nama Perusahaan / Usaha *" error={fieldErrors.companyName}>
                <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Nama perusahaan" maxLength={200} />
              </Field>
              <Field label="Nomor Telepon Perusahaan *" error={fieldErrors.companyPhone}>
                <Input value={companyPhone} onChange={(e) => setCompanyPhone(digitsOnly(e.target.value))} placeholder="08xxxxxxxxxx" inputMode="numeric" />
              </Field>
            </div>
            <p className="-mt-2 text-[12px] text-muted">Subdomain & situs publik dibuat otomatis dari nama perusahaan, mis. <b>sinergi.woork.id</b>.</p>

            {/* Fase 7 tambahan 2: field baru Bagian 2 — tepat setelah Nama Perusahaan/Usaha. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nama Brand / Merek Dagang" optional error={fieldErrors.brandName}>
                <Input value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Merek dagang perusahaan" maxLength={200} />
              </Field>
              <Field label="Website Perusahaan" optional error={fieldErrors.website}>
                <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://perusahaan.com" inputMode="url" maxLength={500} />
              </Field>
            </div>
            <SocialLinksEditor value={socialLinks} onChange={setSocialLinks} error={fieldErrors.socialLinks} />

            <Field label="Jenis Usaha *" error={fieldErrors.businessType}>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['UMKM', 'BADAN_USAHA'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => changeBusinessType(t)}
                    aria-pressed={businessType === t}
                    className={`rounded-card border p-4 text-left transition-colors ${
                      businessType === t
                        ? 'border-brand bg-brand-50 dark:bg-brand-900/20'
                        : 'border-line bg-white dark:bg-slate-900 hover:border-brand/50'
                    }`}
                  >
                    <span className="block text-sm font-semibold text-ink">{BUSINESS_TYPE_LABEL[t]}</span>
                    <span className="mt-0.5 block text-[12px] text-muted">
                      {t === 'UMKM'
                        ? 'Usaha perorangan, UMKM, dan usaha kecil.'
                        : 'PT, PT Perorangan, CV, Yayasan, Koperasi, dan sejenisnya.'}
                    </span>
                  </button>
                ))}
              </div>
            </Field>

            {businessType === 'BADAN_USAHA' && (
              <Field label="Bentuk Badan Usaha *" error={fieldErrors.entityForm}>
                <SmartAutocomplete
                  options={entityData.options}
                  value={entityForm}
                  onChange={(v) => setEntityForm(v)}
                  placeholder="— Pilih bentuk badan usaha —"
                  searchPlaceholder="Ketik untuk mencari bentuk badan usaha…"
                  loading={entityData.loading}
                  error={entityData.error}
                  onRetry={entityData.retry}
                  aria-label="Bentuk badan usaha"
                />
                {legalEntityType && (
                  <p className="mt-1 text-[12px] text-muted">
                    Disimpan sebagai bentuk badan usaha pendaftaran: <b className="text-ink">{legalEntityType}</b>.
                  </p>
                )}
              </Field>
            )}
            {businessType === 'UMKM' && (
              <p className="-mt-2 text-[12px] text-muted">
                Disimpan sebagai bentuk badan usaha pendaftaran: <b className="text-ink">Perseorangan</b>.
              </p>
            )}

            <Field label="Industri *" error={fieldErrors.industry}>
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
                aria-label="Industri"
              />
            </Field>

            {industry === 'LAINNYA' && (
              <Field label="Nama Industri (Lainnya) *" error={fieldErrors.industry}>
                <Input
                  value={customIndustryName}
                  onChange={(e) => setCustomIndustryName(e.target.value)}
                  placeholder="Tulis nama industri"
                  maxLength={200}
                />
                <p className="mt-1 text-[12px] text-muted">
                  Disimpan khusus untuk perusahaan ini (tidak masuk daftar industri global).
                </p>
              </Field>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email Perusahaan" optional>
                <Input type="email" value={companyEmail} onChange={(e) => setCompanyEmail(e.target.value)} placeholder="info@perusahaan.com" />
              </Field>
              <Field label="NIB / identitas badan usaha" optional>
                <Input value={nib} onChange={(e) => setNib(e.target.value)} placeholder="Nomor Induk Berusaha" />
              </Field>
            </div>

            <Field label="Alamat Lengkap" optional>
              <textarea
                className="input min-h-[72px] resize-y"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Nama jalan, nomor gedung/bangunan, blok/nomor unit, RT/RW"
                maxLength={500}
              />
            </Field>

            <RegionPicker
              value={region}
              onChange={(patch) => setRegion((v) => ({ ...v, ...patch }))}
            />
            {fieldErrors.postalCode && <p className="text-[12px] font-medium text-danger">{fieldErrors.postalCode}</p>}

            <Field label="Lokasi Kantor Pusat" optional>
              <MapPicker
                latitude={latitude}
                longitude={longitude}
                onChange={(lat, lng) => {
                  setLatitude(lat);
                  setLongitude(lng);
                }}
              />
              <p className="mt-1 text-[12px] text-muted">Lokasi tidak diambil otomatis — pilih sendiri titik kantor pusat di peta.</p>
            </Field>

            <Field label="Logo Perusahaan" optional>
              <div className="flex flex-wrap items-center gap-3">
                {logoPreview ? (
                  <img src={logoPreview} alt="Logo perusahaan" className="h-16 w-16 rounded-card border border-line bg-white object-contain p-1" />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-card border border-dashed border-line text-[11px] text-muted">
                    Belum ada logo
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept={LOGO_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void pickLogo(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary !py-2 !px-3 text-[13px]"
                    onClick={() => logoInputRef.current?.click()}
                    disabled={uploadingLogo}
                  >
                    {uploadingLogo ? 'Memproses…' : logoFile ? 'Ganti Logo' : 'Upload Logo'}
                  </button>
                  {logoFile && (
                    <button type="button" className="btn-ghost !py-2 !px-3 text-[13px] text-danger" onClick={removeLogo}>
                      Hapus
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 text-[12px] text-muted">
                PNG, JPG, JPEG, atau WebP. Maksimal 2 MB — gambar dikompres otomatis
                (maks 512 × 512 px, target ~1 MB).
                Logo baru dicatat dan diunggah setelah tenant aktif (lihat catatan di Review).
              </p>
              {compressNote && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                  <span>{compressNote}</span>
                  <button
                    type="button"
                    className="font-semibold text-danger hover:underline"
                    onClick={() => compressAbortRef.current?.abort()}
                  >
                    Batalkan
                  </button>
                </p>
              )}
              {logoCompressNote && (
                <p className="mt-1 text-[12px] text-muted">{logoCompressNote}</p>
              )}
            </Field>

            {/* Informasi Pajak (pola CompanyInfoTab — semua opsional) */}
            <div className="rounded-input border border-line p-4 space-y-4">
              <div>
                <h3 className="text-[14px] font-bold text-ink">Informasi Pajak</h3>
                <p className="mt-0.5 text-[13px] text-muted">Semua field opsional — dapat diisi bertahap tanpa menghambat pembuatan kantor.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="NPWP 15 Digit (Format Lama)" optional error={fieldErrors.npwp15}>
                  <Input value={npwp15} onChange={(e) => setNpwp15(digitsOnly(e.target.value).slice(0, 15))} placeholder="15 digit angka" inputMode="numeric" maxLength={15} />
                </Field>
                <Field label="NPWP 16 Digit (Format Baru)" optional error={fieldErrors.npwp16}>
                  <Input value={npwp16} onChange={(e) => setNpwp16(digitsOnly(e.target.value).slice(0, 16))} placeholder="16 digit angka" inputMode="numeric" maxLength={16} />
                </Field>
                <Field label="Tanggal terdaftar sebagai Pengusaha Kena Pajak (PKP)" optional error={fieldErrors.taxDate}>
                  <Input type="date" value={taxDate} onChange={(e) => setTaxDate(e.target.value)} />
                </Field>
                <Field label="Nama Wajib Pajak" optional>
                  <Input value={taxpayerName} onChange={(e) => setTaxpayerName(e.target.value)} placeholder="Nama sesuai dokumen perpajakan" maxLength={200} />
                </Field>
              </div>
              <Field label="Wajib Pajak NPWP" optional>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isTaxpayer}
                    onClick={() => setIsTaxpayer((v) => !v)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${isTaxpayer ? 'bg-brand' : 'bg-slate-300 dark:bg-slate-600'}`}
                  >
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${isTaxpayer ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                  <span className="text-sm text-ink">{isTaxpayer ? 'Ya' : 'Tidak'}</span>
                </div>
              </Field>
            </div>
          </>
        )}

        {/* ============= TAB 3 — DOKUMEN PERUSAHAAN ============= */}
        {stage === 3 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-ink">Dokumen Perusahaan</h2>
              <p className="mt-0.5 text-sm text-muted">
                Daftar dokumen legalitas mengikuti jenis usaha yang dipilih di Tab 2
                ({businessType === 'UMKM' ? 'UMKM' : businessType === 'BADAN_USAHA' ? 'Badan Usaha' : '—'}).
                Foto dikompres otomatis sebelum diunggah agar memenuhi batas.
              </p>
              <p className="mt-2 rounded-input border border-line bg-canvas px-3 py-2 text-[13px] text-muted">
                Dokumen diunggah setelah kantor dibuat, ke arsip pendaftaran tenant baru.
                Foto hanya menerima JPG/PNG (bukan WebP) mengikuti validasi server.
              </p>
              {compressNote && (
                <p className="mt-2 flex flex-wrap items-center gap-2 rounded-input border border-line bg-canvas px-3 py-2 text-[13px] text-muted">
                  <span>{compressNote}</span>
                  <button
                    type="button"
                    className="font-semibold text-danger hover:underline"
                    onClick={() => compressAbortRef.current?.abort()}
                  >
                    Batalkan
                  </button>
                </p>
              )}
            </div>
            {!businessType && (
              <p className="rounded-input border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
                Pilih Jenis Usaha dulu di tab Informasi Perusahaan untuk melihat daftar dokumen yang harus dilengkapi.
              </p>
            )}
            {docDefs.map((def) => (
              <WizardDocCard
                key={def.key}
                def={def}
                files={docFiles[def.key] ?? []}
                labelDraft={docLabels[def.key] ?? ''}
                onLabelChange={(v) => setDocLabels((cur) => ({ ...cur, [def.key]: v }))}
                onPick={(f) => void pickDocFile(def, f)}
                onRemove={(idx) => removeDocFile(def.key, idx)}
              />
            ))}
            {docDefs.length > 0 && (
              <p className="text-[13px] text-muted">
                {totalDocFiles} file dipilih
                {docDefs.some((d) => d.required) &&
                  ` · wajib: ${docDefs.filter((d) => d.required && (docFiles[d.key]?.length ?? 0) > 0).length} dari ${docDefs.filter((d) => d.required).length} jenis terpenuhi`}
                .
              </p>
            )}
          </>
        )}

        {/* ============ TAHAP 4 — PAKET LANGGANAN ============ */}
        {stage === 4 && (
          <>
            <div className="rounded-input border border-line p-4 space-y-3">
              <h3 className="text-[14px] font-bold text-ink">Pilih paket</h3>
              <Field label="Batas jumlah pengguna">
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
              <Field label="Batas storage">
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
              <Field label="Modul berbayar yang dipakai">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {catalog?.modules.map((m) => (
                    <label key={m.moduleKey} className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded accent-[#087BFF]"
                        checked={modules.includes(m.moduleKey)}
                        onChange={() => toggleModule(m.moduleKey)}
                      />
                      <span>
                        <span className="font-semibold">{m.name}</span>
                        <span className="text-muted"> — {m.monthlyPrice !== null ? `${formatIDR(m.monthlyPrice)}/bln` : 'Harga khusus'}</span>
                      </span>
                    </label>
                  ))}
                  {!catalog && <p className="text-[13px] text-muted">Memuat modul…</p>}
                </div>
                <p className="mt-2 text-[12px] text-muted">Modul non-berbayar (Dashboard, Setting, Pengumuman, Tiket, E-Sign, dan lainnya) selalu ikut tanpa biaya.</p>
              </Field>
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

              {priceSummary && (selectedUserTier || selectedStorageTier || modules.length > 0) && (
                <PriceSummaryBox
                  priceSummary={priceSummary}
                  cycleLabel={cycleLabel}
                  ppnPercent={catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}
                  trialNote={
                    trialEnabled
                      ? 'Gratis selama 14 hari trial — tagihan pertama diterbitkan setelah trial berakhir.'
                      : 'Trial dinonaktifkan — langganan langsung aktif. Tagihan perpanjangan diterbitkan 7 hari sebelum periode berakhir.'
                  }
                />
              )}
            </div>
          </>
        )}

        {/* ================= TAHAP 5 — REVIEW ================= */}
        {stage === 5 && (
          <>
            <h2 className="text-[16px] font-bold text-ink">Review Pendaftaran Kantor</h2>
            <p className="text-[13px] text-muted">Periksa kembali semua isian sebelum kantor dibuat. Klik Ubah untuk memperbaiki bagian terkait.</p>

            <ReviewSection title="Akun Master" onEdit={() => goToStage(1)}>
              <ReviewRow label="Nama lengkap" value={adminName} />
              <ReviewRow label="Posisi jabatan" value={picPosition || '—'} />
              <ReviewRow label="Email" value={adminEmail} />
              <ReviewRow label="Nomor HP PIC" value={picPhone} />
              <ReviewRow label="Kata sandi" value="•••••••• (min. 8 karakter)" />
            </ReviewSection>

            <ReviewSection title="Informasi Perusahaan" onEdit={() => goToStage(2)}>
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
              <ReviewRow label="Telepon perusahaan" value={companyPhone} />
              <ReviewRow label="Jenis usaha" value={businessType ? BUSINESS_TYPE_LABEL[businessType as 'UMKM' | 'BADAN_USAHA'] : '—'} />
              <ReviewRow label="Bentuk badan usaha" value={businessType === 'BADAN_USAHA' ? (ENTITY_FORM_LABEL[entityForm as keyof typeof ENTITY_FORM_LABEL] ?? '—') : '—'} />
              <ReviewRow label="Bentuk badan usaha (pendaftaran)" value={legalEntityType || '—'} />
              <ReviewRow label="Industri" value={industry ? (industry === 'LAINNYA' ? customIndustryName || 'Lainnya' : INDUSTRY_LABEL[industry] ?? industry) : '—'} />
              <ReviewRow label="Email perusahaan" value={companyEmail || '—'} />
              <ReviewRow label="NIB" value={nib || '—'} />
              <ReviewRow label="Alamat" value={address || '—'} />
              <ReviewRow label="Wilayah" value={[region.province, region.city, region.district, region.village].filter(Boolean).join(', ') || '—'} />
              <ReviewRow label="Kode pos" value={region.postalCode || '—'} />
              <ReviewRow label="Lokasi (lat, lng)" value={latitude !== null && longitude !== null ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}` : '—'} />
              <ReviewRow label="Logo" value={logoFile ? `${logoFile.name} (${formatBytes(logoFile.size)})${logoCompressNote ? ` — ${logoCompressNote}` : ''} — dicatat, diunggah setelah tenant aktif` : '—'} />
              <ReviewRow label="NPWP 15 / 16 digit" value={`${npwp15 || '—'} / ${npwp16 || '—'}`} />
              <ReviewRow label="Tanggal terdaftar PKP" value={taxDate || '—'} />
              <ReviewRow label="Nama wajib pajak" value={taxpayerName || '—'} />
              <ReviewRow label="Wajib pajak NPWP" value={isTaxpayer ? 'Ya' : 'Tidak'} />
            </ReviewSection>

            <ReviewSection title="Dokumen Perusahaan" onEdit={() => goToStage(3)}>
              {docDefs.length === 0 && <ReviewRow label="Dokumen" value="—" />}
              {docDefs.map((def) => {
                const list = docFiles[def.key] ?? [];
                return (
                  <ReviewRow
                    key={def.key}
                    label={`${def.label}${def.required ? ' (wajib)' : ''}`}
                    value={list.length > 0 ? list.map((d) => `${d.file.name} (${formatBytes(d.originalSize)}${d.file.size < d.originalSize ? ` → ${formatBytes(d.file.size)}` : ''})`).join(', ') : 'Belum diunggah'}
                  />
                );
              })}
              <p className="pt-1 text-[12px] text-muted">
                Dokumen diunggah ke arsip pendaftaran setelah kantor dibuat. Logo tidak ikut
                terunggah pada tahap ini (lihat catatan di atas).
              </p>
            </ReviewSection>

            <ReviewSection title="Paket Langganan" onEdit={() => goToStage(4)}>
              <ReviewRow label="Batas pengguna" value={selectedUserTier?.name ?? '—'} />
              <ReviewRow label="Batas storage" value={selectedStorageTier?.name ?? '—'} />
              <ReviewRow label="Modul" value={modules.length > 0 ? modules.map((k) => catalog?.modules.find((m) => m.moduleKey === k)?.name ?? k).join(', ') : '—'} />
              <ReviewRow label="Siklus pembayaran" value={billingCycle === 'YEARLY' ? 'Tahunan (hemat 2 bulan)' : 'Bulanan'} />
              <ReviewRow label="Mulai dengan" value={trialEnabled ? 'Trial 14 hari' : 'Langsung berlangganan'} />
              {priceSummary && (selectedUserTier || selectedStorageTier || modules.length > 0) && (
                <div className="mt-2">
                  <PriceSummaryBox
                    priceSummary={priceSummary}
                    cycleLabel={cycleLabel}
                    ppnPercent={catalog ? Math.round((catalog.settings.ppnRateBps ?? 1100) / 100) : 11}
                    trialNote={null}
                  />
                </div>
              )}
            </ReviewSection>
          </>
        )}

        {/* Navigasi tahap */}
        <div className="flex justify-between pt-2">
          <button
            type="button"
            onClick={() => setStage((s) => Math.max(1, s - 1) as Stage)}
            disabled={stage === 1 || busy}
            className="btn-ghost !py-2 text-[13px] disabled:opacity-40"
          >
            Kembali
          </button>
          {stage < 4 ? (
            <button type="button" onClick={() => nextFrom(stage)} className="btn-primary !py-2 text-[13px]">
              Lanjut <ArrowRight className="h-4 w-4" />
            </button>
          ) : stage === 4 ? (
            <button type="button" onClick={() => { if (validPackage()) goToStage(5); }} className="btn-primary !py-2 text-[13px]">
              Lihat Review <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button type="button" onClick={() => void submit()} disabled={busy} className="btn-primary !py-2 text-[13px] disabled:opacity-60">
              {busy
                ? submitPhase === 'uploading-docs'
                  ? 'Mengunggah dokumen…'
                  : 'Membuat kantor…'
                : 'Buat Kantor'}
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Kartu upload dokumen wizard — pola DocumentUploadCard, tapi file    */
/* hanya disimpan di state (belum ada tenant); upload fisik terjadi    */
/* pada submit tahap 2 (lihat submit()).                              */
/* ------------------------------------------------------------------ */

function WizardDocCard({
  def,
  files,
  labelDraft,
  onLabelChange,
  onPick,
  onRemove,
}: {
  def: DocTypeDef;
  files: WizardDocFile[];
  labelDraft: string;
  onLabelChange: (v: string) => void;
  onPick: (f: File) => void;
  onRemove: (idx: number) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const accept = def.category === 'PDF' ? 'application/pdf' : PHOTO_ACCEPT;
  const hasDoc = files.length > 0;

  return (
    <div className="rounded-card border border-line bg-white p-4 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">
            {def.label}{' '}
            <span className={def.required ? 'badge-red ml-1' : 'badge-gray ml-1'}>
              {def.required ? 'Wajib' : 'Opsional'}
            </span>
          </p>
          <p className="mt-0.5 text-[12px] text-muted">
            {def.category === 'PDF' ? 'PDF' : 'Foto (JPG, PNG)'} · maks{' '}
            {formatBytes(def.maxBytes)}
            {def.multiple ? ' per file' : ''}
            {def.hint ? ` · ${def.hint}` : ''}
          </p>
        </div>
        <span className={hasDoc ? 'badge-green' : 'badge-amber'}>
          {hasDoc ? `${files.length} dipilih` : 'Belum dipilih'}
        </span>
      </div>

      {files.map((d, i) => (
        <div
          key={`${d.file.name}-${i}`}
          className="mt-3 flex items-center gap-3 rounded-input border border-line bg-slate-50/60 p-2.5 dark:bg-slate-800/40"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-line bg-white text-[11px] font-bold text-danger dark:bg-slate-900">
            {d.file.type === 'application/pdf' ? 'PDF' : 'IMG'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink" title={d.file.name}>
              {d.file.name}
            </p>
            <p className="truncate text-[12px] text-muted">
              {d.label ? `${d.label} · ` : ''}
              {formatBytes(d.originalSize)}
              {d.file.size < d.originalSize
                ? ` → ${formatBytes(d.file.size)} (dikompres${(d.savingsPercent ?? 0) > 0 ? `, hemat ${d.savingsPercent}%` : ''})`
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost !py-1 !px-2 text-[12px] text-danger"
            onClick={() => onRemove(i)}
            aria-label={`Hapus ${d.file.name}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}

      <div className="mt-3 space-y-2">
        {def.labelPrompt && def.labelOptions && (
          <select
            className="input"
            value={labelDraft}
            onChange={(e) => onLabelChange(e.target.value)}
          >
            <option value="">— Pilih {def.labelPrompt.toLowerCase()} —</option>
            {def.labelOptions.map((o) => (
              <option key={o} value={o}>
                {o === 'LUAR' ? 'Luar' : 'Dalam'}
              </option>
            ))}
          </select>
        )}
        {def.labelPrompt && !def.labelOptions && (
          <input
            className="input"
            value={labelDraft}
            onChange={(e) => onLabelChange(e.target.value)}
            placeholder={def.labelPrompt}
            maxLength={100}
          />
        )}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPick(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="btn-secondary !py-2 !px-3 text-[13px]"
          onClick={() => inputRef.current?.click()}
        >
          {hasDoc ? (def.multiple ? 'Tambah Dokumen' : 'Ganti Dokumen') : 'Pilih Dokumen'}
        </button>
      </div>
      {!def.multiple && hasDoc && (
        <p className="mt-2 text-[12px] text-muted">
          Untuk mengganti, pilih file baru — file lama diganti.
        </p>
      )}
    </div>
  );
}

function PriceSummaryBox({
  priceSummary,
  cycleLabel,
  ppnPercent,
  trialNote,
}: {
  priceSummary: { items: { label: string; amount: number | null }[]; base: number; ppn: number; total: number; custom: boolean };
  cycleLabel: string;
  ppnPercent: number;
  trialNote: string | null;
}) {
  return (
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
            <span>PPN ({ppnPercent}%)</span>
            <span>{formatIDR(priceSummary.ppn)}</span>
          </p>
          <p className="mt-2 flex justify-between border-t border-line pt-2 font-bold text-ink">
            <span>Total {cycleLabel}</span>
            <span>{formatIDR(priceSummary.total)}</span>
          </p>
          {trialNote && <p className="mt-1 text-muted">{trialNote}</p>}
        </>
      )}
    </div>
  );
}
