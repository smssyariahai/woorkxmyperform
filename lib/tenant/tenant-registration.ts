// lib/tenant/tenant-registration.ts — Jalur B pendaftaran tenant (Bab 7.1).
// Server-only. Pendaftaran baru TIDAK membuat tenant atau provisioning —
// semua data tersimpan di master DB sebagai TenantRegistration. Provisioning
// terjadi di Fase 3 (saat Master menyetujui). SATU pengecualian: sejak
// 2026-12-03 pendaftaran MEMBUAT akun PlatformUser pendaftar (best-effort,
// login-lihat-status) — akun itu yang dipakai Master saat approve (tanpa
// duplikat) dan pendaftar untuk login melihat status.
// Email konfirmasi TIDAK dikirim di Fase 2: lib/mailer.ts hanya punya
// pengirim khusus pengumuman (sendAnnouncementEmail), bukan pengirim generik
// yang bisa dipakai ulang — tautan status + token ditampilkan di layar sukses.
import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { randomUUID } from 'crypto';
import { mkdir, rm, writeFile } from 'fs/promises';
import { basename, join } from 'path';
import { masterPrisma } from '@/lib/tenant/master';
import {
  isCooperativeEntity,
  normalizeLegalEntityType,
} from '@/lib/tenant/legal-entity';
import {
  computeBasePrice,
  getBillingSettings,
  validatePackageSelection,
} from '@/lib/pricing-catalog';
import { verifyTurnstile } from '@/lib/system-settings';
import { hashPassword } from '@/lib/password';
import { hashToken, tokenMatchesHash } from '@/lib/token-hash';
import { sendRegistrationNoticeEmail } from '@/lib/mailer';
import {
  deriveRegistrationIdempotencyKey,
  normalizeIdempotencyKey,
  randomIdempotencyKey,
} from '@/lib/tenant/provisioning-idempotency';
import {
  MAX_BRAND_NAME_LENGTH,
  normalizeSocialLinks,
  normalizeWebsite,
  socialLinksToJson,
  type SocialLink,
} from '@/lib/perusahaan/company-fields';
import {
  POSITIONS,
  POSITION_OTHER,
  powerOfAttorneyRequiredForAdminPosition,
} from '@/lib/perusahaan/constants';

/** Tiga persetujuan terpisah (Fase 6) — ketiganya wajib true saat kirim. */
export interface RegistrationConsents {
  terms?: boolean;
  privacy?: boolean;
  package?: boolean;
}

// Fase 2 Company Management 2.1 (Q8): 24 kode bentuk badan usaha disimpan
// apa adanya (LEGAL_ENTITY_TYPES kini = 24 kode, lihat
// lib/tenant/legal-entity.ts). Alias legacy lama ('Koperasi' dsb.)
// dinormalisasi saat validasi, jadi gerbang dokumen Koperasi memeriksa
// kode 'KOPERASI' (bukan label lama 'Koperasi').

export const MAX_REGISTRATION_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const REGISTRATION_UPLOAD_DIR = join(
  process.cwd(),
  'uploads',
  'registrations',
);

/** Ekstensi -> MIME yang diizinkan untuk dokumen pendaftaran. */
const REGISTRATION_ALLOWED_FILES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

/** Ekstensi yang selalu ditolak, di posisi mana pun pada nama file. */
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.js', '.mjs', '.ts', '.php', '.py',
  '.rb', '.pl', '.com', '.scr', '.msi', '.jar', '.war', '.apk', '.vbs', '.wsf',
  '.html', '.htm', '.svg', '.zip', '.rar', '.7z', '.tar', '.gz',
]);

function sanitizeFileName(originalName: string): string | null {
  const base = basename(originalName.replace(/\\/g, '/')).trim();
  if (!base || base === '.' || base === '..') return null;
  const cleaned = base.replace(/[^A-Za-z0-9._\-() ]+/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned;
}

/**
 * Validasi file dokumen pendaftaran. Mengembalikan { error } bila ditolak,
 * atau { ext, mime } bila diterima. Pola lib/earsip/server.ts, tapi set
 * yang dibatasi: hanya PDF/JPG/PNG (E-Arsip membolehkan DOC/XLS).
 */
export function validateRegistrationFile(
  file: File,
  buffer: Buffer,
): { error?: string; ext?: string; mime?: string } {
  if (file.size === 0 || buffer.length === 0) return { error: 'File kosong.' };
  if (
    file.size > MAX_REGISTRATION_FILE_BYTES ||
    buffer.length > MAX_REGISTRATION_FILE_BYTES
  ) {
    return { error: 'Ukuran file maksimal 10 MB.' };
  }
  const safeName = sanitizeFileName(file.name);
  if (!safeName) return { error: 'Nama file tidak valid.' };
  const parts = safeName.toLowerCase().split('.');
  if (parts.length < 2) return { error: 'File harus memiliki ekstensi.' };
  for (const seg of parts.slice(1)) {
    if (BLOCKED_EXTENSIONS.has(`.${seg}`)) {
      return { error: 'Jenis file ini tidak diizinkan.' };
    }
  }
  const ext = `.${parts[parts.length - 1]}`;
  const mime = REGISTRATION_ALLOWED_FILES[ext];
  if (!mime) {
    return {
      error: 'Tipe file tidak diizinkan. Hanya PDF, JPG, dan PNG.',
    };
  }
  if (file.type && file.type !== mime) {
    // Browser kadang mengirim MIME generik/kosong — hanya tolak bila jelas berbeda.
    if (file.type !== 'application/octet-stream') {
      return { error: 'Tipe file (MIME) tidak cocok dengan ekstensinya.' };
    }
  }
  // Magic bytes: isi harus cocok dengan tipe yang diklaim.
  const magicOk =
    ext === '.pdf'
      ? buffer.subarray(0, 5).toString('ascii') === '%PDF-'
      : ext === '.png'
        ? buffer
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            )
        : buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff; // JPG/JPEG
  if (!magicOk) return { error: 'Isi file tidak cocok dengan tipe yang diklaim.' };
  return { ext, mime };
}

/**
 * Simpan file upload ke uploads/registrations/<registrationId>/.
 * Nama file di disk dibuat server-side (tidak memakai nama asli user)
 * supaya tidak ada traversal / tabrakan: <docId>-<rand8><ext>.
 * Mengembalikan path relatif untuk kolom storedPath.
 */
export async function saveRegistrationFile(
  registrationId: string,
  documentId: string,
  buffer: Buffer,
  ext: string,
): Promise<string> {
  const dir = join(REGISTRATION_UPLOAD_DIR, registrationId);
  await mkdir(dir, { recursive: true });
  const stored = `${documentId}-${randomUUID().slice(0, 8)}${ext}`;
  await writeFile(join(dir, stored), buffer);
  return `uploads/registrations/${registrationId}/${stored}`;
}

/** Error validasi/bisnis pendaftaran — route memetakannya ke status HTTP. */
export class RegistrationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'RegistrationError';
    this.status = status;
  }
}

// 2026-12-03: pertanyaan survei Self Assessment DIHAPUS dari /register —
// ketujuh field pertanyaan kini OPSIONAL (form baru hanya mengirim identitas
// admin). Bila ada nilainya (mis. PublicCompanyWizard yang masih mengirim
// jawaban lengkap), tetap divalidasi seperti dulu. adminName/adminEmail/
// adminPhone TETAP wajib.
export interface SelfAssessmentInput {
  employeeCount3mo?: number;
  neededModules?: string[];
  dataDigitized?: 'ALL' | 'PARTIAL' | 'NONE';
  adminName: string;
  adminEmail: string;
  adminPhone: string;
  /**
   * Posisi jabatan Akun Master (diselesaikan client — teks bebas bila
   * memilih 'Lainnya'). Wajib sejak 2026-12-03; pendaftaran lama tidak
   * punya kunci ini (tampilan Master memakai fallback '—').
   */
  adminPosition?: string;
  wantsBranding?: boolean;
  docVolume?: 'LOW' | 'MEDIUM' | 'HIGH';
  heardFrom?: string;
  heardFromDetail?: string;
}

export interface CreateRegistrationInput {
  companyName: string;
  /**
   * Jenis Usaha yang dipilih pendaftar ('UMKM' | 'BADAN_USAHA').
   * Wajib diisi. Bila 'UMKM', legalEntityType diabaikan (kosong).
   */
  businessType: 'UMKM' | 'BADAN_USAHA' | '';
  legalEntityType: string;
  businessField: string;
  companyAddress: string;
  city: string;
  companyPhone: string;
  picName: string;
  picPosition: string;
  picEmail: string;
  picPhone: string;
  nib?: string | null;
  /**
   * Fase 7 tambahan 2: field baru Bagian 2 "Informasi Perusahaan"
   * (semua opsional). socialLinks dikirim sebagai string JSON array
   * [{platform, url}] (dari FormData) atau array langsung.
   */
  brandName?: string | null;
  website?: string | null;
  socialLinks?: string | SocialLink[] | null;
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: 'MONTHLY' | 'YEARLY';
  startChoice: 'TRIAL' | 'PAID';
  npwpStatus: 'HAS_NPWP' | 'NO_NPWP';
  npwpStatement?: string | null;
  selfAssessment: SelfAssessmentInput;
  identityDocType: 'NIB' | 'AKTA' | 'SK_KEMENKUMHAM';
  cooperativeDocType?: 'SK_KOPERASI' | 'AKTA_KOPERASI' | null;
  turnstileToken?: string | null;
  /** Fase 6 (Q9): kata sandi Akun Master. WAJIB pada pendaftaran baru;
      pada kirim ulang, kosong = pakai kata sandi yang sudah tersimpan. */
  adminPassword?: string | null;
  /** Fase 6: tiga persetujuan terpisah — ketiganya wajib true. */
  consents?: RegistrationConsents | null;
  /**
   * Fase 7: kunci idempotency submit pendaftaran (dikirim client — satu
   * kunci per pengisian form — atau diturunkan server dari data bila
   * tidak dikirim). Submit kedua dengan kunci yang sama mengembalikan
   * pendaftaran yang sudah ada.
   */
  idempotencyKey?: string | null;
}

export interface RegistrationFiles {
  identityDoc?: File | null;
  ktpDoc?: File | null;
  npwpDoc?: File | null;
  cooperativeDoc?: File | null;
  supportingDocs?: File[];
  /**
   * Surat Kuasa Pendaftaran — wajib bila posisi jabatan Akun Master
   * adalah Staff atau Lainnya (lihat powerOfAttorneyRequired di
   * ValidatedRegistrationFields).
   */
  powerOfAttorneyDoc?: File | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function requiredString(
  value: unknown,
  label: string,
  max: number,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RegistrationError(`${label} wajib diisi.`);
  }
  const v = value.trim();
  if (v.length > max) {
    throw new RegistrationError(`${label} terlalu panjang (maks ${max} karakter).`);
  }
  return v;
}

function normalizeNib(nib: string | null | undefined): string | null {
  if (!nib) return null;
  const n = nib.replace(/[\s-]/g, '').toUpperCase();
  return n.length > 0 ? n : null;
}

export interface ValidatedDoc {
  key: 'identityDoc' | 'ktpDoc' | 'npwpDoc' | 'cooperativeDoc' | 'supportingDocs' | 'powerOfAttorneyDoc';
  file: File;
  buffer: Buffer;
  ext: string;
  mime: string;
  docType: 'COMPANY_IDENTITY' | 'PIC_KTP' | 'NPWP' | 'COOPERATIVE' | 'SUPPORTING' | 'POWER_OF_ATTORNEY';
  docSubtype: string | null;
}

async function validateDocFile(
  key: ValidatedDoc['key'],
  file: File | null | undefined,
  label: string,
  docType: ValidatedDoc['docType'],
  docSubtype: string | null,
  required: boolean,
): Promise<ValidatedDoc | null> {
  if (!file) {
    if (required) throw new RegistrationError(`Dokumen ${label} wajib diunggah.`);
    return null;
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const checked = validateRegistrationFile(file, buffer);
  if (checked.error) {
    throw new RegistrationError(`Dokumen ${label}: ${checked.error}`);
  }
  return {
    key,
    file,
    buffer,
    ext: checked.ext as string,
    mime: checked.mime as string,
    docType,
    docSubtype,
  };
}

/** Field pendaftaran yang sudah divalidasi + dinormalisasi. */
export interface ValidatedRegistrationFields {
  companyName: string;
  /** Jenis Usaha tervalidasi ('UMKM' | 'BADAN_USAHA'). */
  businessType: 'UMKM' | 'BADAN_USAHA';
  /**
   * Bentuk badan usaha (24 kode) — HANYA bila businessType BADAN_USAHA.
   * '' bila UMKM (tidak dipakai).
   */
  legalEntityType: string;
  businessField: string;
  companyAddress: string;
  city: string;
  companyPhone: string;
  picName: string;
  picPosition: string;
  picEmail: string;
  picPhone: string;
  nib: string | null;
  /** Fase 7 tambahan 2: brand + website + medsos (JSON) tervalidasi. */
  brandName: string | null;
  website: string | null;
  socialLinksJson: string | null;
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: 'MONTHLY' | 'YEARLY';
  startChoice: 'TRIAL' | 'PAID';
  npwpStatus: 'HAS_NPWP' | 'NO_NPWP';
  npwpStatement: string | null;
  identityDocType: 'NIB' | 'AKTA' | 'SK_KEMENKUMHAM';
  cooperativeDocType: 'SK_KOPERASI' | 'AKTA_KOPERASI' | null;
  /**
   * Surat Kuasa Pendaftaran wajib (posisi Akun Master Staff/Lainnya) —
   * diturunkan dari adminPosition di validateRegistrationFields; dipakai
   * validateRegistrationDocs. Bila false, file yang terlanjur diunggah
   * tetap diterima + disimpan (tidak ditolak).
   */
  powerOfAttorneyRequired: boolean;
  selfAssessmentJson: string;
  /** Fase 6: hash bcrypt kata sandi (undefined = tidak diberikan). */
  adminPasswordHash?: string;
  /** Fase 6: persetujuan terpisah yang sudah divalidasi, sebagai JSON. */
  consentJson: string;
}

/**
 * Validasi BERSAMA (dipakai create Fase 2 dan kirim ulang Fase 3):
 * field wajib + enum + email + self assessment lengkap (Q1–Q7).
 * TIDAK memeriksa Turnstile dan TIDAK memeriksa Trial 1x per NIB —
 * keduanya khusus pembuatan pendaftaran baru.
 *
 * @param opts.requirePassword — true = kata sandi wajib (pembuatan baru);
 *   false/undefined = kosong berarti "pakai kata sandi lama" (kirim ulang).
 */
export async function validateRegistrationFields(
  input: CreateRegistrationInput,
  opts?: { requirePassword?: boolean },
): Promise<ValidatedRegistrationFields> {
  const companyName = requiredString(input.companyName, 'Nama perusahaan', 200);
  // Jenis Usaha (2026-12-03): wajib dipilih pendaftar ('UMKM' |
  // 'BADAN_USAHA'). Bentuk badan usaha HANYA wajib + dipakai bila
  // BADAN_USAHA; bila UMKM, nilai yang terkirim diabaikan (kosong).
  const businessType: 'UMKM' | 'BADAN_USAHA' | null =
    input.businessType === 'UMKM' || input.businessType === 'BADAN_USAHA'
      ? input.businessType
      : null;
  if (!businessType) {
    throw new RegistrationError('Jenis usaha wajib dipilih.');
  }
  // Fase 2 (Q8): 24 kode disimpan apa adanya; nilai legacy lama
  // ('Koperasi' dsb.) dinormalisasi ke kode setaranya di sini, sebelum
  // disimpan ke TenantRegistration.
  let legalEntityType: string | null = null;
  if (businessType === 'BADAN_USAHA') {
    legalEntityType = normalizeLegalEntityType(
      requiredString(input.legalEntityType, 'Bentuk badan usaha', 50),
    );
    if (!legalEntityType) {
      throw new RegistrationError('Bentuk badan usaha tidak valid.');
    }
  }
  const businessField = requiredString(input.businessField, 'Bidang usaha', 100);
  const companyAddress = requiredString(
    input.companyAddress,
    'Alamat perusahaan',
    500,
  );
  const city = requiredString(input.city, 'Kota', 100);
  const companyPhone = requiredString(
    input.companyPhone,
    'Telepon perusahaan',
    30,
  );
  // Nomor HP/WA wajib angka (2026-11-25): hanya digit 0–9, 8–15 digit
  // (batas E.164). UI sudah membuang karakter non-digit saat mengetik;
  // server tetap menolak bila ada yang lolos.
  if (!/^\d{8,15}$/.test(companyPhone)) {
    throw new RegistrationError('Telepon perusahaan hanya boleh berisi angka (8–15 digit).');
  }
  const picName = requiredString(input.picName, 'Nama penanggung jawab', 100);
  const picPosition = requiredString(
    input.picPosition,
    'Jabatan penanggung jawab',
    100,
  );
  const picEmail = requiredString(input.picEmail, 'Email penanggung jawab', 150);
  if (!EMAIL_RE.test(picEmail)) {
    throw new RegistrationError('Email penanggung jawab tidak valid.');
  }
  const picPhone = requiredString(
    input.picPhone,
    'Telepon penanggung jawab',
    30,
  );
  if (!/^\d{8,15}$/.test(picPhone)) {
    throw new RegistrationError('Telepon penanggung jawab hanya boleh berisi angka (8–15 digit).');
  }
  const nib = input.nib ? normalizeNib(String(input.nib)) : null;
  if (nib && nib.length > 50) {
    throw new RegistrationError('NIB terlalu panjang.');
  }

  // Fase 7 tambahan 2: brand + website + medsos — semua opsional,
  // tapi bila diisi harus valid. Error validasi dipetakan ke pesan
  // pendaftaran (bukan pesan mentah helper).
  let brandName: string | null = null;
  if (typeof input.brandName === 'string' && input.brandName.trim()) {
    brandName = input.brandName.trim();
    if (brandName.length > MAX_BRAND_NAME_LENGTH) {
      throw new RegistrationError('Nama Brand / Merek Dagang terlalu panjang (maks 200 karakter).');
    }
  }
  let website: string | null = null;
  let socialLinksJson: string | null = null;
  try {
    website = normalizeWebsite(
      typeof input.website === 'string' ? input.website : null,
    );
    const links = normalizeSocialLinks(input.socialLinks ?? null);
    socialLinksJson = socialLinksToJson(links);
  } catch (e) {
    if (e instanceof Error) throw new RegistrationError(e.message);
    throw e;
  }

  if (input.billingCycle !== 'MONTHLY' && input.billingCycle !== 'YEARLY') {
    throw new RegistrationError('Siklus tagihan tidak valid.');
  }
  if (input.startChoice !== 'TRIAL' && input.startChoice !== 'PAID') {
    throw new RegistrationError('Pilihan mulai tidak valid.');
  }
  // Toggle trial (2026-11-25): bila Administrator Pusat mematikan trial,
  // pendaftaran baru tidak boleh memilih TRIAL — dipaksa PAID.
  if (input.startChoice === 'TRIAL') {
    const settings = await getBillingSettings();
    if (!settings.trialEnabled) {
      throw new RegistrationError(
        'Sistem trial sedang dinonaktifkan oleh Administrator Pusat. Pilih "Langsung berlangganan".',
      );
    }
  }
  if (input.npwpStatus !== 'HAS_NPWP' && input.npwpStatus !== 'NO_NPWP') {
    throw new RegistrationError('Status NPWP tidak valid.');
  }
  if (
    !['NIB', 'AKTA', 'SK_KEMENKUMHAM'].includes(input.identityDocType)
  ) {
    throw new RegistrationError('Jenis dokumen identitas tidak valid.');
  }
  // Aturan dokumen per Jenis Usaha: usaha perorangan/UMKM memakai NIB
  // sebagai dokumen identitas (Akta/SK Kemenkumham hanya untuk badan
  // usaha). Client sudah membatasi pilihannya; server tetap menegakkan.
  if (businessType === 'UMKM' && input.identityDocType !== 'NIB') {
    throw new RegistrationError(
      'Usaha Perorangan/UMKM memakai NIB sebagai dokumen identitas perusahaan.',
    );
  }
  if (
    input.cooperativeDocType &&
    !['SK_KOPERASI', 'AKTA_KOPERASI'].includes(input.cooperativeDocType)
  ) {
    throw new RegistrationError('Jenis dokumen koperasi tidak valid.');
  }
  const npwpStatement =
    input.npwpStatement && input.npwpStatement.trim().length > 0
      ? input.npwpStatement.trim()
      : null;
  if (input.npwpStatus === 'NO_NPWP') {
    if (!npwpStatement || npwpStatement.length < 10) {
      throw new RegistrationError(
        'Pernyataan tidak memiliki NPWP wajib diisi (minimal 10 karakter).',
      );
    }
    if (npwpStatement.length > 500) {
      throw new RegistrationError('Pernyataan NPWP terlalu panjang.');
    }
  }

  const sa = input.selfAssessment;
  if (!sa || typeof sa !== 'object') {
    throw new RegistrationError('Self assessment wajib diisi.');
  }
  // Pertanyaan survei opsional — dicek hanya bila diisi.
  if (
    sa.employeeCount3mo !== undefined &&
    sa.employeeCount3mo !== null &&
    (!Number.isInteger(sa.employeeCount3mo) ||
      sa.employeeCount3mo < 0 ||
      sa.employeeCount3mo > 100000)
  ) {
    throw new RegistrationError(
      'Jumlah karyawan 3 bulan pertama tidak valid.',
    );
  }
  if (
    sa.dataDigitized !== undefined &&
    !['ALL', 'PARTIAL', 'NONE'].includes(sa.dataDigitized)
  ) {
    throw new RegistrationError('Jawaban data digital tidak valid.');
  }
  if (
    sa.docVolume !== undefined &&
    !['LOW', 'MEDIUM', 'HIGH'].includes(sa.docVolume)
  ) {
    throw new RegistrationError('Perkiraan dokumen per bulan tidak valid.');
  }
  const adminName = requiredString(sa.adminName, 'Nama administrator', 100);
  const adminEmail = requiredString(sa.adminEmail, 'Email administrator', 150);
  if (!EMAIL_RE.test(adminEmail)) {
    throw new RegistrationError('Email administrator tidak valid.');
  }
  const adminPhone = requiredString(
    sa.adminPhone,
    'Telepon administrator',
    30,
  );
  // Posisi jabatan Akun Master — wajib sejak 2026-12-03. Client mengirim
  // nilai YANG SUDAH DISELESAIKAN (resolveAdminPosition): opsi POSITIONS
  // apa adanya, atau teks bebas bila memilih 'Lainnya'. Nilai mentah
  // 'Lainnya' tanpa teks bebas ditolak (teks jabatan wajib diisi).
  const adminPositionRaw =
    typeof sa.adminPosition === 'string' ? sa.adminPosition.trim() : '';
  if (!adminPositionRaw) {
    throw new RegistrationError('Posisi jabatan administrator wajib dipilih.');
  }
  if (adminPositionRaw.length > 100) {
    throw new RegistrationError('Posisi jabatan administrator terlalu panjang (maks 100 karakter).');
  }
  let adminPosition: string;
  if (adminPositionRaw === POSITION_OTHER) {
    throw new RegistrationError('Nama jabatan wajib diisi bila memilih Lainnya.');
  } else if ((POSITIONS as readonly string[]).includes(adminPositionRaw)) {
    adminPosition = adminPositionRaw;
  } else {
    if (adminPositionRaw.length < 2) {
      throw new RegistrationError('Nama jabatan minimal 2 karakter.');
    }
    adminPosition = adminPositionRaw;
  }
  // Surat Kuasa Pendaftaran wajib bila posisi Staff atau Lainnya (teks
  // bebas 'Lainnya' tidak ada di POSITIONS -> ikut wajib).
  const powerOfAttorneyRequired =
    powerOfAttorneyRequiredForAdminPosition(adminPosition);
  // Opsional — bila diisi, tetap dibatasi 100 karakter.
  const heardFrom =
    sa.heardFrom && sa.heardFrom.trim().length > 0
      ? requiredString(sa.heardFrom, 'Dari mana mengetahui WOORK', 100)
      : undefined;
  const heardFromDetail =
    sa.heardFromDetail && sa.heardFromDetail.trim().length > 0
      ? sa.heardFromDetail.trim().slice(0, 500)
      : '';
  const neededModules = Array.isArray(sa.neededModules)
    ? [...new Set(sa.neededModules.map((k) => String(k).trim()).filter(Boolean))]
    : [];
  if (neededModules.length > 0) {
    const known = await masterPrisma.packageModulePrice.findMany({
      where: { moduleKey: { in: neededModules } },
      select: { moduleKey: true },
    });
    const knownSet = new Set(known.map((m) => m.moduleKey));
    for (const key of neededModules) {
      if (!knownSet.has(key)) {
        throw new RegistrationError(`Modul "${key}" tidak ditemukan.`);
      }
    }
  }
  // Kunci pertanyaan yang tidak dijawab DIHILANGKAN (bukan null) — tampilan
  // verifikasi Master memakai fallback '—' untuk nilai undefined, dan
  // `null` pada employeeCount3mo akan tampil sebagai 'null orang'.
  const selfAssessmentJson = JSON.stringify({
    ...(sa.employeeCount3mo !== undefined && sa.employeeCount3mo !== null
      ? { employeeCount3mo: sa.employeeCount3mo }
      : {}),
    ...(neededModules.length > 0 ? { neededModules } : {}),
    ...(sa.dataDigitized ? { dataDigitized: sa.dataDigitized } : {}),
    adminName,
    adminEmail,
    adminPhone,
    adminPosition,
    ...(sa.wantsBranding !== undefined
      ? { wantsBranding: sa.wantsBranding === true }
      : {}),
    ...(sa.docVolume ? { docVolume: sa.docVolume } : {}),
    ...(heardFrom ? { heardFrom } : {}),
    ...(heardFromDetail ? { heardFromDetail } : {}),
  });

  // Fase 6 — persetujuan terpisah (S&K, privasi, paket): ketiganya wajib
  // dicentang. Cek di validator bersama agar create + resubmit sama-sama
  // menolak bila ada yang belum disetujui.
  const c = input.consents;
  if (!c || c.terms !== true || c.privacy !== true || c.package !== true) {
    throw new RegistrationError(
      'Mohon setujui Syarat & Ketentuan, Kebijakan Privasi, dan paket langganan sebelum mengirim pendaftaran.',
    );
  }
  const consentJson = JSON.stringify({
    terms: true,
    privacy: true,
    package: true,
    at: new Date().toISOString(),
  });

  // Fase 6 (Q9) — kata sandi Akun Master. WAJIB pada pembuatan baru
  // (kebijakan K-33); pada kirim ulang, kosong = pakai kata sandi
  // yang sudah tersimpan, bila diisi mengikuti kebijakan yang sama. Hash DI SINI
  // (bcrypt) agar create + resubmit memakai hash yang sama tanpa
  // duplikasi logika; plaintext TIDAK PERNAH disimpan.
  let adminPasswordHash: string | undefined;
  const pw = input.adminPassword;
  if (opts?.requirePassword) {
    if (typeof pw !== 'string' || passwordPolicyError(pw)) {
      throw new RegistrationError(passwordPolicyError(typeof pw === 'string' ? pw : '') ?? 'Kata sandi Akun Master wajib diisi.');
    }
    adminPasswordHash = await hashPassword(pw);
  } else if (pw !== undefined && pw !== null && pw !== '') {
    if (typeof pw !== 'string' || passwordPolicyError(pw)) {
      throw new RegistrationError(passwordPolicyError(typeof pw === 'string' ? pw : '') ?? 'Kata sandi Akun Master tidak valid.');
    }
    adminPasswordHash = await hashPassword(pw);
  }

  return {
    companyName,
    businessType,
    // UMKM: '' (tidak ada bentuk badan usaha).
    legalEntityType: legalEntityType ?? '',
    businessField,
    companyAddress,
    city,
    companyPhone,
    picName,
    picPosition,
    picEmail,
    picPhone,
    nib,
    brandName,
    website,
    socialLinksJson,
    userTierId: input.userTierId,
    storageTierId: input.storageTierId,
    moduleKeys: Array.isArray(input.moduleKeys)
      ? [...new Set(input.moduleKeys.map((k) => String(k).trim()).filter(Boolean))]
      : [],
    billingCycle: input.billingCycle,
    startChoice: input.startChoice,
    npwpStatus: input.npwpStatus,
    npwpStatement,
    identityDocType: input.identityDocType,
    cooperativeDocType: input.cooperativeDocType ?? null,
    powerOfAttorneyRequired,
    selfAssessmentJson,
    adminPasswordHash,
    consentJson,
  };
}

/**
 * Validasi paket BERSAMA (Bab 9.1): tier/storage wajib ada + ACTIVE,
 * minimum storage, PAID wajib ≥1 modul berbayar; TRIAL boleh 0 modul.
 * Mengembalikan moduleKeys yang sudah dinormalisasi (dedup).
 */
export async function validateRegistrationPackage(
  input: Pick<
    CreateRegistrationInput,
    'userTierId' | 'storageTierId' | 'moduleKeys' | 'startChoice'
  >,
): Promise<{ moduleKeys: string[] }> {
  const moduleKeys = Array.isArray(input.moduleKeys)
    ? [...new Set(input.moduleKeys.map((k) => String(k).trim()).filter(Boolean))]
    : [];
  const pkg = await validatePackageSelection({
    userTierId: input.userTierId,
    storageTierId: input.storageTierId,
    moduleKeys,
    isPaid: input.startChoice === 'PAID',
  });
  if (!pkg.ok) {
    throw new RegistrationError(pkg.errors[0] ?? 'Pilihan paket tidak valid.');
  }
  return { moduleKeys };
}

/**
 * Bangun snapshot paket (salinan harga/batas saat mendaftar) dari field
 * yang sudah divalidasi. Dipakai create dan kirim ulang.
 */
export async function buildPackageSnapshot(
  fields: ValidatedRegistrationFields,
  moduleKeys: string[],
): Promise<string> {
  const [userTier, storageTier, modules, settings] = await Promise.all([
    masterPrisma.packageUserTier.findUnique({
      where: { id: fields.userTierId },
    }),
    masterPrisma.packageStorageTier.findUnique({
      where: { id: fields.storageTierId },
    }),
    masterPrisma.packageModulePrice.findMany({
      where: { moduleKey: { in: moduleKeys } },
      orderBy: { sortOrder: 'asc' },
    }),
    getBillingSettings(),
  ]);
  const price = await computeBasePrice({
    userTier,
    storageTier,
    moduleKeys,
    cycle: fields.billingCycle,
  });
  return JSON.stringify({
    userTier: userTier
      ? {
          id: userTier.id,
          name: userTier.name,
          maxUsers: userTier.maxUsers,
          monthlyPrice: userTier.monthlyPrice,
          yearlyPrice: userTier.yearlyPrice,
          minStorageGb: userTier.minStorageGb,
        }
      : null,
    storageTier: storageTier
      ? {
          id: storageTier.id,
          name: storageTier.name,
          capacityGb: storageTier.capacityGb,
          monthlyPrice: storageTier.monthlyPrice,
          yearlyPrice: storageTier.yearlyPrice,
        }
      : null,
    modules: modules.map((m) => ({
      moduleKey: m.moduleKey,
      name: m.name,
      monthlyPrice: m.monthlyPrice,
      yearlyPrice: m.yearlyPrice,
    })),
    billingCycle: fields.billingCycle,
    startChoice: fields.startChoice,
    basePrice: price.base,
    hasCustomPrice: price.hasCustomPrice,
    ppnRateBps: settings.ppnRateBps,
  });
}

/**
 * Validasi dokumen BERSAMA (isi file, sebelum tulis DB): identitas + KTP
 * selalu wajib; NPWP bila HAS_NPWP; dokumen koperasi bila Koperasi;
 * Surat Kuasa Pendaftaran bila posisi Akun Master Staff/Lainnya
 * (fields.powerOfAttorneyRequired); pendukung 0–3. Mengembalikan
 * dokumen tervalidasi (buffer di memori).
 *
 * CATATAN SINKRONISASI REGISTRY (Fase 5 Company Management 2.1): registry
 * ini SENGAJA TETAP terpisah dari `document_requirements` (DB) — keduanya
 * mengatur DOKUMEN YANG BERBEDA: registry ini untuk dokumen PENDAFTARAN
 * (COMPANY_IDENTITY / PIC_KTP / NPWP / COOPERATIVE / SUPPORTING, disimpan
 * di master TenantRegistrationDocument SEBELUM tenant ada), sedangkan
 * `document_requirements` untuk dokumen PROFIL perusahaan aktif
 * (KTP / SK_KEMENKUMHAM / NIB dst., CompanyDocument di DB tenant).
 * Menyatukan keduanya berarti memaksa satu daftar untuk dua keperluan
 * yang berbeda (pendaftaran butuh identitas + NIB, profil butuh 4/10
 * dokumen legalitas) — risikonya lebih besar daripada manfaatnya.
 * Yang diselaraskan: batas ukuran + validasi magic bytes memakai pola
 * yang sama (validateRegistrationFile vs validatePerusahaanFile).
 */
export async function validateRegistrationDocs(
  fields: Pick<
    ValidatedRegistrationFields,
    | 'businessType'
    | 'legalEntityType'
    | 'npwpStatus'
    | 'identityDocType'
    | 'cooperativeDocType'
    | 'powerOfAttorneyRequired'
  >,
  files: RegistrationFiles,
): Promise<ValidatedDoc[]> {
  // Aturan dokumen per Jenis Usaha (pertahanan lapis kedua — pemeriksaan
  // utama sudah di validateRegistrationFields): UMKM memakai NIB.
  if (fields.businessType === 'UMKM' && fields.identityDocType !== 'NIB') {
    throw new RegistrationError(
      'Usaha Perorangan/UMKM memakai NIB sebagai dokumen identitas perusahaan.',
    );
  }
  const docs: ValidatedDoc[] = [];
  // Surat Kuasa Pendaftaran — wajib bila posisi Akun Master Staff/Lainnya.
  // Bila tidak wajib tapi file dikirim (mis. posisi diubah setelah upload),
  // file tetap divalidasi + disimpan, bukan ditolak.
  const poa = await validateDocFile(
    'powerOfAttorneyDoc',
    files.powerOfAttorneyDoc,
    'Surat Kuasa Pendaftaran',
    'POWER_OF_ATTORNEY',
    null,
    fields.powerOfAttorneyRequired,
  );
  if (poa) docs.push(poa);
  const identity = await validateDocFile(
    'identityDoc',
    files.identityDoc,
    'identitas perusahaan',
    'COMPANY_IDENTITY',
    fields.identityDocType,
    true,
  );
  if (identity) docs.push(identity);
  const ktp = await validateDocFile(
    'ktpDoc',
    files.ktpDoc,
    'KTP penanggung jawab',
    'PIC_KTP',
    null,
    true,
  );
  if (ktp) docs.push(ktp);
  const npwp = await validateDocFile(
    'npwpDoc',
    files.npwpDoc,
    'NPWP perusahaan',
    'NPWP',
    null,
    fields.npwpStatus === 'HAS_NPWP',
  );
  if (npwp) docs.push(npwp);
  const coop = await validateDocFile(
    'cooperativeDoc',
    files.cooperativeDoc,
    'koperasi',
    'COOPERATIVE',
    fields.cooperativeDocType ?? null,
    isCooperativeEntity(fields.legalEntityType),
  );
  if (coop) docs.push(coop);
  const supporting = Array.isArray(files.supportingDocs)
    ? files.supportingDocs.filter((f): f is File => f instanceof File)
    : [];
  if (supporting.length > 3) {
    throw new RegistrationError('Dokumen pendukung maksimal 3 file.');
  }
  for (const f of supporting) {
    const d = await validateDocFile(
      'supportingDocs',
      f,
      'pendukung',
      'SUPPORTING',
      null,
      true,
    );
    if (d) docs.push(d);
  }
  return docs;
}

/**
 * Simpan dokumen tervalidasi: buat row TenantRegistrationDocument +
 * simpan file ke disk + isi storedPath. Mengembalikan path absolut file
 * yang tersimpan (untuk dibersihkan bila langkah berikutnya gagal).
 */
export async function saveValidatedDocs(
  registrationId: string,
  docs: ValidatedDoc[],
): Promise<string[]> {
  const savedPaths: string[] = [];
  for (const d of docs) {
    const docRow = await masterPrisma.tenantRegistrationDocument.create({
      data: {
        registrationId,
        docType: d.docType,
        docSubtype: d.docSubtype,
        fileName: d.file.name,
        storedPath: '',
        mimeType: d.mime,
        fileSize: d.buffer.length,
      },
    });
    const storedPath = await saveRegistrationFile(
      registrationId,
      docRow.id,
      d.buffer,
      d.ext,
    );
    savedPaths.push(join(process.cwd(), storedPath));
    await masterPrisma.tenantRegistrationDocument.update({
      where: { id: docRow.id },
      data: { storedPath },
    });
  }
  return savedPaths;
}

/** Bandingkan statusToken secara aman (timing-safe); false bila beda. */
export function verifyRegistrationToken(
  storedTokenHash: string,
  suppliedToken: string | null | undefined,
): boolean {
  // K-12: yang tersimpan hash SHA-256, bukan token plaintext.
  return tokenMatchesHash(storedTokenHash, suppliedToken);
}

/**
 * Rotasi token status pendaftaran: buat token baru, simpan hash-nya,
 * kembalikan plaintext untuk tautan yang akan dikirim/ditampilkan
 * SEKARANG. Token lama langsung tidak berlaku. Dipakai email
 * keputusan Master + halaman status pendaftar yang login (K-12:
 * plaintext lama tidak bisa dibaca ulang dari DB).
 */
export async function rotateRegistrationStatusToken(
  registrationId: string,
): Promise<string> {
  const token = randomUUID();
  await masterPrisma.tenantRegistration.update({
    where: { id: registrationId },
    data: { statusToken: hashToken(token) },
  });
  return token;
}

/**
 * Login-lihat-status (2026-12-03): buat akun PlatformUser pendaftar saat
 * pendaftaran dikirim, supaya ia bisa login melihat status sebelum
 * disetujui. Best-effort — JANGAN pernah menggagalkan pendaftaran:
 * - Email sudah punya akun (tenant aktif / super admin / pendaftaran
 *   sebelumnya) -> pakai akun itu apa adanya, kata sandi TIDAK diubah.
 * - Balapan (P2002) -> baca ulang, pakai yang menang.
 * Mengembalikan id PlatformUser, atau null bila tidak bisa dibuat.
 */
async function ensurePendingPlatformUser(
  adminEmail: string,
  adminName: string,
  adminPasswordHash: string | undefined,
): Promise<string | null> {
  const email = adminEmail.trim().toLowerCase();
  try {
    const existing = await masterPrisma.platformUser.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await masterPrisma.platformUser.create({
      data: {
        id: randomUUID(),
        email,
        name: adminName.trim() || email.split('@')[0],
        passwordHash: adminPasswordHash ?? null,
        status: 'ACTIVE',
      },
    });
    return created.id;
  } catch (e) {
    if ((e as any)?.code === 'P2002') {
      const raced = await masterPrisma.platformUser
        .findUnique({ where: { email }, select: { id: true } })
        .catch(() => null);
      if (raced) return raced.id;
    }
    console.error(
      '[createTenantRegistration] pembuatan akun pendaftar gagal (best-effort):',
      e,
    );
    return null;
  }
}

/**
 * Buat pendaftaran tenant baru (Jalur B). Validasi SEMUA dulu — field,
 * email, paket, Turnstile, hak Trial 1x per NIB, dokumen — baru tulis DB.
 * Mengembalikan { id, statusToken, status, deduped }.
 *
 * Fase 7 — IDEMPOTENCY: kunci diperiksa tepat setelah validasi field
 * (SEBELUM Turnstile — token Turnstile sekali pakai, replay tidak boleh
 * butuh token baru). Submit kedua dengan kunci yang sama mengembalikan
 * pendaftaran yang sudah ada (deduped: true) tanpa membuat pendaftaran
 * baru. Bila kunci menunjuk pendaftaran REJECTED, dibuat pendaftaran
 * baru dengan kunci acak (hak daftar ulang tetap ada).
 */
export async function createTenantRegistration(
  input: CreateRegistrationInput,
  files: RegistrationFiles,
): Promise<{ id: string; statusToken: string | null; status: string; deduped: boolean }> {
  // --- 1+2. Field + self assessment — validator bersama (dipakai juga
  // kirim ulang Fase 3). Kata sandi WAJIB di pembuatan baru. ---
  const fields = await validateRegistrationFields(input, { requirePassword: true });
  const {
    companyName,
    businessType,
    legalEntityType,
    businessField,
    companyAddress,
    city,
    companyPhone,
    picName,
    picPosition,
    picEmail,
    picPhone,
    nib,
    brandName,
    website,
    socialLinksJson,
    npwpStatement,
    selfAssessmentJson,
    adminPasswordHash,
    consentJson,
  } = fields;

  // --- 1b. Idempotency (Fase 7) — SEBELUM Turnstile / tulis apa pun. ---
  let clientKey: string | null;
  try {
    clientKey = normalizeIdempotencyKey(input.idempotencyKey);
  } catch {
    throw new RegistrationError('Kunci idempotency tidak valid.', 400);
  }
  let idempotencyKey: string;
  if (clientKey) {
    idempotencyKey = clientKey;
  } else {
    const sa = JSON.parse(selfAssessmentJson) as SelfAssessmentInput;
    idempotencyKey = deriveRegistrationIdempotencyKey({
      companyName,
      adminEmail: sa.adminEmail,
      nib,
      userTierId: fields.userTierId,
      storageTierId: fields.storageTierId,
      moduleKeys: fields.moduleKeys,
      billingCycle: fields.billingCycle,
      startChoice: fields.startChoice,
    });
  }
  const existingRegistration = await masterPrisma.tenantRegistration.findUnique({
    where: { idempotencyKey },
    select: { id: true, status: true },
  });
  if (existingRegistration) {
    if (existingRegistration.status !== 'REJECTED') {
      // K-13: dedup TIDAK mengembalikan statusToken. Kunci idempotency
      // turunan bisa ditebak dari nama+email+NIB+paket, jadi
      // mengembalikan token di sini = menyerahkan tautan status ke
      // siapa pun yang tahu data itu, sebelum Turnstile. Pemilik email
      // diberi tahu lewat email TANPA token (tidak me-rotasi token,
      // agar tautan sah pemilik tidak dibatalkan penyerang); pendaftar
      // sah memakai tautan dari submit pertama / login melihat status.
      void sendRegistrationNoticeEmail({
        to: fields.picEmail,
        companyName: fields.companyName,
      }).catch(() => {});
      return {
        id: existingRegistration.id,
        statusToken: null,
        status: existingRegistration.status,
        deduped: true,
      };
    }
    // Pendaftaran lama ditolak — pendaftaran ulang yang sah: kunci baru.
    idempotencyKey = randomIdempotencyKey('reg');
  }

  // --- 3. Turnstile ------------------------------------------------------
  const turnstileOk = await verifyTurnstile(input.turnstileToken);
  if (!turnstileOk) {
    throw new RegistrationError(
      'Verifikasi keamanan gagal. Silakan coba lagi.',
    );
  }

  // --- 4. Paket (Bab 9.1) — validator bersama. ---------------------------
  const { moduleKeys } = await validateRegistrationPackage(input);

  // --- 5. Trial 1x per NIB ----------------------------------------------
  // NIB dinormalisasi; REJECTED tidak menghabiskan hak (boleh daftar ulang).
  // Keterbatasan: tenant Jalur A tidak punya kolom NIB, jadi pemeriksaan
  // hanya melawan pendaftaran Jalur B.
  if (input.startChoice === 'TRIAL' && nib) {
    const used = await masterPrisma.tenantRegistration.findFirst({
      where: {
        nib,
        startChoice: 'TRIAL',
        status: {
          in: ['PENDING_VERIFICATION', 'NEEDS_REVISION', 'APPROVED'],
        },
      },
      select: { id: true },
    });
    if (used) {
      throw new RegistrationError(
        'Perusahaan dengan NIB ini sudah pernah mengajukan trial. Trial hanya bisa dipakai 1 kali per perusahaan.',
        409,
      );
    }
  }

  // --- 6. Dokumen (validasi isi file, sebelum tulis DB) — validator bersama.
  const docs = await validateRegistrationDocs(fields, files);

  // --- 7. Snapshot paket (salinan harga/batas saat mendaftar) ------------
  const packageSnapshotJson = await buildPackageSnapshot(fields, moduleKeys);

  // --- 8. Tulis DB + simpan file -----------------------------------------
  const statusToken = randomUUID();
  let registrationId: string | null = null;
  const savedPaths: string[] = [];
  try {
    const reg = await masterPrisma.tenantRegistration.create({
      data: {
        companyName,
        // Jenis Usaha eksplisit (2026-12-03) — dipakai filter tenant +
        // aturan dokumen; NULL hanya untuk pendaftaran lama.
        businessType,
        legalEntityType,
        businessField,
        companyAddress,
        city,
        companyPhone,
        picName,
        picPosition,
        picEmail,
        picPhone,
        nib,
        // Fase 7 tambahan 2: brand + website + medsos (opsional).
        brandName,
        website,
        socialLinksJson,
        userTierId: input.userTierId,
        storageTierId: input.storageTierId,
        moduleKeys,
        billingCycle: input.billingCycle,
        startChoice: input.startChoice,
        packageSnapshotJson,
        selfAssessmentJson,
        npwpStatus: input.npwpStatus,
        npwpStatement,
        status: 'PENDING_VERIFICATION',
        // K-12: simpan hash; plaintext hanya dikembalikan sekali ini.
        statusToken: hashToken(statusToken),
        // Fase 6: hash kata sandi + persetujuan terpisah (tidak pernah plaintext).
        adminPasswordHash: adminPasswordHash ?? null,
        consentJson,
        // Fase 7: kunci idempotency submit ini.
        idempotencyKey,
      },
    });
    registrationId = reg.id;
    savedPaths.push(...(await saveValidatedDocs(reg.id, docs)));
    await masterPrisma.platformAuditLog.create({
      data: {
        actorUserId: null,
        action: 'COMPANY_REGISTRATION_SUBMITTED',
        tenantId: null,
        metadata: JSON.stringify({
          registrationId: reg.id,
          companyName,
          startChoice: input.startChoice,
        }),
      },
    });
    // Login-lihat-status: buat akun pendaftar + tautkan ke pendaftaran.
    // Best-effort — kegagalan di sini TIDAK menggagalkan pendaftaran
    // (pendaftar tetap bisa memakai tautan status di email).
    try {
      const sa = JSON.parse(selfAssessmentJson) as SelfAssessmentInput;
      const platformUserId = await ensurePendingPlatformUser(
        sa.adminEmail,
        sa.adminName,
        adminPasswordHash ?? undefined,
      );
      if (platformUserId) {
        await masterPrisma.tenantRegistration.update({
          where: { id: reg.id },
          data: { platformUserId },
        });
      }
    } catch {
      // abaikan — lihat komentar di atas
    }
    return { id: reg.id, statusToken, status: 'PENDING_VERIFICATION', deduped: false };
  } catch (e) {
    // Fase 7 — backstop balapan: dua submit bersamaan dengan kunci yang
    // sama, satunya menang insert. Baca ulang dan kembalikan pendaftaran
    // yang sudah ada (bukan error generik).
    if ((e as any)?.code === 'P2002') {
      const raced = await masterPrisma.tenantRegistration.findUnique({
        where: { idempotencyKey },
        select: { id: true, status: true },
      });
      if (raced) {
        // K-13: sama seperti dedup di atas — tanpa statusToken.
        return { id: raced.id, statusToken: null, status: raced.status, deduped: true };
      }
    }
    // Gagal di tengah jalan: hapus file yang sudah tersimpan + row
    // (best-effort; jangan menutupi error aslinya).
    for (const p of savedPaths) {
      await rm(p, { force: true }).catch(() => undefined);
    }
    if (registrationId) {
      await masterPrisma.tenantRegistration
        .delete({ where: { id: registrationId } })
        .catch(() => undefined);
    }
    if (e instanceof RegistrationError) throw e;
    throw new Error('Gagal menyimpan pendaftaran. Silakan coba lagi.');
  }
}

export interface RegistrationStatus {
  id: string;
  companyName: string;
  status: string;
  decisionReason: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  /** Jenis Usaha ('UMKM' | 'BADAN_USAHA'); null = pendaftaran lama. */
  businessType?: string | null;
  /** Bentuk badan usaha — fallback label Jenis Usaha bila businessType null. */
  legalEntityType?: string | null;
  /** Fase 6: true bila pendaftar membuat kata sandi (bisa langsung login
      setelah disetujui); false = atur kata sandi lewat lupa-password. */
  hasPassword: boolean;
}

/**
 * Status ringkas pendaftaran berdasarkan token. Token salah → null
 * (jangan bocorkan alasan).
 */
export async function getRegistrationStatusByToken(
  id: string,
  token: string,
): Promise<RegistrationStatus | null> {
  if (!id || !token) return null;
  const reg = await masterPrisma.tenantRegistration.findUnique({
    where: { id },
    select: {
      id: true,
      companyName: true,
      status: true,
      statusToken: true,
      decisionReason: true,
      decidedAt: true,
      createdAt: true,
      businessType: true,
      legalEntityType: true,
      adminPasswordHash: true,
    },
  });
  if (!reg) return null;
  if (!verifyRegistrationToken(reg.statusToken, token)) return null;
  return {
    id: reg.id,
    companyName: reg.companyName,
    status: reg.status,
    decisionReason: reg.decisionReason,
    decidedAt: reg.decidedAt,
    createdAt: reg.createdAt,
    businessType: reg.businessType,
    legalEntityType: reg.legalEntityType,
    hasPassword: reg.adminPasswordHash !== null && reg.adminPasswordHash !== undefined,
  };
}
