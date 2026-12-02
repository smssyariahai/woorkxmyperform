// Registry syarat dokumen + profil kompresi dari DB — WOORK Company
// Management 2.1, Fase 5.
//
// SUMBER TUNGGAL: tabel master DocumentRequirement / CompressionProfile
// (seed: scripts/seed-document-management.ts). Konstanta
// lib/perusahaan/constants.ts (DOC_TYPES_*) dan
// lib/perusahaan/compress-client.ts (COMPRESSION_PROFILES) tetap sebagai
// FALLBACK bila tabel kosong / master DB tidak bisa dibaca — API TIDAK
// PERNAH gagal hanya karena registry DB belum di-seed.
//
// CATATAN: labelPrompt/labelOptions (mis. LUAR/DALAM untuk foto lokasi,
// nama pengurus untuk KTP pengurus) adalah perilaku UI dan TIDAK ADA di
// tabel DB (spec Fase 5 tidak memintanya) — digabungkan dari konstanta
// saat pemetaan ke DocTypeDef. Bila nanti butuh dikelola admin (Fase 8),
// tambah kolomnya di tabel + seed.

import { masterPrisma } from '@/lib/tenant/master';
import {
  DOC_MIME,
  docTypesFor,
  findDocType,
  type DocTypeDef,
} from './constants';
import type { CompressionProfileSeed } from './document-management-seed';

/** DocTypeDef dari satu baris DocumentRequirement (+ labelPrompt dari konstanta). */
function rowToDef(row: {
  docType: string;
  label: string;
  description: string | null;
  maxBytes: number;
  required: boolean;
  multiple: boolean;
  allowedMime: string[];
}): DocTypeDef {
  const fallback = findDocType('UMKM', row.docType) ?? findDocType('BADAN_USAHA', row.docType);
  return {
    key: row.docType,
    label: row.label,
    category: row.allowedMime.includes('application/pdf') ? 'PDF' : 'FOTO',
    maxBytes: row.maxBytes,
    required: row.required,
    multiple: row.multiple,
    labelPrompt: fallback?.labelPrompt,
    labelOptions: fallback?.labelOptions,
    hint: row.description ?? fallback?.hint,
  };
}

/**
 * Daftar syarat dokumen untuk satu jenis usaha (opsional: bentuk badan).
 * Baris spesifik bentuk badan (entityTypeCode terisi) MENIMPA baris umum
 * dengan docType yang sama. Kosong/error → konstanta (fallback).
 */
export async function getDocumentRequirements(
  businessType: string | null | undefined,
  entityTypeCode?: string | null,
): Promise<DocTypeDef[]> {
  const fallback = docTypesFor(businessType);
  if (!businessType) return fallback;
  try {
    const rows = await masterPrisma.documentRequirement.findMany({
      where: { businessType, isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (rows.length === 0) return fallback;
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const prev = byKey.get(r.docType);
      // Baris umum dulu, lalu spesifik bentuk badan menimpa.
      if (!prev || (prev.entityTypeCode == null && r.entityTypeCode != null)) {
        byKey.set(r.docType, r);
      }
    }
    const defs = [...byKey.values()]
      .filter((r) => r.entityTypeCode == null || r.entityTypeCode === (entityTypeCode ?? null))
      .map(rowToDef);
    return defs.length > 0 ? defs : fallback;
  } catch {
    return fallback;
  }
}

/** Satu syarat dokumen dari DB (fallback konstanta bila tidak ada). */
export async function findDocumentRequirement(
  businessType: string | null | undefined,
  docType: string,
  entityTypeCode?: string | null,
): Promise<DocTypeDef | undefined> {
  const defs = await getDocumentRequirements(businessType, entityTypeCode);
  return defs.find((d) => d.key === docType);
}

/** MIME yang diizinkan satu syarat dokumen (dari DB, fallback DOC_MIME). */
export function allowedMimeFor(def: DocTypeDef): string[] {
  return DOC_MIME[def.category];
}

// ---------------------------------------------------------------------------
// Profil kompresi (baca saja — wiring runtime = lanjutan, lihat laporan)
// ---------------------------------------------------------------------------

/**
 * Profil kompresi aktif dari DB (diurutkan). null bila tabel kosong /
 * master DB tidak bisa dibaca — pemanggil memakai COMPRESSION_PROFILES
 * (Fase 3) / keputusan hardcoded pdf-engine (Fase 4).
 */
export async function getCompressionProfilesFromDb(): Promise<CompressionProfileSeed[] | null> {
  try {
    const rows = await masterPrisma.compressionProfile.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (rows.length === 0) return null;
    return rows.map((r) => ({
      code: r.code,
      fileType: r.fileType,
      profile: r.profile,
      targetSizeBytes: r.targetSizeBytes,
      maxInputBytes: r.maxInputBytes,
      minQuality: r.minQuality,
      maxDimension: r.maxDimension,
      engine: r.engine,
      sortOrder: r.sortOrder,
    }));
  } catch {
    return null;
  }
}
