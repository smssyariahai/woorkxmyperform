'use client';

// Bidang dokumen pendaftaran Jalur B — SATU SUMBER (Fase 6).
// Dipakai RegistrationForm (/register + resubmit) DAN wizard publik baru.
// Sebelumnya seluruh logika ini hidup di RegistrationForm saja; dipindah ke
// sini tanpa perubahan perilaku (kompresi gambar profil IDENTITY Fase 3,
// batas 10 MB/file, PDF/JPG/PNG) supaya wizard tidak menduplikasi field
// manual (Q4). State file dimiliki hook useRegistrationDocuments;
// validasi langkah dipakai kedua pemakai lewat validateRegistrationDocuments.
import { useEffect, useState } from 'react';
import { Field } from '@/components/ui/input';
import { compressImageWithProfile } from '@/lib/perusahaan/compress-client';
import { formatBytes } from '@/lib/perusahaan/constants';

export const IDENTITY_DOC_TYPES = [
  { value: 'NIB', label: 'NIB (Nomor Induk Berusaha)' },
  { value: 'AKTA', label: 'Akta Pendirian' },
  { value: 'SK_KEMENKUMHAM', label: 'SK Kemenkumham' },
];
export const COOPERATIVE_DOC_TYPES = [
  { value: 'SK_KOPERASI', label: 'SK Pengesahan Koperasi' },
  { value: 'AKTA_KOPERASI', label: 'Akta Koperasi' },
];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png'];

export const DOC_TYPE_LABELS: Record<string, string> = {
  COMPANY_IDENTITY: 'Identitas perusahaan',
  PIC_KTP: 'KTP penanggung jawab',
  NPWP: 'NPWP',
  COOPERATIVE: 'Dokumen koperasi',
  SUPPORTING: 'Dokumen pendukung',
  POWER_OF_ATTORNEY: 'Surat Kuasa Pendaftaran',
};

export function fileLabel(f: File | null): string {
  if (!f) return 'Belum diunggah';
  return `${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)`;
}

export function identityDocTypeLabel(v: string): string {
  return IDENTITY_DOC_TYPES.find((o) => o.value === v)?.label ?? v;
}

export function cooperativeDocTypeLabel(v: string): string {
  return COOPERATIVE_DOC_TYPES.find((o) => o.value === v)?.label ?? v;
}

function fileExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

export function validFile(f: File): string | null {
  if (f.size > MAX_FILE_BYTES) return `Ukuran file ${f.name} melebihi 10 MB.`;
  if (!ALLOWED_EXTS.includes(fileExt(f.name))) return `File ${f.name} harus berformat PDF, JPG, atau PNG.`;
  return null;
}

export interface RegistrationExistingDocument {
  id: string;
  docType: string;
  docSubtype: string | null;
  fileName: string;
  fileSize: number;
}

export interface RegistrationDocumentsValue {
  identityDocType: string;
  identityDoc: File | null;
  ktpDoc: File | null;
  npwpStatus: 'HAS_NPWP' | 'NO_NPWP';
  npwpDoc: File | null;
  npwpStatement: string;
  cooperativeDocType: string;
  cooperativeDoc: File | null;
  supportingDocs: File[];
  /**
   * Surat Kuasa Pendaftaran — hanya dipakai bila posisi jabatan Akun
   * Master adalah Staff atau Lainnya (lihat powerOfAttorneyRequired* di
   * lib/perusahaan/constants.ts). Field upload-nya dirender di langkah
   * Akun Master (di bawah Posisi Jabatan), bukan di langkah Dokumen.
   */
  powerOfAttorneyDoc: File | null;
}

export interface RegistrationDocumentsApi extends RegistrationDocumentsValue {
  setIdentityDocType: (v: string) => void;
  setIdentityDoc: (f: File | null) => void;
  setKtpDoc: (f: File | null) => void;
  setNpwpStatus: (v: 'HAS_NPWP' | 'NO_NPWP') => void;
  setNpwpDoc: (f: File | null) => void;
  setNpwpStatement: (v: string) => void;
  setCooperativeDocType: (v: string) => void;
  setCooperativeDoc: (f: File | null) => void;
  setSupportingDocs: (f: File[]) => void;
  setPowerOfAttorneyDoc: (f: File | null) => void;
  /** Jumlah kompresi gambar yang masih berjalan (tombol Lanjut/Kirim nonaktif). */
  processingFiles: number;
  /** Catatan per field ("Mengompres… 40%", "Dikompres: … hemat …%"). */
  fileNotes: Record<string, string>;
  /** Error validasi file dari pemilih (mis. magic bytes tidak cocok). */
  docErrors: Record<string, string>;
  pickRegFile: (key: string, file: File | null, setFile: (f: File | null) => void) => Promise<void>;
  pickSupportingFiles: (files: File[]) => Promise<void>;
  clearDocError: (key: string) => void;
}

/** Validasi langkah dokumen (dipakai /register + wizard — sama persis).
 *  powerOfAttorneyRequired = true bila posisi jabatan Akun Master adalah
 *  Staff atau Lainnya — Surat Kuasa Pendaftaran wajib diunggah. */
export function validateRegistrationDocuments(
  d: RegistrationDocumentsValue,
  isCooperative: boolean,
  powerOfAttorneyRequired = false,
  businessType?: string | null,
): Record<string, string> {
  const e: Record<string, string> = {};
  if (powerOfAttorneyRequired && !d.powerOfAttorneyDoc) {
    e.powerOfAttorneyDoc = 'Surat Kuasa Pendaftaran wajib diunggah bila pendaftar berposisi Staff atau Lainnya.';
  } else if (d.powerOfAttorneyDoc) {
    const m = validFile(d.powerOfAttorneyDoc);
    if (m) e.powerOfAttorneyDoc = m;
  }
  if (!d.identityDoc) e.identityDoc = 'Dokumen identitas perusahaan wajib diunggah.';
  else {
    const m = validFile(d.identityDoc);
    if (m) e.identityDoc = m;
  }
  // Aturan dokumen per Jenis Usaha: UMKM memakai NIB sebagai dokumen
  // identitas (Akta/SK Kemenkumham hanya untuk badan usaha). Dicek
  // setelah keberadaan/keabsahan file supaya pesan "wajib diunggah" /
  // "file tidak valid" tidak tertimpa bila file-nya memang bermasalah.
  if (businessType === 'UMKM' && d.identityDocType !== 'NIB' && !e.identityDoc) {
    e.identityDoc = 'Usaha Perorangan/UMKM memakai NIB sebagai dokumen identitas perusahaan.';
  }
  if (!d.ktpDoc) e.ktpDoc = 'KTP penanggung jawab wajib diunggah.';
  else {
    const m = validFile(d.ktpDoc);
    if (m) e.ktpDoc = m;
  }
  if (d.npwpStatus === 'HAS_NPWP') {
    if (!d.npwpDoc) e.npwpDoc = 'NPWP perusahaan wajib diunggah.';
    else {
      const m = validFile(d.npwpDoc);
      if (m) e.npwpDoc = m;
    }
  } else if (d.npwpStatement.trim().length < 10) {
    e.npwpStatement = 'Pernyataan tidak memiliki NPWP minimal 10 karakter.';
  }
  if (isCooperative) {
    if (!d.cooperativeDoc) e.cooperativeDoc = 'Dokumen koperasi wajib diunggah.';
    else {
      const m = validFile(d.cooperativeDoc);
      if (m) e.cooperativeDoc = m;
    }
  }
  if (d.supportingDocs.length > 3) e.supportingDocs = 'Dokumen pendukung maksimal 3 file.';
  else {
    for (const f of d.supportingDocs) {
      const m = validFile(f);
      if (m) {
        e.supportingDocs = m;
        break;
      }
    }
  }
  return e;
}

export function useRegistrationDocuments(initial?: Partial<RegistrationDocumentsValue>): RegistrationDocumentsApi {
  const [identityDocType, setIdentityDocType] = useState(initial?.identityDocType ?? 'NIB');
  const [identityDoc, setIdentityDoc] = useState<File | null>(initial?.identityDoc ?? null);
  const [ktpDoc, setKtpDoc] = useState<File | null>(initial?.ktpDoc ?? null);
  const [npwpStatus, setNpwpStatus] = useState<'HAS_NPWP' | 'NO_NPWP'>(initial?.npwpStatus ?? 'HAS_NPWP');
  const [npwpDoc, setNpwpDoc] = useState<File | null>(initial?.npwpDoc ?? null);
  const [npwpStatement, setNpwpStatement] = useState(initial?.npwpStatement ?? '');
  const [cooperativeDocType, setCooperativeDocType] = useState(initial?.cooperativeDocType ?? 'SK_KOPERASI');
  const [cooperativeDoc, setCooperativeDoc] = useState<File | null>(initial?.cooperativeDoc ?? null);
  const [supportingDocs, setSupportingDocs] = useState<File[]>(initial?.supportingDocs ?? []);
  const [powerOfAttorneyDoc, setPowerOfAttorneyDoc] = useState<File | null>(initial?.powerOfAttorneyDoc ?? null);
  const [processingFiles, setProcessingFiles] = useState(0);
  const [fileNotes, setFileNotes] = useState<Record<string, string>>({});
  const [docErrors, setDocErrors] = useState<Record<string, string>>({});

  function setFileNote(key: string, note: string) {
    setFileNotes((cur) => ({ ...cur, [key]: note }));
  }
  function setDocError(key: string, message: string) {
    setDocErrors((cur) => ({ ...cur, [key]: message }));
  }
  function clearDocError(key: string) {
    setDocErrors((cur) => {
      if (!(key in cur)) return cur;
      const next = { ...cur };
      delete next[key];
      return next;
    });
  }

  /** Pilih satu file dokumen Jalur B (gambar -> kompresi profil IDENTITY). */
  async function pickRegFile(
    key: string,
    file: File | null,
    setFile: (f: File | null) => void,
  ) {
    if (!file) {
      setFile(null);
      setFileNote(key, '');
      return;
    }
    clearDocError(key);
    // PDF (dan non-gambar lain) dilewatkan apa adanya — kompresi hanya
    // untuk gambar; validasi ukuran/ekstensi tetap jalan di validasi langkah.
    if (!file.type.startsWith('image/')) {
      setFile(file);
      setFileNote(key, '');
      return;
    }
    setProcessingFiles((n) => n + 1);
    setFileNote(key, 'Mengompres… 0%');
    try {
      const res = await compressImageWithProfile(file, 'IDENTITY', {
        maxBytes: MAX_FILE_BYTES,
        onProgress: (p) => setFileNote(key, `Mengompres… ${p}%`),
      });
      if (res.inputTooLarge) {
        // Di atas 20 MB: biarkan file asli; validasi langkah menolak (>10 MB).
        setFile(file);
        setFileNote(key, '');
        return;
      }
      setFile(res.file);
      setFileNote(
        key,
        res.wasCompressed
          ? `Dikompres: ${formatBytes(res.originalSize)} → ${formatBytes(res.compressedSize)} (hemat ${res.savingsPercent}%)`
          : '',
      );
    } catch (e) {
      // Magic bytes tidak cocok (bukan JPG/PNG/WebP asli) -> tolak file.
      setFile(null);
      setFileNote(key, '');
      setDocError(key, e instanceof Error ? e.message : 'File gambar tidak valid.');
    } finally {
      setProcessingFiles((n) => Math.max(0, n - 1));
    }
  }

  /** Pilih dokumen pendukung (maks 3) — gambar dikompres, PDF dilewatkan. */
  async function pickSupportingFiles(files: File[]) {
    clearDocError('supportingDocs');
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) {
      setSupportingDocs(files);
      setFileNote('supportingDocs', '');
      return;
    }
    setProcessingFiles((n) => n + 1);
    setFileNote('supportingDocs', `Mengompres ${images.length} gambar…`);
    try {
      let saved = 0;
      let origTotal = 0;
      const out = await Promise.all(
        files.map(async (f) => {
          if (!f.type.startsWith('image/')) return f;
          const res = await compressImageWithProfile(f, 'IDENTITY', {
            maxBytes: MAX_FILE_BYTES,
          });
          origTotal += res.originalSize;
          saved += res.originalSize - res.compressedSize;
          return res.file;
        }),
      );
      setSupportingDocs(out);
      setFileNote(
        'supportingDocs',
        saved > 0
          ? `Dikompres: ${formatBytes(origTotal)} → ${formatBytes(origTotal - saved)} (hemat ${Math.round((saved / origTotal) * 100)}%)`
          : '',
      );
    } catch (e) {
      setSupportingDocs(files);
      setFileNote('supportingDocs', '');
      setDocError('supportingDocs', e instanceof Error ? e.message : 'File gambar tidak valid.');
    } finally {
      setProcessingFiles((n) => Math.max(0, n - 1));
    }
  }

  return {
    identityDocType,
    identityDoc,
    ktpDoc,
    npwpStatus,
    npwpDoc,
    npwpStatement,
    cooperativeDocType,
    cooperativeDoc,
    supportingDocs,
    powerOfAttorneyDoc,
    setIdentityDocType,
    setIdentityDoc,
    setKtpDoc,
    setNpwpStatus,
    setNpwpDoc,
    setNpwpStatement,
    setCooperativeDocType,
    setCooperativeDoc,
    setSupportingDocs,
    setPowerOfAttorneyDoc,
    processingFiles,
    fileNotes,
    docErrors,
    pickRegFile,
    pickSupportingFiles,
    clearDocError,
  };
}

/** Tampilan langkah Dokumen (dipakai /register + wizard — sama persis). */
export function RegistrationDocumentsFields({
  docs,
  errors,
  isCooperative,
  businessType,
  existingDocuments,
  showResubmitNote,
}: {
  docs: RegistrationDocumentsApi;
  errors: Record<string, string>;
  isCooperative: boolean;
  /**
   * Jenis Usaha ('UMKM' | 'BADAN_USAHA'); null = belum dipilih / tidak
   * diketahui. UMKM memakai NIB sebagai dokumen identitas — pilihan Akta /
   * SK Kemenkumham disembunyikan dan nilainya dipaksa ke NIB.
   */
  businessType?: string | null;
  existingDocuments?: RegistrationExistingDocument[];
  showResubmitNote?: boolean;
}) {
  // Aturan dokumen per Jenis Usaha: usaha perorangan/UMKM memakai NIB
  // (Akta/SK Kemenkumham hanya untuk badan usaha). Bila tipe berubah ke
  // UMKM setelah Akta/SK sempat dipilih, paksa kembali ke NIB.
  const identityDocOptions =
    businessType === 'UMKM'
      ? IDENTITY_DOC_TYPES.filter((o) => o.value === 'NIB')
      : IDENTITY_DOC_TYPES;
  useEffect(() => {
    if (businessType === 'UMKM' && docs.identityDocType !== 'NIB') {
      docs.setIdentityDocType('NIB');
    }
  }, [businessType, docs.identityDocType]);
  return (
    <div className="mt-6 space-y-3">
      <h2 className="text-[16px] font-bold text-ink">Dokumen Verifikasi</h2>
      <p className="text-[13px] text-muted">
        Maksimal 10 MB per file, format PDF, JPG, atau PNG. KTP penanggung jawab hanya dibuka oleh Master Administrator untuk verifikasi.
      </p>
      {showResubmitNote && existingDocuments && existingDocuments.length > 0 && (
        <div className="rounded-input border border-line px-4 py-3 text-[13px]">
          <p className="font-bold text-ink">Dokumen sebelumnya (akan diganti)</p>
          <p className="mt-1 text-muted">Dokumen lama akan diganti dengan unggahan baru di bawah ini — unggah ulang semua dokumen wajib.</p>
          <ul className="mt-2 space-y-1">
            {existingDocuments.map((d) => (
              <li key={d.id} className="flex justify-between gap-2">
                <span className="text-ink">{DOC_TYPE_LABELS[d.docType] ?? d.docType} — {d.fileName}</span>
                <span className="shrink-0 text-muted">{(d.fileSize / 1024).toFixed(0)} KB</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label="Dokumen identitas perusahaan" error={errors.identityDoc}>
        <select className="input" value={docs.identityDocType} onChange={(e) => docs.setIdentityDocType(e.target.value)}>
          {identityDocOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          className="input mt-2"
          onChange={(e) => void docs.pickRegFile('identityDoc', e.target.files?.[0] ?? null, docs.setIdentityDoc)}
        />
        {docs.identityDoc && <p className="mt-1 text-[12px] text-muted">{docs.identityDoc.name} ({(docs.identityDoc.size / 1024 / 1024).toFixed(2)} MB)</p>}
        {docs.fileNotes.identityDoc && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.identityDoc}</p>}
      </Field>
      <Field label="KTP penanggung jawab" error={errors.ktpDoc}>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          className="input"
          onChange={(e) => void docs.pickRegFile('ktpDoc', e.target.files?.[0] ?? null, docs.setKtpDoc)}
        />
        {docs.ktpDoc && <p className="mt-1 text-[12px] text-muted">{docs.ktpDoc.name} ({(docs.ktpDoc.size / 1024 / 1024).toFixed(2)} MB)</p>}
        {docs.fileNotes.ktpDoc && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.ktpDoc}</p>}
      </Field>
      <Field label="NPWP perusahaan" error={errors.npwpDoc || errors.npwpStatement}>
        <div className="space-y-2">
          {([
            { value: 'HAS_NPWP', label: 'Perusahaan memiliki NPWP — unggah file NPWP' },
            { value: 'NO_NPWP', label: 'Perusahaan belum memiliki NPWP — tulis pernyataan' },
          ] as const).map((o) => (
            <label key={o.value} className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer">
              <input type="radio" name="npwpStatus" className="h-4 w-4 accent-[#087BFF]" checked={docs.npwpStatus === o.value} onChange={() => docs.setNpwpStatus(o.value)} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
        {docs.npwpStatus === 'HAS_NPWP' ? (
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            className="input mt-2"
            onChange={(e) => void docs.pickRegFile('npwpDoc', e.target.files?.[0] ?? null, docs.setNpwpDoc)}
          />
        ) : (
          <textarea
            className="input mt-2 min-h-[56px] resize-y"
            placeholder="Tulis pernyataan bahwa perusahaan belum memiliki NPWP (minimal 10 karakter)"
            value={docs.npwpStatement}
            onChange={(e) => docs.setNpwpStatement(e.target.value)}
          />
        )}
        {docs.npwpDoc && docs.npwpStatus === 'HAS_NPWP' && <p className="mt-1 text-[12px] text-muted">{docs.npwpDoc.name} ({(docs.npwpDoc.size / 1024 / 1024).toFixed(2)} MB)</p>}
        {docs.fileNotes.npwpDoc && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.npwpDoc}</p>}
      </Field>
      {isCooperative && (
        <Field label="Dokumen koperasi" error={errors.cooperativeDoc}>
          <select className="input" value={docs.cooperativeDocType} onChange={(e) => docs.setCooperativeDocType(e.target.value)}>
            {COOPERATIVE_DOC_TYPES.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            className="input mt-2"
            onChange={(e) => void docs.pickRegFile('cooperativeDoc', e.target.files?.[0] ?? null, docs.setCooperativeDoc)}
          />
          {docs.cooperativeDoc && <p className="mt-1 text-[12px] text-muted">{docs.cooperativeDoc.name} ({(docs.cooperativeDoc.size / 1024 / 1024).toFixed(2)} MB)</p>}
          {docs.fileNotes.cooperativeDoc && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.cooperativeDoc}</p>}
        </Field>
      )}
      <Field label="Dokumen pendukung" optional error={errors.supportingDocs}>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          multiple
          className="input"
          onChange={(e) => void docs.pickSupportingFiles(Array.from(e.target.files ?? []).slice(0, 3))}
        />
        <p className="mt-1 text-[12px] text-muted">Opsional, maksimal 3 file — contoh: surat domisili.</p>
        {docs.supportingDocs.map((f) => (
          <p key={f.name} className="mt-1 text-[12px] text-muted">{f.name} ({(f.size / 1024 / 1024).toFixed(2)} MB)</p>
        ))}
        {docs.fileNotes.supportingDocs && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.supportingDocs}</p>}
      </Field>
    </div>
  );
}

/**
 * Field upload Surat Kuasa Pendaftaran — dirender di langkah Akun Master,
 * TEPAT di bawah field Posisi Jabatan, hanya bila posisi yang dipilih
 * adalah Staff atau Lainnya (pemanggil yang memutuskan tampil/tidak).
 * Aturan file sama dengan dokumen pendaftaran lain (PDF/JPG/PNG, maks
 * 10 MB; gambar dikompres profil IDENTITY via pickRegFile).
 */
export function PowerOfAttorneyField({
  docs,
  error,
  existingFileName,
}: {
  docs: RegistrationDocumentsApi;
  error?: string;
  /** Nama file surat kuasa sebelumnya (mode kirim ulang — wajib unggah ulang). */
  existingFileName?: string;
}) {
  return (
    <Field label="Surat Kuasa Pendaftaran" error={error}>
      <input
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        className="input"
        onChange={(e) => void docs.pickRegFile('powerOfAttorneyDoc', e.target.files?.[0] ?? null, docs.setPowerOfAttorneyDoc)}
      />
      <p className="mt-1 text-[12px] text-muted">
        Surat kuasa pendaftaran yang ditandatangani petugas berwenang (C level) — maksimal 10 MB, format PDF, JPG, atau PNG.
      </p>
      {existingFileName && !docs.powerOfAttorneyDoc && (
        <p className="mt-1 text-[12px] text-muted">Dokumen sebelumnya: {existingFileName} — unggah ulang untuk menggantinya.</p>
      )}
      {docs.powerOfAttorneyDoc && <p className="mt-1 text-[12px] text-muted">{docs.powerOfAttorneyDoc.name} ({(docs.powerOfAttorneyDoc.size / 1024 / 1024).toFixed(2)} MB)</p>}
      {docs.fileNotes.powerOfAttorneyDoc && <p className="mt-1 text-[12px] text-muted">{docs.fileNotes.powerOfAttorneyDoc}</p>}
    </Field>
  );
}
