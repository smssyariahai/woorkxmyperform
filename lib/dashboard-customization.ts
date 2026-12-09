// Kustomisasi Dashboard v2 Fase 1 — baca/tulis layout (SERVER ONLY).
//
// Penyimpanan: Membership.dashboardLayout (JSON nullable, per pengguna per
// kantor) — pola yang sama dengan favoriteModuleKeys di lib/sidebar-favorites.ts:
// baca/tulis Membership memakai client tenant langsung (proxy `prisma`
// bertipe client LEGACY yang tidak punya kolom ini).
// NULL = belum pernah diatur = preset "Seimbang".
// dashboardPresets (preset kustom milik pengguna, Fase 3): array JSON
// [{ id, name, sections, createdAt }] — per pengguna per kantor.
//
// Definisi murni (preset bawaan, tipe, normalisasi) ada di
// lib/dashboard-presets.ts supaya komponen client bisa mengimpornya tanpa
// menarik dependensi server (tenant-db memakai node:fs).
// Validasi mengikuti pola favorit: id seksi yang tidak dikenal DIABAIKAN,
// bukan error 400.
import type { AuthContext } from './auth-helpers';
import type { Prisma } from '@prisma/tenant-client';
import { randomUUID } from 'node:crypto';
import { masterPrisma } from './tenant/master';
import { getTenantClientForCode } from './tenant/resolver';
import { apiErr } from './utils';
import {
  customPresetRef,
  defaultLayout,
  MAX_CUSTOM_PRESETS,
  MAX_CUSTOM_PRESET_NAME_LENGTH,
  parseCustomPresetRef,
  presetLayout,
  resolveCustomPresets,
  resolveLayout,
  type CustomDashboardPreset,
  type DashboardLayout,
} from './dashboard-presets';

export {
  BUILTIN_PRESETS,
  CUSTOM_PRESET_PREFIX,
  DASHBOARD_SECTION_IDS,
  DASHBOARD_SECTION_LABELS,
  DEFAULT_PRESET_ID,
  MAX_CUSTOM_PRESETS,
  MAX_CUSTOM_PRESET_NAME_LENGTH,
  customPresetRef,
  defaultLayout,
  parseCustomPresetRef,
  presetLayout,
  resolveCustomPresets,
  resolveLayout,
  visibleSections,
  type BuiltinPreset,
  type CustomDashboardPreset,
  type DashboardLayout,
  type DashboardSectionId,
  type DashboardSectionState,
} from './dashboard-presets';

/** Client tenant untuk kantor di ctx (resolve kode dari master) — pola yang
 *  sama dengan tenantClientFor di lib/sidebar-favorites.ts. */
async function tenantClientFor(ctx: AuthContext) {
  const tenant = await masterPrisma.tenant.findUnique({
    where: { id: ctx.organizationId },
    select: { tenantCode: true },
  });
  if (!tenant) throw apiErr('Kantor tidak ditemukan.', 404);
  return getTenantClientForCode(tenant.tenantCode);
}

/** Baris Membership aktif user (id + layout + preset kustom tersimpan). */
async function activeMembership(ctx: AuthContext) {
  const client = await tenantClientFor(ctx);
  const row = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { id: true, dashboardLayout: true, dashboardPresets: true },
  });
  if (!row) throw apiErr('Bukan anggota aktif kantor ini.', 403);
  return { client, row };
}

/** Validasi nama preset kustom: trim, wajib isi, maks 60 karakter. */
function cleanPresetName(name: unknown): string {
  if (typeof name !== 'string') throw apiErr('Nama preset wajib diisi.', 400);
  const cleaned = name.trim();
  if (cleaned.length === 0) throw apiErr('Nama preset tidak boleh kosong.', 400);
  if (cleaned.length > MAX_CUSTOM_PRESET_NAME_LENGTH)
    throw apiErr(`Nama preset maksimal ${MAX_CUSTOM_PRESET_NAME_LENGTH} karakter.`, 400);
  return cleaned;
}

/** Ambil layout tersimpan (null = belum pernah disimpan → pemanggil memakai
 *  defaultLayout()). Nilai mentah dinormalisasi via resolveLayout.
 *
 * Fallback Fase 3: bila layout merujuk preset kustom 'kustom:<id>' yang
 * sudah tidak ada lagi (dihapus dari tempat lain / data rusak), layout
 * jatuh kembali ke preset Seimbang — pola fallback yang sama dengan Fase 1
 * (NULL/rusak → Seimbang), supaya halaman tidak pernah macet pada referensi
 * yang sudah mati. */
export async function getDashboardLayout(ctx: AuthContext): Promise<DashboardLayout | null> {
  const client = await tenantClientFor(ctx);
  const row = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { dashboardLayout: true, dashboardPresets: true },
  });
  if (!row || row.dashboardLayout == null) return null;
  const layout = resolveLayout(row.dashboardLayout);
  const customId = parseCustomPresetRef(layout.presetId);
  if (customId !== null) {
    const presets = resolveCustomPresets(row.dashboardPresets);
    if (!presets.some((p) => p.id === customId)) return defaultLayout();
  }
  return layout;
}

/**
 * Simpan layout. Body yang diterima (salah satu):
 * - { presetId: string } — terapkan preset bawaan (id tak dikenal → 400)
 *   ATAU preset kustom 'kustom:<id>' (id tak ditemukan → 400).
 * - { sections: [{ id, visible }] } — simpan susunan manual (presetId
 *   tersimpan jadi 'custom'; id tak dikenal diabaikan, bukan 400).
 * Mengembalikan layout tersimpan yang sudah dinormalisasi.
 */
export async function saveDashboardLayout(ctx: AuthContext, body: unknown): Promise<DashboardLayout> {
  if (!body || typeof body !== 'object') throw apiErr('Body tidak valid.', 400);
  const { presetId, sections } = body as { presetId?: unknown; sections?: unknown };
  let layout: DashboardLayout;
  if (typeof presetId === 'string') {
    const customId = parseCustomPresetRef(presetId);
    if (customId !== null) {
      const presets = await getCustomPresets(ctx);
      const preset = presets.find((p) => p.id === customId);
      if (!preset) throw apiErr('Preset kustom tidak ditemukan — mungkin sudah dihapus.', 400);
      layout = { presetId: customPresetRef(preset.id), sections: preset.sections };
    } else {
      const applied = presetLayout(presetId);
      if (!applied) throw apiErr(`Preset tidak dikenal: ${presetId}.`, 400);
      layout = applied;
    }
  } else if (Array.isArray(sections)) {
    layout = resolveLayout({ presetId: 'custom', sections });
  } else {
    throw apiErr('Kirim presetId atau sections.', 400);
  }
  const client = await tenantClientFor(ctx);
  const membership = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!membership) throw apiErr('Bukan anggota aktif kantor ini.', 403);
  await client.membership.update({
    where: { id: membership.id },
    // DashboardLayout tidak punya index signature string, jadi cast ke
    // InputJsonValue (nilainya JSON murni: string/boolean/array/objek).
    data: { dashboardLayout: layout as unknown as Prisma.InputJsonValue },
  });
  return layout;
}

// ---------------------------------------------------------------------------
// Preset kustom bernama — Fase 3. Tersimpan di Membership.dashboardPresets
// (array JSON per pengguna per kantor). Semua fungsi di bawah melempar
// apiErr (Response) dengan pesan yang jelas, bukan crash.
// ---------------------------------------------------------------------------

/** Daftar preset kustom user (ternormalisasi; [] bila belum ada). */
export async function getCustomPresets(ctx: AuthContext): Promise<CustomDashboardPreset[]> {
  const client = await tenantClientFor(ctx);
  const row = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { dashboardPresets: true },
  });
  if (!row) return [];
  return resolveCustomPresets(row.dashboardPresets);
}

/**
 * Buat preset kustom baru.
 * Body: { name: string, sections?: [{ id, visible }] }.
 * - `sections` diisi dari layout yang sedang diedit di modal (draft "Susun
 *   Seksi") — bila tidak dikirim, dipakai layout aktif tersimpan (atau
 *   Seimbang bila belum pernah disimpan). KEPUTUSAN: sumber sections =
 *   draft modal, karena itulah susunan yang sedang dilihat user saat
 *   menekan "Simpan sebagai preset".
 * - Layout yang sama persis dengan preset bawaan TETAP boleh disimpan
 *   sebagai preset kustom (user mungkin mau menamainya sendiri) — yang
 *   tersimpan adalah sections-nya, bukan referensi ke preset bawaan.
 * - Nama kosong / duplikat (case-insensitive) → 400 dengan pesan jelas.
 * - Sudah 10 preset → 400 ("Hapus dulu salah satu preset...").
 */
export async function createCustomPreset(
  ctx: AuthContext,
  body: unknown
): Promise<CustomDashboardPreset> {
  if (!body || typeof body !== 'object') throw apiErr('Body tidak valid.', 400);
  const { name, sections } = body as { name?: unknown; sections?: unknown };
  const cleanName = cleanPresetName(name);
  const { client, row } = await activeMembership(ctx);
  const presets = resolveCustomPresets(row.dashboardPresets);
  if (presets.some((p) => p.name.toLocaleLowerCase('id-ID') === cleanName.toLocaleLowerCase('id-ID')))
    throw apiErr(`Preset bernama "${cleanName}" sudah ada. Pakai nama lain.`, 400);
  if (presets.length >= MAX_CUSTOM_PRESETS)
    throw apiErr(
      `Maksimal ${MAX_CUSTOM_PRESETS} preset kustom. Hapus dulu salah satu preset sebelum membuat yang baru.`,
      400
    );
  let layoutSections: CustomDashboardPreset['sections'];
  if (Array.isArray(sections)) {
    layoutSections = resolveLayout({ presetId: 'custom', sections }).sections;
  } else {
    const saved = row.dashboardLayout == null ? defaultLayout() : resolveLayout(row.dashboardLayout);
    layoutSections = saved.sections;
  }
  const preset: CustomDashboardPreset = {
    id: randomUUID(),
    name: cleanName,
    sections: layoutSections,
    createdAt: new Date().toISOString(),
  };
  await client.membership.update({
    where: { id: row.id },
    data: { dashboardPresets: [...presets, preset] as unknown as Prisma.InputJsonValue },
  });
  return preset;
}

/** Ubah nama preset kustom. Body: { id: string, name: string }. */
export async function renameCustomPreset(
  ctx: AuthContext,
  body: unknown
): Promise<CustomDashboardPreset> {
  if (!body || typeof body !== 'object') throw apiErr('Body tidak valid.', 400);
  const { id, name } = body as { id?: unknown; name?: unknown };
  if (typeof id !== 'string' || id.trim().length === 0)
    throw apiErr('Id preset tidak valid.', 400);
  const cleanName = cleanPresetName(name);
  const { client, row } = await activeMembership(ctx);
  const presets = resolveCustomPresets(row.dashboardPresets);
  const idx = presets.findIndex((p) => p.id === id);
  if (idx < 0) throw apiErr('Preset kustom tidak ditemukan — mungkin sudah dihapus.', 400);
  if (
    presets.some(
      (p, i) => i !== idx && p.name.toLocaleLowerCase('id-ID') === cleanName.toLocaleLowerCase('id-ID')
    )
  )
    throw apiErr(`Preset bernama "${cleanName}" sudah ada. Pakai nama lain.`, 400);
  const updated = { ...presets[idx], name: cleanName };
  const next = [...presets];
  next[idx] = updated;
  await client.membership.update({
    where: { id: row.id },
    data: { dashboardPresets: next as unknown as Prisma.InputJsonValue },
  });
  return updated;
}

/**
 * Hapus preset kustom. Body: { id: string }.
 * KEPUTUSAN: bila preset yang dihapus sedang AKTIF (layout.presetId =
 * 'kustom:<id>'), layout aktif TIDAK ikut terhapus — presetId-nya diubah
 * menjadi 'custom' dengan sections yang sama (layout kustom biasa), supaya
 * susunan seksi di halaman tetap seperti sebelum hapus. Mengembalikan
 * daftar preset tersisa + layout aktif sesudah hapus.
 */
export async function deleteCustomPreset(
  ctx: AuthContext,
  body: unknown
): Promise<{ presets: CustomDashboardPreset[]; layout: DashboardLayout }> {
  if (!body || typeof body !== 'object') throw apiErr('Body tidak valid.', 400);
  const { id } = body as { id?: unknown };
  if (typeof id !== 'string' || id.trim().length === 0)
    throw apiErr('Id preset tidak valid.', 400);
  const { client, row } = await activeMembership(ctx);
  const presets = resolveCustomPresets(row.dashboardPresets);
  if (!presets.some((p) => p.id === id))
    throw apiErr('Preset kustom tidak ditemukan — mungkin sudah dihapus.', 400);
  const next = presets.filter((p) => p.id !== id);
  const data: { dashboardPresets: Prisma.InputJsonValue; dashboardLayout?: Prisma.InputJsonValue } = {
    dashboardPresets: next as unknown as Prisma.InputJsonValue,
  };
  let layout: DashboardLayout = defaultLayout();
  if (row.dashboardLayout != null) {
    layout = resolveLayout(row.dashboardLayout);
    if (parseCustomPresetRef(layout.presetId) === id) {
      layout = { presetId: 'custom', sections: layout.sections };
      data.dashboardLayout = layout as unknown as Prisma.InputJsonValue;
    }
  }
  await client.membership.update({ where: { id: row.id }, data });
  return { presets: next, layout };
}
