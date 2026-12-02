// Metadata CRUD master data perusahaan — WOORK Company Management 2.1,
// Fase 8 (Admin & Monitoring).
//
// File ini SENGAJA tanpa import server (tanpa Prisma) supaya bisa dipakai
// client component (form generik MasterDataClient) maupun lib server
// (lib/super/master-data-admin.ts). Satu sumber definisi field per jenis
// master data — tambah jenis baru cukup di sini + di registry server.
//
// Prinsip audit: data master yang dipakai tenant TIDAK pernah hard-delete —
// hanya soft deactivate (isActive=false). API publik + registry dokumen
// sudah memfilter isActive=true (Fase 1/5), jadi penonaktifan langsung
// membuat baris tidak muncul / tidak bisa dipilih di form publik.
export type MasterDataKind =
  | 'industries'
  | 'business-types'
  | 'entity-types'
  | 'document-requirements'
  | 'compression-profiles'
  | 'verification-policies';

export type FieldType =
  | 'string'
  | 'text'
  | 'number'
  | 'float'
  | 'boolean'
  | 'stringArray'
  | 'enum';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  /** Opsi tetap (untuk type 'enum'). */
  options?: { value: string; label: string }[];
  /** Opsi dimuat dari jenis master data lain (mis. 'entity-types'). */
  optionsSource?: MasterDataKind;
  placeholder?: string;
  help?: string;
  /** Tidak bisa diubah setelah dibuat (kunci identitas / unik komposit). */
  readOnlyOnEdit?: boolean;
  /** Diisi otomatis bila kosong saat create (slug ← code). */
  autoFrom?: string;
}

export interface KindDef {
  kind: MasterDataKind;
  /** Label jamak untuk judul tab/tabel, mis. 'Industri'. */
  label: string;
  labelSingular: string;
  /** Field yang dicari lewat kotak pencarian. */
  searchFields: string[];
  fields: FieldDef[];
}

export const MASTER_DATA_KINDS: KindDef[] = [
  {
    kind: 'industries',
    label: 'Industri',
    labelSingular: 'Industri',
    searchFields: ['code', 'name', 'category'],
    fields: [
      { key: 'code', label: 'Kode', type: 'string', required: true, maxLength: 64, placeholder: 'mis. FNB', help: 'Huruf kapital, angka, underscore. Dipakai data tenant — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'name', label: 'Nama', type: 'string', required: true, maxLength: 200, placeholder: 'mis. Food & Beverages (F&B)' },
      { key: 'slug', label: 'Slug', type: 'string', maxLength: 200, placeholder: 'otomatis dari kode bila kosong', autoFrom: 'code' },
      { key: 'category', label: 'Kategori', type: 'string', maxLength: 100, placeholder: 'mis. Perdagangan & Jasa' },
      { key: 'description', label: 'Deskripsi', type: 'text', maxLength: 1000 },
      { key: 'aliases', label: 'Alias (pisahkan koma)', type: 'stringArray', placeholder: 'mis. Kuliner, Makanan & Minuman' },
      { key: 'searchKeywords', label: 'Kata kunci pencarian (pisahkan koma)', type: 'stringArray', placeholder: 'mis. resto, cafe, katering' },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
  {
    kind: 'business-types',
    label: 'Jenis Usaha',
    labelSingular: 'Jenis Usaha',
    searchFields: ['code', 'name'],
    fields: [
      { key: 'code', label: 'Kode', type: 'string', required: true, maxLength: 64, placeholder: 'UMKM / BADAN_USAHA', help: 'Dipakai data tenant — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'name', label: 'Nama', type: 'string', required: true, maxLength: 200 },
      { key: 'description', label: 'Deskripsi', type: 'text', maxLength: 1000 },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
  {
    kind: 'entity-types',
    label: 'Bentuk Badan Usaha',
    labelSingular: 'Bentuk Badan Usaha',
    searchFields: ['code', 'name'],
    fields: [
      { key: 'code', label: 'Kode', type: 'string', required: true, maxLength: 64, placeholder: 'mis. PT', help: 'Dipakai data tenant + syarat dokumen — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'name', label: 'Nama', type: 'string', required: true, maxLength: 200, placeholder: 'mis. Perseroan Terbatas' },
      { key: 'description', label: 'Deskripsi', type: 'text', maxLength: 1000 },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
  {
    kind: 'document-requirements',
    label: 'Syarat Dokumen',
    labelSingular: 'Syarat Dokumen',
    searchFields: ['docType', 'label'],
    fields: [
      { key: 'businessType', label: 'Jenis Usaha', type: 'enum', required: true, options: [{ value: 'UMKM', label: 'UMKM' }, { value: 'BADAN_USAHA', label: 'Badan Usaha' }], help: 'Bagian dari kunci unik — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'entityTypeCode', label: 'Bentuk Badan (opsional)', type: 'enum', optionsSource: 'entity-types', help: 'Kosong = berlaku untuk semua bentuk badan. Terisi = syarat khusus bentuk badan itu (menimpa syarat umum).' },
      { key: 'docType', label: 'Kode Dokumen', type: 'string', required: true, maxLength: 64, placeholder: 'mis. KTP, SK_KEMENKUMHAM', help: 'Bagian dari kunci unik — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'label', label: 'Label', type: 'string', required: true, maxLength: 200, placeholder: 'mis. KTP Direktur' },
      { key: 'description', label: 'Deskripsi / petunjuk', type: 'text', maxLength: 1000 },
      { key: 'maxBytes', label: 'Ukuran maks (byte)', type: 'number', required: true, min: 1, placeholder: 'mis. 1048576 = 1 MB' },
      { key: 'required', label: 'Wajib', type: 'boolean' },
      { key: 'multiple', label: 'Boleh banyak file', type: 'boolean' },
      { key: 'allowedMime', label: 'MIME diizinkan (pisahkan koma)', type: 'stringArray', placeholder: 'mis. application/pdf, image/jpeg, image/png' },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
  {
    kind: 'compression-profiles',
    label: 'Profil Kompresi',
    labelSingular: 'Profil Kompresi',
    searchFields: ['code', 'profile', 'engine'],
    fields: [
      { key: 'code', label: 'Kode', type: 'string', required: true, maxLength: 64, placeholder: 'mis. IMAGE_IDENTITY, PDF_SCAN', help: 'Dipakai acuan profil — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'fileType', label: 'Jenis File', type: 'enum', required: true, options: [{ value: 'IMAGE', label: 'Gambar (IMAGE)' }, { value: 'PDF', label: 'PDF' }] },
      { key: 'profile', label: 'Profil', type: 'string', required: true, maxLength: 32, placeholder: 'A / B / C / D / PDF_TEXT / PDF_SCAN' },
      { key: 'targetSizeBytes', label: 'Target ukuran akhir (byte)', type: 'number', required: true, min: 1, placeholder: 'mis. 1572864 = 1,5 MB' },
      { key: 'maxInputBytes', label: 'Ukuran input maks (byte)', type: 'number', required: true, min: 1, placeholder: 'mis. 20971520 = 20 MB' },
      { key: 'minQuality', label: 'Kualitas minimum (0–1)', type: 'float', min: 0, max: 1, placeholder: 'mis. 0.5 — kosong = tanpa batas' },
      { key: 'maxDimension', label: 'Dimensi maks (px)', type: 'number', min: 1, placeholder: 'mis. 2000 — kosong = tanpa batas' },
      { key: 'engine', label: 'Engine', type: 'string', maxLength: 64, placeholder: 'mis. browser-image-compression, qpdf, ghostscript-ebook' },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
  {
    kind: 'verification-policies',
    label: 'Kebijakan Verifikasi',
    labelSingular: 'Kebijakan Verifikasi',
    searchFields: ['key', 'name'],
    fields: [
      { key: 'key', label: 'Kunci', type: 'string', required: true, maxLength: 64, placeholder: 'mis. DEFAULT', help: 'Dipakai acuan kebijakan — tidak bisa diubah setelah dibuat.', readOnlyOnEdit: true },
      { key: 'name', label: 'Nama', type: 'string', required: true, maxLength: 200, placeholder: 'mis. Kebijakan Default' },
      { key: 'description', label: 'Deskripsi', type: 'text', maxLength: 1000 },
      { key: 'requireCompleteProfile', label: 'Pengajuan wajib profil lengkap', type: 'boolean', help: 'Bila aktif, perusahaan hanya bisa mengajukan verifikasi bila profil LENGKAP (aturan Fase 5).' },
      { key: 'minRequiredDocumentsPct', label: 'Ambang dokumen wajib (%)', type: 'number', required: true, min: 0, max: 100, help: 'Persentase dokumen wajib yang harus terunggah sebelum pengajuan (saat ini ditegakkan 100 via syarat profil lengkap).' },
      { key: 'allowPartialApproval', label: 'Izinkan approve sebagian', type: 'boolean', help: 'Master boleh menyetujui sebagian dokumen; perusahaan TERVERIFIKASI hanya bila tak ada lagi dokumen DIAJUKAN (aturan Fase 5).' },
      { key: 'revisionNoteMinLength', label: 'Panjang minimal alasan revisi/tolak', type: 'number', required: true, min: 1, help: 'Karakter minimal catatan Master saat minta perbaikan / menolak (saat ini 10, pola Jalur B).' },
      { key: 'isDefault', label: 'Jadikan kebijakan default', type: 'boolean', help: 'Hanya satu kebijakan default aktif pada satu waktu — mengaktifkan ini menonaktifkan default lain.' },
      { key: 'sortOrder', label: 'Urutan', type: 'number', min: 0 },
      { key: 'isActive', label: 'Aktif', type: 'boolean' },
    ],
  },
];

export const MASTER_DATA_KIND_MAP: Record<MasterDataKind, KindDef> = Object.fromEntries(
  MASTER_DATA_KINDS.map((k) => [k.kind, k]),
) as Record<MasterDataKind, KindDef>;

export const MASTER_DATA_KIND_LIST: MasterDataKind[] = MASTER_DATA_KINDS.map(
  (k) => k.kind,
);

export function isMasterDataKind(v: unknown): v is MasterDataKind {
  return typeof v === 'string' && v in MASTER_DATA_KIND_MAP;
}
