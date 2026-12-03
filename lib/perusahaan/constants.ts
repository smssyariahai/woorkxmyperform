// Konstanta Modul Manajemen Perusahaan — WOORK.
// Semua nilai disimpan terstruktur (key), bukan teks bebas.

export const BUSINESS_TYPES = ['UMKM', 'BADAN_USAHA'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  UMKM: 'Usaha Perorangan / UMKM',
  BADAN_USAHA: 'Badan Usaha (PT, PT Perorangan, CV, dan sejenisnya)',
};

export const ENTITY_FORMS = [
  'PT',
  'PT_PERORANGAN',
  'CV',
  'FIRMA',
  'PERSEKUTUAN_PERDATA',
  'YAYASAN',
  'PERKUMPULAN_ASOSIASI',
  'KOPERASI',
  'BMT',
  'BANK_UMUM_SYARIAH',
  'BPR',
  'BPRS',
  'PJP',
  'DANA_PENSIUN',
  'BUMN',
  'BUMD',
  'BUMDES',
  'BADAN_LAYANAN_UMUM',
  'KEMENTERIAN',
  'LEMBAGA_PEMERINTAHAN',
  'PEMERINTAH_DAERAH',
  'PERGURUAN_TINGGI',
  'ORMAS_LSM',
  'BENTUK_USAHA_TETAP',
] as const;
export type EntityForm = (typeof ENTITY_FORMS)[number];

export const ENTITY_FORM_LABEL: Record<EntityForm, string> = {
  PT: 'PT (Perseroan Terbatas)',
  PT_PERORANGAN: 'PT Perorangan',
  CV: 'CV (Persekutuan Komanditer)',
  FIRMA: 'Firma (Fa)',
  PERSEKUTUAN_PERDATA: 'Persekutuan Perdata (Maatschap)',
  YAYASAN: 'Yayasan',
  PERKUMPULAN_ASOSIASI: 'Perkumpulan / Asosiasi',
  KOPERASI: 'Koperasi',
  BMT: 'BMT (Baitul Maal wat Tamwil)',
  BANK_UMUM_SYARIAH: 'Bank Umum / Bank Syariah',
  BPR: 'BPR (Bank Perkreditan Rakyat)',
  BPRS: 'BPRS (Bank Pembiayaan Rakyat Syariah)',
  PJP: 'Penyedia Jasa Pembayaran (PJP)',
  DANA_PENSIUN: 'Dana Pensiun (Dapen)',
  BUMN: 'BUMN (Badan Usaha Pemerintah)',
  BUMD: 'BUMD (Badan Usaha Milik Daerah)',
  BUMDES: 'BUMDes (Badan Usaha Milik Desa)',
  BADAN_LAYANAN_UMUM: 'Badan Layanan Umum (BLU / BLUD)',
  KEMENTERIAN: 'Kementerian',
  LEMBAGA_PEMERINTAHAN: 'Lembaga Pemerintahan',
  PEMERINTAH_DAERAH: 'Pemerintah Daerah (Pemprov / Pemkab / Pemkot)',
  PERGURUAN_TINGGI: 'Perguruan Tinggi',
  ORMAS_LSM: 'Ormas / LSM',
  BENTUK_USAHA_TETAP: 'Bentuk Usaha Tetap (BUT / Kantor Perwakilan Asing)',
};

export const INDUSTRIES = [
  { key: 'ACCOUNTING_TAX_AUDIT_FIRM', label: 'Accounting, Tax & Audit Firm' },
  { key: 'AGRICULTURE', label: 'Agriculture' },
  { key: 'AI_DATA_ANALYTICS', label: 'AI & Data Analytics' },
  { key: 'ANIMATION_FILM_PRODUCTION_HOUSE', label: 'Animation, Film & Production House (PH)' },
  { key: 'ARCHITECTURE_INTERIOR_DESIGN', label: 'Architecture & Interior Design' },
  { key: 'ASSOCIATION_ORGANISASI_PROFESI', label: 'Association / Organisasi Profesi' },
  { key: 'AUTOMOTIVE', label: 'Automotive' },
  { key: 'AUTOMOTIVE_REPAIR_BENGKEL_CAR_WASH', label: 'Automotive Repair / Bengkel & Car Wash' },
  { key: 'AVIATION_AEROSPACE', label: 'Aviation & Aerospace' },
  { key: 'BANKING', label: 'Banking' },
  { key: 'BEAUTY_CLINIC_AESTHETIC', label: 'Beauty Clinic & Aesthetic' },
  { key: 'BPR_BPRS', label: 'BPR / BPRS' },
  { key: 'BUILDING_MATERIALS_TOKO_BANGUNAN', label: 'Building Materials / Toko Bangunan' },
  { key: 'BUMN_BUMD', label: 'BUMN / BUMD' },
  { key: 'BUSINESS_MANAGEMENT_CONSULTING', label: 'Business & Management Consulting' },
  { key: 'CAPITAL_MARKET', label: 'Capital Market' },
  { key: 'CEMENT_CERAMICS_GLASS', label: 'Cement, Ceramics & Glass' },
  { key: 'CHEMICAL', label: 'Chemical' },
  { key: 'CHILDCARE_ELDERCARE', label: 'Childcare & Eldercare (Daycare & Perawatan Lansia)' },
  { key: 'COMMUNITY_KOMUNITAS_KLUB', label: 'Community / Komunitas & Klub' },
  { key: 'CONSTRUCTION_CIVIL_ENGINEERING', label: 'Construction & Civil Engineering' },
  { key: 'CONTENT_CREATOR_MCN_TALENT_MANAGEMENT', label: 'Content Creator, MCN & Talent Management' },
  { key: 'COSMETIC', label: 'Cosmetic' },
  { key: 'COURSES', label: 'Courses' },
  { key: 'CREDIT_GUARANTEE_LEMBAGA_PENJAMINAN', label: 'Credit Guarantee / Lembaga Penjaminan' },
  { key: 'CROWDFUNDING_DONATION', label: 'Crowdfunding / Donation' },
  { key: 'CRYPTO_EXCHANGERS', label: 'Crypto Exchangers' },
  { key: 'CYBERSECURITY', label: 'Cybersecurity' },
  { key: 'DEFENSE_MILITARY', label: 'Defense & Military (Pertahanan & Alutsista)' },
  { key: 'DIGITAL_MARKETING_CREATIVE_AGENCY', label: 'Digital Marketing & Creative Agency' },
  { key: 'ECOMMERCE_JASA', label: 'eCommerce Jasa / Service' },
  { key: 'ECOMMERCE_PROPERTY', label: 'eCommerce Property' },
  { key: 'ECOMMERCE_TRAVEL', label: 'eCommerce Travel' },
  { key: 'ECOMMERCE_MARKETPLACE', label: 'eCommerce / Marketplace' },
  { key: 'EDUTECH', label: 'Education Tech (EduTech)' },
  { key: 'EDUCATIONAL_INSTITUTION', label: 'Educational Institution (Non-Formal / Bimbel / PAUD)' },
  { key: 'ELECTRONIC', label: 'Electronic' },
  { key: 'ENERGY_UTILITIES', label: 'Energy & Utilities' },
  { key: 'ENTERTAINMENT_RECREATION', label: 'Entertainment & Recreation' },
  { key: 'ENVIRONMENTAL_CARBON_SERVICES', label: 'Environmental & Carbon Services (Lingkungan & Bursa Karbon)' },
  { key: 'EVENT_ORGANIZER_WEDDING_ORGANIZER', label: 'Event Organizer (EO) & Wedding Organizer (WO)' },
  { key: 'EXPEDITION', label: 'Expedition' },
  { key: 'FACILITY_MANAGEMENT_CLEANING_SERVICE', label: 'Facility Management / Cleaning Service' },
  { key: 'FASHION', label: 'Fashion' },
  { key: 'FISHERY_MARINE_AQUACULTURE', label: 'Fishery & Marine / Aquaculture' },
  { key: 'FITNESS_GYM_SPORTS_CENTER', label: 'Fitness, Gym & Sports Center' },
  { key: 'FMCG_CPG', label: 'FMCG / CPG' },
  { key: 'FNB', label: 'Food & Beverages (F&B)' },
  { key: 'FORESTRY_PLANTATION', label: 'Forestry & Plantation (Sawit, Karet, dll.)' },
  { key: 'FUNERAL_CEMETERY_SERVICES', label: 'Funeral & Cemetery Services' },
  { key: 'FURNITURE', label: 'Furniture' },
  { key: 'GAMING', label: 'Gaming' },
  { key: 'GOVERNMENT_PEMERINTAHAN', label: 'Government / Pemerintahan' },
  { key: 'GROCERY_TECH', label: 'Grocery / GroceryTech' },
  { key: 'HEALTHTECH', label: 'HealthTech' },
  { key: 'HEAVY_EQUIPMENT', label: 'Heavy Equipment (Alat Berat)' },
  { key: 'HOSPITAL', label: 'Hospital' },
  { key: 'HOTEL_VILLAS', label: 'Hotel Group / Villas' },
  { key: 'HRTECH', label: 'Human Resource Tech (HRTech / Management)' },
  { key: 'HR_PAYROLL_OUTSOURCING', label: 'Human Resource / Payroll Outsourcing' },
  { key: 'INSURANCE_INSURTECH', label: 'Insurance & InsurTech' },
  { key: 'INTERNATIONAL_ORGANIZATION_EMBASSY', label: 'International Organization & Embassy' },
  { key: 'ISP_DATA_CENTER', label: 'ISP & Data Center' },
  { key: 'IT_SOLUTION', label: 'IT Solution' },
  { key: 'JEWELRY_GOLD', label: 'Jewelry & Gold' },
  { key: 'KOPERASI_JASA', label: 'Koperasi Jasa' },
  { key: 'KOPERASI_PEGAWAI', label: 'Koperasi Pegawai' },
  { key: 'KOPERASI_SERBA_USAHA', label: 'Koperasi Serba Usaha' },
  { key: 'KOPERASI_SIMPAN_PINJAM', label: 'Koperasi Simpan Pinjam' },
  { key: 'KOPERASI_SIMPAN_PINJAM_SYARIAH', label: 'Koperasi Simpan Pinjam Syariah' },
  { key: 'LABORATORIUM', label: 'Laboratorium' },
  { key: 'LAUNDRY_DRY_CLEANING', label: 'Laundry & Dry Cleaning' },
  { key: 'LEGAL_LAW_FIRM_NOTARY', label: 'Legal / Law Firm & Notary' },
  { key: 'LOGISTICS', label: 'Logistics' },
  { key: 'MARITIME_SHIPPING', label: 'Maritime & Shipping (Pelayaran & Perkapalan)' },
  { key: 'MEDIA_PR_ADVERTISING_EVENTS', label: 'Media / PR / Advertising / Events' },
  { key: 'MEDICAL_CLINIC', label: 'Medical Clinic' },
  { key: 'MEDICAL_DEVICES_HEALTHCARE_EQUIPMENT', label: 'Medical Devices & Healthcare Equipment (Alkes)' },
  { key: 'MICROFINANCE_INSTITUTION_LKM', label: 'Microfinance Institution / LKM' },
  { key: 'MINING', label: 'Mining' },
  { key: 'MLM', label: 'MLM' },
  { key: 'MONEY_CHANGER_VALAS', label: 'Money Changer / Valas' },
  { key: 'MULTIFINANCE_LEASING', label: 'Multifinance / Leasing' },
  { key: 'NGO_LSM', label: 'NGO / LSM' },
  { key: 'OIL_GAS', label: 'Oil & Gas (Migas)' },
  { key: 'ONLINE_MOBILE_POS', label: 'Online / Mobile POS' },
  { key: 'OUTSOURCING', label: 'Outsourcing' },
  { key: 'P2P_LENDING', label: 'P2P Lending (Konsumtif)' },
  { key: 'PACKAGING_PRINTING', label: 'Packaging & Printing' },
  { key: 'PAPER_PULP', label: 'Paper & Pulp' },
  { key: 'PAYMENT_GATEWAY_REMITTANCE', label: 'Payment / Payment Gateway / Remittance' },
  { key: 'PEGADAIAN_PAWNSHOP', label: 'Pegadaian / Pawnshop' },
  { key: 'PENSION_FUND', label: 'Pension Fund (Dana Pensiun / DPLK)' },
  { key: 'PET_SHOP_VETERINARY', label: 'Pet Shop & Veterinary' },
  { key: 'PHARMACEUTICAL_MANUFACTURING', label: 'Pharmaceutical Manufacturing' },
  { key: 'PHARMACY', label: 'Pharmacy' },
  { key: 'PHOTOGRAPHY_VIDEOGRAPHY_SERVICES', label: 'Photography & Videography Services' },
  { key: 'PLASTICS_RUBBER', label: 'Plastics & Rubber' },
  { key: 'PORT_TERMINAL_OPERATIONS', label: 'Port & Terminal Operations (Kepelabuhanan)' },
  { key: 'PROPERTY_REAL_ESTATE', label: 'Property & Real Estate' },
  { key: 'RELIGIOUS_INSTITUTION', label: 'Religious Institution (Masjid, Gereja, Pesantren, LAZ)' },
  { key: 'RENEWABLE_ENERGY', label: 'Renewable Energy' },
  { key: 'RENTAL_LEASING', label: 'Rental & Leasing' },
  { key: 'RESEARCH_DEVELOPMENT_LEMBAGA_RISET', label: 'Research & Development / Lembaga Riset' },
  { key: 'SAAS', label: 'SaaS (Software as a Service)' },
  { key: 'SALON_BARBERSHOP_SPA', label: 'Salon, Barbershop & Spa' },
  { key: 'SCHOOLS', label: 'Schools' },
  { key: 'SECURITY_SERVICES', label: 'Security Services (BUJP)' },
  { key: 'SHIPBUILDING_MARINE_ENGINEERING', label: 'Shipbuilding & Marine Engineering (Galangan Kapal)' },
  { key: 'SME_LENDING', label: 'SME Lending' },
  { key: 'SOCIAL_COMMERCE_ENABLER', label: 'Social Commerce & Enabler' },
  { key: 'STEEL_METAL', label: 'Steel & Metal' },
  { key: 'STREAMING_OTT_PLATFORM', label: 'Streaming & OTT Platform' },
  { key: 'SUPERMARKET_MINIMARKET_HYPERMARKET', label: 'Supermarket / Minimarket / Hypermarket' },
  { key: 'TELECOMMUNICATION', label: 'Telecommunication (Telco)' },
  { key: 'TEXTILE_GARMENTS', label: 'Textile & Garments' },
  { key: 'TICKETING', label: 'Ticketing' },
  { key: 'TOBACCO_VAPE_INDUSTRY', label: 'Tobacco & Vape Industry' },
  { key: 'TOYS_SPORTS_MUSICAL_INSTRUMENTS', label: 'Toys, Sports & Musical Instruments' },
  { key: 'TRADING_EXPORT_IMPORT', label: 'Trading & Export-Import' },
  { key: 'TRANSLATION_LOCALIZATION_SERVICES', label: 'Translation & Localization Services' },
  { key: 'TRANSPORTATION', label: 'Transportation' },
  { key: 'TRAVEL', label: 'Travel' },
  { key: 'UNIVERSITIES', label: 'Universities' },
  { key: 'VENTURE_CAPITAL_PRIVATE_EQUITY', label: 'Venture Capital & Private Equity' },
  { key: 'WASTE_MANAGEMENT_RECYCLING', label: 'Waste Management & Recycling' },
  { key: 'WEALTH_MANAGEMENT_ROBO_ADVISOR', label: 'Wealth Management / Robo-Advisor' },
  { key: 'WHOLESALE_DISTRIBUTION', label: 'Wholesale & Distribution' },
  { key: 'YAYASAN_KEAGAMAAN', label: 'Yayasan Keagamaan' },
  { key: 'YAYASAN_KEMANUSIAAN', label: 'Yayasan Kemanusiaan' },
  { key: 'YAYASAN_SOSIAL', label: 'Yayasan Sosial' },
  { key: 'LAINNYA', label: 'Lainnya... (Ketik Sendiri)' },
] as const;

export const INDUSTRY_KEYS = INDUSTRIES.map((i) => i.key) as unknown as string[];
export const INDUSTRY_LABEL: Record<string, string> = Object.fromEntries(
  INDUSTRIES.map((i) => [i.key, i.label])
);

// Posisi jabatan Akun Master (disimpan di Membership.jobTitle).
export const POSITIONS = [
  'Business Owner',
  'C-Level (CEO/CFO/COO etc)',
  'Senior Manager (Head/VP, etc)',
  'Staff',
  'Lainnya',
] as const;
export const POSITION_OTHER = 'Lainnya';

/**
 * Selesaikan pilihan posisi jabatan menjadi SATU string yang disimpan:
 * pilihan 'Lainnya' memakai teks bebas yang diketik user, pilihan lain
 * memakai label opsi itu sendiri. Pola yang sama dengan
 * MasterAccountTab (position/customPosition) — dipakai /register +
 * wizard publik agar keduanya menyimpan nilai yang sama.
 */
export function resolveAdminPosition(position: string, customPosition: string): string {
  return position === POSITION_OTHER ? customPosition.trim() : position.trim();
}

/**
 * Pecah nilai posisi tersimpan menjadi (pilihan dropdown, teks bebas):
 * nilai yang ada di POSITIONS (kecuali 'Lainnya') kembali apa adanya;
 * nilai lain (teks bebas 'Lainnya' lama) menjadi pilihan 'Lainnya' +
 * teksnya. Dipakai prefill kirim ulang.
 */
export function splitAdminPosition(resolved: string | undefined | null): {
  position: string;
  customPosition: string;
} {
  const v = (resolved ?? '').trim();
  if (!v) return { position: '', customPosition: '' };
  if ((POSITIONS as readonly string[]).includes(v) && v !== POSITION_OTHER) {
    return { position: v, customPosition: '' };
  }
  if (v === POSITION_OTHER) return { position: POSITION_OTHER, customPosition: '' };
  return { position: POSITION_OTHER, customPosition: v };
}

/**
 * Surat Kuasa Pendaftaran wajib bila pilihan posisi mentah adalah Staff
 * atau Lainnya — surat kuasa ditandatangani petugas berwenang (C level).
 * C Level / Senior Manager / Business Owner tidak wajib melampirkannya.
 */
export function powerOfAttorneyRequiredForPosition(position: string): boolean {
  return position === 'Staff' || position === POSITION_OTHER;
}

/** Sama seperti di atas, tapi dari nilai posisi yang SUDAH diselesaikan
 *  (resolveAdminPosition): teks bebas 'Lainnya' tidak ada di POSITIONS,
 *  jadi ikut terhitung wajib; 'Staff' dan 'Lainnya' eksplisit. */
export function powerOfAttorneyRequiredForAdminPosition(resolved: string): boolean {
  const v = resolved.trim();
  if (v === 'Staff' || v === POSITION_OTHER) return true;
  return !(POSITIONS as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Dokumen legalitas per jenis usaha
// ---------------------------------------------------------------------------

export type DocCategory = 'FOTO' | 'PDF';

export interface DocTypeDef {
  key: string;
  label: string;
  category: DocCategory;
  maxBytes: number;
  required: boolean;
  multiple: boolean;
  /** Bila ada, UI meminta label tambahan (teks bebas atau pilihan). */
  labelPrompt?: string;
  labelOptions?: string[];
  hint?: string;
}

const MB = 1024 * 1024;

export const DOC_TYPES_UMKM: DocTypeDef[] = [
  {
    key: 'KTP',
    label: 'e-KTP / Paspor (WNA)',
    category: 'FOTO',
    maxBytes: 1 * MB,
    required: true,
    multiple: false,
    hint: 'Pastikan gambar dapat dibaca dengan jelas.',
  },
  {
    key: 'SELFIE_KTP',
    label: 'Selfie dengan Membawa e-KTP / Paspor (WNA)',
    category: 'FOTO',
    maxBytes: 1 * MB,
    required: true,
    multiple: false,
    hint: 'Foto harus menampilkan wajah dan dokumen identitas.',
  },
  {
    key: 'FOTO_LOKASI_USAHA',
    label: 'Foto Lokasi Usaha',
    category: 'FOTO',
    maxBytes: 2 * MB,
    required: true,
    multiple: true,
    hint: 'Dapat mengunggah lebih dari satu foto (bagian luar / area usaha).',
  },
  {
    key: 'IZIN_USAHA',
    label: 'Dokumen Izin Usaha (Jika Ada)',
    category: 'PDF',
    maxBytes: 5 * MB,
    required: false,
    multiple: false,
    hint: 'Boleh dilewati bila belum memilikinya.',
  },
];

export const DOC_TYPES_BADAN_USAHA: DocTypeDef[] = [
  {
    key: 'SK_KEMENKUMHAM',
    label: 'SK Kemenkumham',
    category: 'PDF',
    maxBytes: 5 * MB,
    required: true,
    multiple: false,
  },
  {
    key: 'ANGGARAN_DASAR',
    label: 'Anggaran Dasar dan Perubahannya',
    category: 'PDF',
    maxBytes: 10 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'AKTA_PENDIRIAN',
    label: 'Akta Pendirian dan Perubahannya',
    category: 'PDF',
    maxBytes: 10 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'COMPANY_PROFILE',
    label: 'Company Profile',
    category: 'PDF',
    maxBytes: 10 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'NPWP_PERUSAHAAN',
    label: 'NPWP Perusahaan',
    category: 'PDF',
    maxBytes: 1 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'SIUP',
    label: 'Surat Izin Usaha Perdagangan (SIUP)',
    category: 'PDF',
    maxBytes: 5 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'NIB',
    label: 'Nomor Induk Berusaha (NIB)',
    category: 'PDF',
    maxBytes: 1 * MB,
    required: false,
    multiple: false,
    hint: 'Dapat diunggah kemudian.',
  },
  {
    key: 'FOTO_LOKASI_PERUSAHAAN',
    label: 'Foto Lokasi Perusahaan (Luar dan Dalam)',
    category: 'FOTO',
    maxBytes: 2 * MB,
    required: false,
    multiple: true,
    labelPrompt: 'Kategori foto',
    labelOptions: ['LUAR', 'DALAM'],
    hint: 'Maksimal 2 MB per file. Pilih kategori luar atau dalam.',
  },
  {
    key: 'KTP_PENGURUS',
    label: 'KTP Pengurus',
    category: 'FOTO',
    maxBytes: 2 * MB,
    required: false,
    multiple: true,
    labelPrompt: 'Nama pengurus',
    hint: 'Isi nama pengurus untuk setiap dokumen yang diunggah.',
  },
  {
    key: 'KTP_PIC',
    label: 'KTP Project Manager / PIC',
    category: 'FOTO',
    maxBytes: 2 * MB,
    required: false,
    multiple: false,
  },
];

export function docTypesFor(businessType: string | null | undefined): DocTypeDef[] {
  if (businessType === 'BADAN_USAHA') return DOC_TYPES_BADAN_USAHA;
  if (businessType === 'UMKM') return DOC_TYPES_UMKM;
  return [];
}

export function findDocType(businessType: string | null | undefined, key: string): DocTypeDef | undefined {
  return docTypesFor(businessType).find((d) => d.key === key);
}

/** MIME yang diizinkan per kategori dokumen. */
export const DOC_MIME: Record<DocCategory, string[]> = {
  FOTO: ['image/jpeg', 'image/png', 'image/webp'],
  PDF: ['application/pdf'],
};

export const DOC_EXT: Record<DocCategory, string[]> = {
  FOTO: ['.jpg', '.jpeg', '.png', '.webp'],
  PDF: ['.pdf'],
};

/** Label industri dari code (fallback: code apa adanya; 'LAINNYA' + nama custom). */
export function industryLabelFor(
  code: string | null | undefined,
  customName?: string | null,
): string | null {
  if (!code) return null;
  if (code === 'LAINNYA') return customName?.trim() ? `${customName.trim()} (Lainnya)` : 'Lainnya';
  return INDUSTRIES.find((i) => i.key === code)?.label ?? code;
}

/** Label bentuk badan usaha dari code (fallback: code apa adanya). */
export function entityFormLabelFor(code: string | null | undefined): string | null {
  if (!code) return null;
  return ENTITY_FORM_LABEL[code as EntityForm] ?? code;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Validasi nomor telepon longgar (Indonesia / internasional). */
export function isValidPhone(value: string): boolean {
  const v = value.trim();
  return /^\+?[0-9][0-9\s\-()]{7,19}$/.test(v);
}
