// Master data untuk Smart Autocomplete (Fase 1 Company Management 2.1).
//
// Sumber utama: API publik baru `GET /api/public/master-data/{industries,
// business-types, entity-types}` (kontrak: `{success, data: {items:
// [{id, code, name, slug, category, aliases, searchKeywords}], total}}`
// atau array langsung di `data`). Endpoint itu dibangun worker backend
// paralel — saat belum tersedia, hook jatuh ke konstanta lokal
// (lib/perusahaan/constants.ts) sebagai fallback dan melaporkan
// `source: 'fallback'`. Hasil fetch di-cache di memori sekali per sesi
// (tidak ada request per keystroke — filtering dilakukan lokal di
// komponen, spec §10.4).
'use client';

import { useEffect, useState } from 'react';
import type { SmartOption } from './autocomplete';
import {
  BUSINESS_TYPE_LABEL,
  BUSINESS_TYPES,
  ENTITY_FORM_LABEL,
  ENTITY_FORMS,
  INDUSTRIES,
  POSITIONS,
} from './constants';

export type MasterDataKind = 'industries' | 'business-types' | 'entity-types';

export interface MasterDataResult {
  options: SmartOption[];
  loading: boolean;
  /** Pesan error bila fetch API gagal (fallback tetap dipakai). */
  error: string | null;
  source: 'api' | 'fallback';
  /** Coba muat ulang dari API (dipakai tombol "Coba lagi"). */
  retry: () => void;
}

// Alias/keyword terkontrol untuk fallback konstanta (dari contoh spec
// §10.2 / audit §2.5 — KSPPS → Koperasi Simpan Pinjam Syariah, dst.).
// API mengembalikan alias sendiri bila tersedia; map ini HANYA fallback.
const INDUSTRY_ALIASES: Record<string, { aliases?: string[]; keywords?: string[] }> = {
  KOPERASI_SIMPAN_PINJAM_SYARIAH: {
    aliases: ['KSPPS', 'Koperasi Syariah'],
    keywords: ['syariah', 'simpan pinjam', 'koperasi syariah'],
  },
  KOPERASI_SIMPAN_PINJAM: {
    aliases: ['KSP'],
    keywords: ['simpan pinjam', 'koperasi'],
  },
  KOPERASI_JASA: { keywords: ['koperasi'] },
  KOPERASI_PEGAWAI: { keywords: ['koperasi'] },
  KOPERASI_SERBA_USAHA: { keywords: ['koperasi'] },
  IT_SOLUTION: {
    aliases: ['Software', 'Software House'],
    keywords: ['software', 'perangkat lunak', 'teknologi informasi', 'IT'],
  },
  HOSPITAL: { aliases: ['Rumah Sakit', 'RS'], keywords: ['rumah sakit', 'kesehatan'] },
  MEDICAL_CLINIC: { keywords: ['klinik', 'kesehatan'] },
  HEALTHTECH: { keywords: ['kesehatan', 'teknologi kesehatan'] },
  FNB: {
    aliases: ['F&B', 'Kuliner'],
    keywords: ['kuliner', 'makanan', 'minuman', 'restoran', 'kafe'],
  },
  AUTOMOTIVE: { keywords: ['bengkel', 'otomotif', 'mobil', 'motor'] },
  BANKING: { aliases: ['Bank'], keywords: ['bank', 'perbankan'] },
  SCHOOLS: { keywords: ['pendidikan', 'sekolah'] },
  UNIVERSITIES: { keywords: ['pendidikan', 'universitas', 'kampus'] },
  EDUTECH: { keywords: ['pendidikan', 'edukasi'] },
  COURSES: { keywords: ['pendidikan', 'kursus', 'pelatihan'] },
  FASHION: { keywords: ['pakaian', 'busana'] },
  PHARMACY: { aliases: ['Apotek'], keywords: ['apotek', 'obat'] },
  LOGISTICS: { keywords: ['logistik', 'pengiriman', 'ekspedisi'] },
  EXPEDITION: { keywords: ['ekspedisi', 'pengiriman'] },
  PROPERTY_REAL_ESTATE: { keywords: ['properti', 'real estate'] },
  INSURANCE_INSURTECH: { aliases: ['Asuransi'], keywords: ['asuransi'] },
  PAYMENT_GATEWAY_REMITTANCE: { keywords: ['pembayaran', 'payment gateway', 'remitansi'] },
  AGRICULTURE: { aliases: ['Pertanian'], keywords: ['pertanian', 'perkebunan'] },
  MINING: { aliases: ['Pertambangan'], keywords: ['tambang'] },
  TEXTILE_GARMENTS: { keywords: ['tekstil', 'garmen', 'konveksi'] },
  TRAVEL: { keywords: ['travel', 'wisata', 'tour'] },
  ECOMMERCE_MARKETPLACE: { keywords: ['ecommerce', 'marketplace', 'toko online'] },
};

const ENTITY_KEYWORDS: Record<string, string[]> = {
  PT: ['perseroan terbatas'],
  PT_PERORANGAN: ['perorangan', 'perseroan perorangan'],
  PJP: ['penyedia jasa pembayaran'],
  CV: ['persekutuan komanditer', 'commanditaire vennootschap'],
  YAYASAN: ['yayasan'],
  KOPERASI: ['koperasi'],
  FIRMA: ['firma'],
  BMT: ['baitul maal wat tamwil'],
  BANK_UMUM_SYARIAH: ['bank umum', 'bank syariah', 'syariah'],
  BPR: ['bank perkreditan rakyat'],
  BPRS: ['bank perkreditan rakyat syariah', 'syariah'],
  BANK: ['bank'],
  BUP: ['badan usaha pemerintah'],
  BUMN: ['bumn', 'badan usaha milik negara'],
  BUMD: ['bumd', 'badan usaha milik daerah'],
  BUMDES: ['bumdes', 'badan usaha milik desa'],
  BADAN_LAYANAN_UMUM: ['badan layanan umum', 'blu', 'blud'],
  DANA_PENSIUN: ['dana pensiun', 'dapen'],
  KEMENTERIAN: ['kementerian'],
  LEMBAGA_PEMERINTAHAN: ['lembaga pemerintahan'],
  PEMERINTAH_DAERAH: ['pemerintah daerah', 'pemprov', 'pemkab', 'pemkot'],
  PERGURUAN_TINGGI: ['perguruan tinggi', 'universitas', 'kampus'],
  ORMAS_LSM: ['ormas', 'lsm'],
  BENTUK_USAHA_TETAP: ['bentuk usaha tetap', 'but', 'kantor perwakilan asing'],
};

export function industryOptionsFromConstants(): SmartOption[] {
  return INDUSTRIES.map((i) => ({
    id: i.key,
    label: i.label,
    value: i.key,
    aliases: INDUSTRY_ALIASES[i.key]?.aliases,
    keywords: INDUSTRY_ALIASES[i.key]?.keywords,
  }));
}

export function entityFormOptionsFromConstants(): SmartOption[] {
  return ENTITY_FORMS.map((f) => ({
    id: f,
    label: ENTITY_FORM_LABEL[f],
    value: f,
    keywords: ENTITY_KEYWORDS[f],
  }));
}

export function businessTypeOptionsFromConstants(): SmartOption[] {
  return BUSINESS_TYPES.map((t) => ({
    id: t,
    label: BUSINESS_TYPE_LABEL[t],
    value: t,
  }));
}

/** Opsi statis posisi jabatan — dari constants, BUKAN API (sesuai tugas). */
export function positionOptionsFromConstants(): SmartOption[] {
  return POSITIONS.map((p) => ({ id: p, label: p, value: p }));
}

function fallbackOptions(kind: MasterDataKind): SmartOption[] {
  if (kind === 'industries') return industryOptionsFromConstants();
  if (kind === 'entity-types') return entityFormOptionsFromConstants();
  return businessTypeOptionsFromConstants();
}

interface ApiItem {
  id?: string;
  code?: string;
  slug?: string;
  name?: string;
  label?: string;
  category?: string;
  aliases?: string[];
  searchKeywords?: string[];
  keywords?: string[];
}

function mapApiItems(items: ApiItem[]): SmartOption[] {
  return items
    .filter((it) => it && (it.name || it.label))
    .map((it) => ({
      id: String(it.id ?? it.code ?? it.slug ?? it.name ?? it.label),
      label: String(it.name ?? it.label),
      value: String(it.code ?? it.slug ?? it.id ?? it.name ?? it.label),
      category: it.category,
      aliases: it.aliases,
      keywords: it.searchKeywords ?? it.keywords,
    }));
}

// Cache per sesi: sekali fetch per kind (sukses maupun fallback).
const cache = new Map<MasterDataKind, { options: SmartOption[]; source: 'api' | 'fallback' }>();
const inflight = new Map<MasterDataKind, Promise<{ options: SmartOption[]; source: 'api' | 'fallback' }>>();

async function fetchKind(kind: MasterDataKind): Promise<{ options: SmartOption[]; source: 'api' | 'fallback' }> {
  const cached = cache.get(kind);
  if (cached) return cached;
  const running = inflight.get(kind);
  if (running) return running;
  const p = (async () => {
    try {
      const r = await fetch(`/api/public/master-data/${kind}`, {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const raw = j?.data;
      const items: ApiItem[] = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
      if (items.length === 0) throw new Error('Master data kosong');
      const result = { options: mapApiItems(items), source: 'api' as const };
      cache.set(kind, result);
      return result;
    } catch {
      // Endpoint belum tersedia (worker backend paralel) → fallback konstanta.
      const result = { options: fallbackOptions(kind), source: 'fallback' as const };
      cache.set(kind, result);
      return result;
    } finally {
      inflight.delete(kind);
    }
  })();
  inflight.set(kind, p);
  return p;
}

export function useMasterData(kind: MasterDataKind): MasterDataResult {
  const [options, setOptions] = useState<SmartOption[]>(() => fallbackOptions(kind));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<'api' | 'fallback'>('fallback');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Bila sudah tercache (API/fallback), pakai langsung tanpa loading.
    const cached = cache.get(kind);
    if (cached && nonce === 0) {
      setOptions(cached.options);
      setSource(cached.source);
      return;
    }
    setLoading(true);
    fetchKind(kind)
      .then((res) => {
        if (cancelled) return;
        setOptions(res.options);
        setSource(res.source);
        if (res.source === 'fallback') {
          setError('Data master dari server belum tersedia — memakai daftar lokal.');
        } else {
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Gagal memuat data master.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, nonce]);

  return {
    options,
    loading,
    error,
    source,
    retry: () => {
      cache.delete(kind);
      setNonce((n) => n + 1);
    },
  };
}
