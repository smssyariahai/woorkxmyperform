// Data seed registry dokumen + profil kompresi — WOORK Company Management
// 2.1, Fase 5. Satu source of truth untuk scripts/seed-document-management.ts.
//
// - DOCUMENT_REQUIREMENTS_SEED: diturunkan dari DOC_TYPES_UMKM (4) +
//   DOC_TYPES_BADAN_USAHA (10) di lib/perusahaan/constants.ts (sumber yang
//   sama dipakai UI + validasi server hari ini). allowedMime dari DOC_MIME;
//   description dari hint. entityTypeCode null = berlaku semua bentuk
//   badan (belum ada syarat spesifik bentuk badan di konstanta — bila
//   nanti ada, tambah baris dengan entityTypeCode terisi).
// - COMPRESSION_PROFILES_SEED: profil gambar A–D dari
//   lib/perusahaan/compress-client.ts COMPRESSION_PROFILES (Fase 3) +
//   profil PDF dari decision engine lib/perusahaan/pdf-engine.ts (Fase 4:
//   qpdf untuk PDF teks, Ghostscript /ebook untuk PDF scan dengan fallback
//   /screen). Nilai di sini adalah SALINAN seed — runtime Fase 3/4 tetap
//   memakai konstanta/keputusan hardcoded-nya sampai wiring runtime
//   (baca profil dari DB) dikerjakan sebagai lanjutan; JANGAN ubah nilai
//   di sini tanpa menyelaraskan COMPRESSION_PROFILES / pdf-engine.

import {
  DOC_MIME,
  DOC_TYPES_BADAN_USAHA,
  DOC_TYPES_UMKM,
  type DocTypeDef,
} from './constants';

const MB = 1024 * 1024;

export interface DocumentRequirementSeed {
  businessType: string;
  entityTypeCode: string | null;
  docType: string;
  label: string;
  description: string | null;
  maxBytes: number;
  required: boolean;
  multiple: boolean;
  allowedMime: string[];
  sortOrder: number;
}

function fromDef(businessType: string, def: DocTypeDef, sortOrder: number): DocumentRequirementSeed {
  return {
    businessType,
    entityTypeCode: null,
    docType: def.key,
    label: def.label,
    description: def.hint ?? null,
    maxBytes: def.maxBytes,
    required: def.required,
    multiple: def.multiple,
    allowedMime: [...DOC_MIME[def.category]],
    sortOrder,
  };
}

export const DOCUMENT_REQUIREMENTS_SEED: DocumentRequirementSeed[] = [
  ...DOC_TYPES_UMKM.map((d, i) => fromDef('UMKM', d, i)),
  ...DOC_TYPES_BADAN_USAHA.map((d, i) => fromDef('BADAN_USAHA', d, i)),
];

export interface CompressionProfileSeed {
  code: string;
  fileType: string;
  profile: string;
  targetSizeBytes: number;
  maxInputBytes: number;
  minQuality: number | null;
  maxDimension: number | null;
  engine: string | null;
  sortOrder: number;
}

export const COMPRESSION_PROFILES_SEED: CompressionProfileSeed[] = [
  {
    code: 'IMAGE_IDENTITY',
    fileType: 'IMAGE',
    profile: 'A',
    targetSizeBytes: Math.round(1.5 * MB),
    maxInputBytes: 20 * MB,
    minQuality: 0.9,
    maxDimension: 2000,
    engine: 'browser-image-compression',
    sortOrder: 0,
  },
  {
    code: 'IMAGE_SELFIE',
    fileType: 'IMAGE',
    profile: 'B',
    targetSizeBytes: 1 * MB,
    maxInputBytes: 20 * MB,
    minQuality: 0.88,
    maxDimension: 1600,
    engine: 'browser-image-compression',
    sortOrder: 1,
  },
  {
    code: 'IMAGE_LOCATION',
    fileType: 'IMAGE',
    profile: 'C',
    targetSizeBytes: 2 * MB,
    maxInputBytes: 25 * MB,
    minQuality: 0.9,
    maxDimension: 2000,
    engine: 'browser-image-compression',
    sortOrder: 2,
  },
  {
    code: 'IMAGE_LOGO',
    fileType: 'IMAGE',
    profile: 'D',
    targetSizeBytes: 1 * MB,
    maxInputBytes: 10 * MB,
    minQuality: 0.92,
    maxDimension: 512,
    engine: 'browser-image-compression',
    sortOrder: 3,
  },
  {
    code: 'PDF_TEXT',
    fileType: 'PDF',
    profile: 'PDF_TEXT',
    // qpdf hanya optimasi struktur (~15% pada sampel benchmark) — tidak
    // menarget ukuran tertentu; 5 MB = batas dokumen teks yang paling
    // umum (SK). Target NYATA worker = DocTypeDef.maxBytes per dokumen.
    targetSizeBytes: 5 * MB,
    maxInputBytes: 10 * MB,
    minQuality: null,
    maxDimension: null,
    engine: 'qpdf',
    sortOrder: 4,
  },
  {
    code: 'PDF_SCAN',
    fileType: 'PDF',
    profile: 'PDF_SCAN',
    // Ghostscript /ebook dulu, fallback /screen bila hasil masih di atas
    // target (lihat lib/perusahaan/pdf-engine.ts). 1 MB = target default;
    // target NYATA worker = DocTypeDef.maxBytes per dokumen.
    targetSizeBytes: 1 * MB,
    maxInputBytes: 25 * MB,
    minQuality: null,
    maxDimension: null,
    engine: 'ghostscript-ebook',
    sortOrder: 5,
  },
];
