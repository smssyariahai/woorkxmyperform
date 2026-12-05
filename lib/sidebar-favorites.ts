// Modul Favorit Sidebar — logika server (baca/tulis + validasi).
// Penyimpanan: Membership.favoriteModuleKeys (JSON array terurut kunci modul),
// per pengguna PER KANTOR — satu Membership = satu pengguna di satu kantor.
//
// CATATAN TIPE: proxy `prisma` (lib/db.ts) bertipe client LEGACY, sedangkan
// favoriteModuleKeys hanya ada di skema TENANT — jadi baca/tulis Membership
// di sini memakai client tenant langsung (pola yang sama dengan
// lib/super/tenant-profile.ts), bukan proxy. Fungsi "allowed" di bawah tetap
// memakai proxy karena hanya menyentuh field yang ada di kedua skema.
import { getUserPermissions, getUserPlatformPermissions, type AuthContext } from './auth-helpers';
import { MODULAR_MODULES, type ModularKey, type ModularPageDef } from './modular';
import { activeModulesOf, getSubscription, getUserModuleLevels } from './subscription';
import { masterPrisma } from './tenant/master';
import { getTenantClientForCode } from './tenant/resolver';
import { apiErr } from './utils';

const VALID_KEYS = new Set<string>(MODULAR_MODULES.map((m) => m.key));

/** Client tenant untuk kantor di ctx (resolve kode dari master). */
async function tenantClientFor(ctx: AuthContext) {
  const tenant = await masterPrisma.tenant.findUnique({
    where: { id: ctx.organizationId },
    select: { tenantCode: true },
  });
  if (!tenant) throw apiErr('Kantor tidak ditemukan.', 404);
  return getTenantClientForCode(tenant.tenantCode);
}

/** Ambil array favorit tersimpan (null = belum pernah disimpan). */
export async function getSidebarFavorites(ctx: AuthContext): Promise<string[] | null> {
  const client = await tenantClientFor(ctx);
  const row = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { favoriteModuleKeys: true },
  });
  if (!row) return null;
  const raw = row.favoriteModuleKeys;
  if (!Array.isArray(raw)) return null;
  return raw.filter((k): k is string => typeof k === 'string' && VALID_KEYS.has(k));
}

/**
 * Modul yang diizinkan user ini — CERMINAN server-side dari visibilitas menu
 * di Sidebar (`canItem`/`pageLevel` di components/layout/Sidebar.tsx).
 * Aturan fallback-nya SAMA dengan Sidebar: tanpa baris, hanya 'koperasi'
 * yang NONE (modul sensitif); 'setting' tetap WRITE — Profil saya dkk.
 * tidak menegakkan level setting di API, jadi tetap terlihat untuk semua
 * anggota aktif. Favorit adalah subset dari yang terlihat itu.
 */
export async function getAllowedModuleKeys(ctx: AuthContext): Promise<ModularKey[]> {
  const [levels, subscription, perms, platformPerms] = await Promise.all([
    getUserModuleLevels(ctx.userId, ctx.organizationId),
    getSubscription(ctx.organizationId),
    getUserPermissions(ctx),
    getUserPlatformPermissions(ctx),
  ]);
  const active = activeModulesOf(subscription);
  // Level satu halaman — cerminan `pageLevel` di Sidebar (termasuk fallback
  // NONE hanya untuk 'koperasi'; lihat komentar di Sidebar).
  const pageLevel = (page: ModularPageDef, moduleKey: ModularKey): string => {
    if (levels[moduleKey]) return levels[moduleKey];
    if (page.legacyKey && levels[page.legacyKey]) return levels[page.legacyKey];
    return moduleKey === 'koperasi' ? 'NONE' : 'WRITE';
  };
  const canPage = (page: ModularPageDef, moduleKey: ModularKey): boolean => {
    if (page.superOnly) return ctx.isSuperAdmin;
    if (!ctx.isSuperAdmin && !active.includes(moduleKey)) return false;
    if (!ctx.isSuperAdmin && pageLevel(page, moduleKey) === 'NONE') return false;
    if (page.platformPerms) {
      if (ctx.isSuperAdmin) return true;
      return page.platformPerms.some((p) => platformPerms.has(p));
    }
    if (!page.perms || page.perms.length === 0) return true;
    if (ctx.isSuperAdmin) return true;
    return page.perms.some((p) => perms.has(p) || perms.has('*'));
  };
  return MODULAR_MODULES.filter((m) => m.pages.some((p) => canPage(p, m.key))).map((m) => m.key);
}

/**
 * Simpan favorit: hanya kunci yang ada di MODULAR_MODULES DAN diizinkan user
 * ini yang disimpan; kunci lain (tidak dikenal / tidak diizinkan) DIABAIKAN
 * — bukan 400 — supaya simpan dari modal yang agak basi (mis. izin dicabut
 * setelah modal dibuka) tidak menggagalkan seluruh simpan.
 */
export async function saveSidebarFavorites(ctx: AuthContext, keys: unknown): Promise<string[]> {
  if (!Array.isArray(keys)) throw apiErr('favoriteModuleKeys harus berupa array.', 400);
  const client = await tenantClientFor(ctx);
  const membership = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!membership) throw apiErr('Bukan anggota aktif kantor ini.', 403);
  const allowed = new Set(await getAllowedModuleKeys(ctx));
  const clean: string[] = [];
  for (const k of keys) {
    if (typeof k === 'string' && VALID_KEYS.has(k) && allowed.has(k as ModularKey) && !clean.includes(k)) {
      clean.push(k);
    }
  }
  await client.membership.update({
    where: { id: membership.id },
    data: { favoriteModuleKeys: clean },
  });
  return clean;
}
