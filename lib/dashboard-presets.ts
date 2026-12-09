// Kustomisasi Dashboard v2 Fase 1 — definisi MURNI (tanpa import server):
// tipe layout, 5 preset bawaan, normalisasi/validasi layout.
//
// File ini sengaja TANPA dependensi Node/Prisma supaya bisa diimpor oleh
// komponen client (DashboardCustomizeButton) — lib/dashboard-customization.ts
// (server: baca/tulis Membership) memakai ulang definisi dari sini.
//
// KEPUTUSAN MENGIKAT: preset HANYA mengatur seksi dashboard (tampil/sembunyi
// + urutan). Preset TIDAK mengatur isi/urutan grid Modul Favorit.

export const DASHBOARD_SECTION_IDS = [
  'favorites',
  'stats',
  'charts',
  'activity',
  'team',
  'woo',
] as const;

export type DashboardSectionId = (typeof DASHBOARD_SECTION_IDS)[number];

export const DASHBOARD_SECTION_LABELS: Record<DashboardSectionId, string> = {
  favorites: 'Modul Favorit',
  stats: 'Kartu Statistik',
  charts: 'Grafik Percakapan & Pipeline Lead',
  activity: 'Aktivitas Terakhir',
  team: 'Performa Tim',
  woo: 'Kartu Woo / Bot',
};

export interface DashboardSectionState {
  id: DashboardSectionId;
  visible: boolean;
}

export interface DashboardLayout {
  /** Id preset bawaan yang terakhir diterapkan, 'kustom:<id>' bila preset
   *  kustom bernama yang terakhir diterapkan (Fase 3), 'custom' bila layout
   *  diatur manual (Fase 2), atau null bila belum pernah diatur. */
  presetId: string | null;
  sections: DashboardSectionState[];
}

/**
 * Preset kustom bernama (Fase 3) — tersimpan per pengguna per kantor di
 * Membership.dashboardPresets (array JSON), TIDAK dibagikan antar-pengguna
 * atau antar-kantor di v1. `sections` selalu lengkap 6 seksi (ternormalisasi
 * saat baca/simpan). `createdAt` = ISO string, dipakai menjaga urutan
 * pembuatan yang stabil.
 */
export interface CustomDashboardPreset {
  id: string;
  name: string;
  sections: DashboardSectionState[];
  createdAt: string;
}

/** Batas preset kustom per pengguna per kantor (Fase 3). */
export const MAX_CUSTOM_PRESETS = 10;
/** Panjang maksimum nama preset kustom (setelah trim). */
export const MAX_CUSTOM_PRESET_NAME_LENGTH = 60;

/** Awalan presetId layout yang merujuk ke preset kustom bernama. */
export const CUSTOM_PRESET_PREFIX = 'kustom:';

/** presetId layout untuk preset kustom ber-id `id`. */
export function customPresetRef(id: string): string {
  return `${CUSTOM_PRESET_PREFIX}${id}`;
}

/** Ambil id preset kustom dari presetId layout, atau null bila bukan
 *  referensi preset kustom. */
export function parseCustomPresetRef(presetId: string | null | undefined): string | null {
  if (typeof presetId !== 'string') return null;
  if (!presetId.startsWith(CUSTOM_PRESET_PREFIX)) return null;
  const id = presetId.slice(CUSTOM_PRESET_PREFIX.length);
  return id.length > 0 ? id : null;
}

export interface BuiltinPreset {
  id: string;
  label: string;
  description: string;
  /** Id seksi yang TAMPIL, dalam urutan tampil. Seksi yang tidak disebut
   *  di sini disembunyikan. */
  visibleSections: DashboardSectionId[];
}

/** 5 preset bawaan — konstanta hanya-baca. Urutan di bawah adalah urutan
 *  tampil di panel; seksi yang tidak disebut disembunyikan. */
export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    id: 'seimbang',
    label: 'Seimbang',
    description: 'Semua seksi tampil dalam urutan standar.',
    visibleSections: ['favorites', 'stats', 'charts', 'activity', 'team', 'woo'],
  },
  {
    id: 'produktivitas',
    label: 'Fokus Produktivitas & TAL',
    description: 'Aktivitas diutamakan; kartu Woo disembunyikan.',
    visibleSections: ['favorites', 'stats', 'activity', 'charts', 'team'],
  },
  {
    id: 'gadai-emas',
    label: 'Fokus Gadai & Simulasi Emas',
    description: 'Hanya favorit, statistik, dan grafik.',
    visibleSections: ['favorites', 'stats', 'charts'],
  },
  {
    id: 'ibadah',
    label: 'Fokus Ibadah & Islami',
    description: 'Hanya favorit, statistik, dan aktivitas.',
    visibleSections: ['favorites', 'stats', 'activity'],
  },
  {
    id: 'minimalis',
    label: 'Minimalis Ringkas',
    description: 'Hanya favorit dan statistik.',
    visibleSections: ['favorites', 'stats'],
  },
];

export const DEFAULT_PRESET_ID = 'seimbang';

/** Nama event window yang dipakai tombol "Mode Atur Posisi" di modal
 *  Kustomisasi untuk mengaktifkan mode susun di halaman /dashboard
 *  (DashboardSections mendengarkan event ini). */
export const DASHBOARD_REORDER_EVENT = 'dashboard:enter-reorder-mode';

const PRESET_BY_ID = new Map(BUILTIN_PRESETS.map((p) => [p.id, p]));

/** Layout untuk satu preset bawaan (semua seksi ada, urutan = urutan preset,
 *  seksi yang tidak disebut preset tampil di akhir sebagai tersembunyi —
 *  supaya data layout selalu lengkap 6 seksi). */
export function presetLayout(presetId: string): DashboardLayout | null {
  const preset = PRESET_BY_ID.get(presetId);
  if (!preset) return null;
  const visible = new Set(preset.visibleSections);
  const sections: DashboardSectionState[] = preset.visibleSections.map((id) => ({
    id,
    visible: true,
  }));
  for (const id of DASHBOARD_SECTION_IDS) {
    if (!visible.has(id)) sections.push({ id, visible: false });
  }
  return { presetId: preset.id, sections };
}

/** Layout default = preset Seimbang. */
export function defaultLayout(): DashboardLayout {
  return presetLayout(DEFAULT_PRESET_ID)!;
}

/**
 * Normalisasi nilai mentah (dari DB atau body PUT) menjadi layout lengkap.
 * - null / bukan objek / bukan array sections → layout default (Seimbang).
 * - Id seksi tak dikenal diabaikan; duplikat hanya diambil pertama.
 * - Seksi yang hilang dari simpanan ditambahkan di akhir sebagai TAMPIL
 *   (seksi baru di versi berikut tidak hilang diam-diam).
 * - presetId yang tidak dikenal → 'custom' (layout sections tetap dipakai);
 *   referensi preset kustom 'kustom:<id>' dipertahankan apa adanya —
 *   keberadaan id-nya dicek di sisi server (getDashboardLayout), bukan di
 *   sini, supaya fungsi ini tetap murni.
 */
export function resolveLayout(raw: unknown): DashboardLayout {
  if (!raw || typeof raw !== 'object') return defaultLayout();
  const obj = raw as { presetId?: unknown; sections?: unknown };
  const presetId =
    typeof obj.presetId === 'string' &&
    (PRESET_BY_ID.has(obj.presetId) || obj.presetId === 'custom' || parseCustomPresetRef(obj.presetId) !== null)
      ? obj.presetId
      : 'custom';
  if (!Array.isArray(obj.sections)) return defaultLayout();
  const seen = new Set<DashboardSectionId>();
  const sections: DashboardSectionState[] = [];
  for (const s of obj.sections) {
    if (!s || typeof s !== 'object') continue;
    const { id, visible } = s as { id?: unknown; visible?: unknown };
    if (typeof id !== 'string') continue;
    if (!(DASHBOARD_SECTION_IDS as readonly string[]).includes(id)) continue;
    const sid = id as DashboardSectionId;
    if (seen.has(sid)) continue;
    seen.add(sid);
    sections.push({ id: sid, visible: visible !== false });
  }
  if (sections.length === 0) return defaultLayout();
  for (const id of DASHBOARD_SECTION_IDS) {
    if (!seen.has(id)) sections.push({ id, visible: true });
  }
  return { presetId, sections };
}

/** Seksi yang tampil, dalam urutan layout. */
export function visibleSections(layout: DashboardLayout): DashboardSectionId[] {
  return layout.sections.filter((s) => s.visible).map((s) => s.id);
}

/**
 * Cari preset bawaan yang PERSIS sama dengan susunan sections (id + visible
 * + urutan). Dipakai saat menyimpan susunan manual (daftar "Susun Seksi" di
 * modal maupun Mode Atur Posisi di halaman): bila susunan manual ternyata
 * sama persis dengan preset bawaan, simpan presetId preset itu — bukan
 * 'custom' — supaya panel tetap menunjukkan preset aktif yang benar dan
 * "Reset ke Seimbang" tidak menghasilkan preset 'custom' yang isinya
 * Seimbang. Bila tidak ada yang cocok → null (pemanggil menyimpan 'custom').
 */
export function findMatchingPreset(sections: DashboardSectionState[]): string | null {
  if (sections.length !== DASHBOARD_SECTION_IDS.length) return null;
  for (const p of BUILTIN_PRESETS) {
    const pl = presetLayout(p.id)!;
    const same = pl.sections.every(
      (s, i) => s.id === sections[i]?.id && s.visible === sections[i]?.visible
    );
    if (same) return p.id;
  }
  return null;
}

/**
 * Normalisasi nilai mentah Membership.dashboardPresets menjadi daftar
 * preset kustom yang valid (Fase 3). Entri yang rusak (bukan objek, tanpa
 * id/nama yang valid, sections kosong) DIABAIKAN, bukan error — pola yang
 * sama dengan resolveLayout/resolveFavorites. Duplikat id hanya diambil
 * pertama; kelebihan dari MAX_CUSTOM_PRESETS dibuang (yang tertua
 * dipertahankan).
 */
export function resolveCustomPresets(raw: unknown): CustomDashboardPreset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomDashboardPreset[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const { id, name, sections, createdAt } = p as {
      id?: unknown;
      name?: unknown;
      sections?: unknown;
      createdAt?: unknown;
    };
    if (typeof id !== 'string' || id.trim().length === 0) continue;
    if (seen.has(id)) continue;
    if (typeof name !== 'string' || name.trim().length === 0) continue;
    if (!Array.isArray(sections)) continue;
    const layout = resolveLayout({ presetId: 'custom', sections });
    // resolveLayout mengembalikan default bila sections kosong/rusak —
    // bedakan dari preset yang memang sah: tolak bila tidak ada satu pun
    // entri sections yang valid.
    const hasValidSection = sections.some(
      (s) =>
        s &&
        typeof s === 'object' &&
        typeof (s as { id?: unknown }).id === 'string' &&
        (DASHBOARD_SECTION_IDS as readonly string[]).includes((s as { id: string }).id)
    );
    if (!hasValidSection) continue;
    seen.add(id);
    out.push({
      id,
      name: name.trim().slice(0, MAX_CUSTOM_PRESET_NAME_LENGTH),
      sections: layout.sections,
      createdAt: typeof createdAt === 'string' && createdAt ? createdAt : new Date(0).toISOString(),
    });
    if (out.length >= MAX_CUSTOM_PRESETS) break;
  }
  return out;
}
