// Helper langganan Sistem Modular: status langganan kantor, modul yang
// diambil, level akses per pengguna, kuota karyawan, dan nomor invoice.
//
// Aturan grandfathering: kantor TANPA baris Subscription (data lama) =
// semua modul aktif, tanpa batas kuota. Setelah seed Fase 7, keempat kantor
// yang ada sudah punya Subscription.

import { prisma, legacyPrisma } from './db';
import { masterPrisma } from './tenant/master';
import { apiErr } from './utils';
import {
  DEFAULT_MODULE_PRICES,
  LEGACY_TO_MODULAR,
  MODULAR_TO_LEGACY,
  PAID_MODULE_KEYS,
  SENSITIVE_MODULES_DEFAULT_NONE,
  type ModularKey,
  type ModuleAccessLevel,
} from './modular';

export { PAID_MODULE_KEYS } from './modular';

export interface SubscriptionModuleRow {
  moduleKey: string;
  pricePerUserSnapshot: number;
  status: string;
}

export interface SubscriptionInfo {
  id: string;
  status: string;
  billingCycle: string;
  userQuota: number;
  startDate: Date | null;
  endDate: Date | null;
  modules: SubscriptionModuleRow[];
  /**
   * Daftar modul paket tenant dari master Subscription.moduleKeys
   * (organizationId == id Tenant master). null = tidak ditemukan di master
   * (konteks legacy / data lama) -> dianggap grandfathered.
   */
  packageModuleKeys?: string[] | null;
}

export async function getSubscription(organizationId: string): Promise<SubscriptionInfo | null> {
  const sub = await prisma.subscription.findUnique({
    where: { organizationId },
    include: { modules: true },
  });
  if (!sub) return null;
  // Kunci modul paket dari master (untuk gerbang modul yang dulu selalu
  // aktif — opsi A 2026-12-04, ketat: hanya modul dalam paket yang tampil).
  // Best-effort: bila master tidak bisa dibaca / tidak ada barisnya ->
  // null (grandfathered, perilaku lama) supaya gerbang tidak pernah
  // menyembunyikan semua modul karena gangguan baca.
  let packageModuleKeys: string[] | null = null;
  try {
    const masterSub = await masterPrisma.subscription.findUnique({
      where: { tenantId: organizationId },
      select: { moduleKeys: true },
    });
    packageModuleKeys = masterSub?.moduleKeys ?? null;
  } catch {
    packageModuleKeys = null;
  }
  return {
    id: sub.id,
    status: sub.status,
    billingCycle: sub.billingCycle,
    userQuota: sub.userQuota,
    startDate: sub.startDate,
    endDate: sub.endDate,
    modules: sub.modules.map((m) => ({
      moduleKey: m.moduleKey,
      pricePerUserSnapshot: m.pricePerUserSnapshot,
      status: m.status,
    })),
    packageModuleKeys,
  };
}

/**
 * Status efektif: langganan ACTIVE yang sudah melewati endDate dianggap EXPIRED.
 * PENDING_PAYMENT / CANCELLED / SUSPENDED / EXPIRED = tidak aktif.
 */
export function effectiveSubscriptionStatus(sub: SubscriptionInfo | null): string {
  if (!sub) return 'ACTIVE'; // tanpa langganan = grandfathering
  if (sub.status === 'ACTIVE' && sub.endDate && sub.endDate.getTime() <= Date.now()) {
    return 'EXPIRED';
  }
  return sub.status;
}

export function isSubscriptionActive(sub: SubscriptionInfo | null): boolean {
  return effectiveSubscriptionStatus(sub) === 'ACTIVE';
}

/**
 * Modul yang dulu selalu aktif dan kini mengikuti paket (opsi A 2026-12-04,
 * ketat): Pengumuman, Tiket, E-Sign, E-Arsip, WOORK MEET, Manajemen
 * Perusahaan, Work Calendar, Daily Workspace, Attendance, Website Builder.
 * Selalu aktif hanya Dashboard, Setting, Administrator Pusat.
 * Modul berbayar Bab 9 + chat/hris/audit diatur cabang di bawah.
 */
export const PACKAGE_GATED_KEYS: readonly string[] = [
  'pengumuman',
  'tiket',
  'esign',
  'earsip',
  'meet',
  'perusahaan',
  'kalender',
  'daily',
  'absensi',
  'website',
];

export function isModuleSubscribed(sub: SubscriptionInfo | null, moduleKey: ModularKey): boolean {
  // Bayar-dulu (2026-12-03): tenant yang langganannya masih
  // PENDING_PAYMENT (menunggu pembayaran pertama) hanya boleh membuka
  // Dashboard + Setting (wadah Langganan & Tagihan). Gerbang ini berlaku
  // untuk SEMUA modul — termasuk yang non-billable — dan dibaca lewat
  // jalur yang sama oleh Sidebar (activeModulesOf) maupun penegakan rute
  // (requireModule / requireModularAccess / assertPermission), jadi modul
  // tidak bisa dibuka lewat URL langsung. Hanya status PENDING_PAYMENT
  // yang dikunci: tenant lama yang MENUNGGAK perpanjangan tidak ikut
  // terkunci (status tenant-DB mereka tetap ACTIVE; grace/suspend mereka
  // diatur lifecycle master, bukan gerbang ini).
  if (sub && sub.status === 'PENDING_PAYMENT') {
    return moduleKey === 'dashboard' || moduleKey === 'setting';
  }
  if (moduleKey === 'dashboard' || moduleKey === 'setting' || moduleKey === 'pusat') return true;
  // Modul AI (2026-12-08): langganan mengikuti Chat — tenant yang hari
  // ini bisa membuka /bot tetap bisa membuka /ai tanpa baris
  // SubscriptionModule baru.
  if (moduleKey === 'ai') return isModuleSubscribed(sub, 'chat');
  // Opsi A (2026-12-04): modul yang dulu selalu aktif kini mengikuti
  // paket — tampil hanya bila kuncinya ada di `packageModuleKeys` master,
  // atau bila tenant grandfathered (paket lama tanpa moduleKeys / tanpa
  // baris langganan master). Tanpa baris Subscription = data lama
  // (grandfathering, semua aktif).
  if ((PACKAGE_GATED_KEYS as readonly string[]).includes(moduleKey)) {
    if (!sub) return true;
    const keys = sub.packageModuleKeys;
    if (!keys || keys.length === 0) return true;
    return keys.includes(moduleKey);
  }
  if ((PAID_MODULE_KEYS as readonly string[]).includes(moduleKey)) {
    // Fase 7 (Bab 8): paket menegakkan modul berbayar. Tanpa baris
    // Subscription = data lama (grandfathering, semua aktif). Tetapi
    // TANPA BARIS modul berbayar = modul BELUM AKTIF (fail-closed,
    // 2026-11-25): modul tidak boleh muncul di tenant baru sebelum
    // sinkronisasi paket (approve / change-package / skrip) menulis
    // barisnya. Baris yang ada dibaca apa adanya: hanya ACTIVE yang aktif.
    if (!sub) return true;
    const row = sub.modules.find((m) => m.moduleKey === moduleKey);
    if (!row) return false;
    return row.status === 'ACTIVE';
  }
  if (!sub) return true; // grandfathering
  if (sub.modules.length === 0) return true; // belum ada pilihan modul = semua aktif
  return sub.modules.some((m) => m.moduleKey === moduleKey && m.status === 'ACTIVE');
}

/** Daftar modul yang aktif untuk kantor (dipakai Sidebar + form). */
export function activeModulesOf(sub: SubscriptionInfo | null): ModularKey[] {
  const all: ModularKey[] = ['dashboard', 'tal', 'koperasi', 'emas', 'islami', 'pengumuman', 'tiket', 'kantor', 'chat', 'ai', 'hris', 'esign', 'earsip', 'meet', 'perusahaan', 'kalender', 'daily', 'absensi', 'audit', 'setting', 'pusat', 'website'];
  return all.filter((k) => isModuleSubscribed(sub, k));
}

// ---------------------------------------------------------------------------
// Level akses modul per pengguna
// ---------------------------------------------------------------------------

/** Semua baris UserModuleAccess untuk satu membership (kunci baru + kunci lama). */
export async function getUserModuleLevels(
  userId: string,
  organizationId: string
): Promise<Record<string, ModuleAccessLevel>> {
  const membership = await prisma.membership.findFirst({
    where: { userId, organizationId },
    select: { id: true },
  });
  if (!membership) return {};
  const rows = await prisma.userModuleAccess.findMany({
    where: { membershipId: membership.id },
    select: { moduleKey: true, allowed: true, access: true },
  });
  const levels: Record<string, ModuleAccessLevel> = {};
  for (const r of rows) {
    levels[r.moduleKey] = !r.allowed ? 'NONE' : r.access === 'READ' ? 'READ' : 'WRITE';
  }
  return levels;
}

/**
 * Level efektif user untuk satu modul baru.
 * - Baris kunci modul baru (mis. 'chat') berlaku untuk seluruh modul.
 * - Bila tidak ada: baris kunci lama anaknya (mis. 'inbox') dipakai bila
 *   dipanggil dengan legacyKey (pengecekan per halaman/permission).
 * - Tanpa baris apa pun = WRITE (ikut aturan kantor) — KECUALI modul
 *   sensitif (Bab 8, Fase 7): tanpa baris = NONE, admin harus mengaktifkan
 *   eksplisit (baris WRITE). Lihat SENSITIVE_MODULES_DEFAULT_NONE.
 */
export function effectiveModuleLevel(
  levels: Record<string, ModuleAccessLevel>,
  moduleKey: ModularKey,
  legacyKey?: string
): ModuleAccessLevel {
  if (levels[moduleKey]) return levels[moduleKey];
  if (legacyKey && levels[legacyKey]) return levels[legacyKey];
  return SENSITIVE_MODULES_DEFAULT_NONE.has(moduleKey) ? 'NONE' : 'WRITE';
}

/** Level efektif satu modul dari baris legacy saja (untuk tampilan form). */
export function moduleLevelFromLegacy(
  levels: Record<string, ModuleAccessLevel>,
  moduleKey: ModularKey
): ModuleAccessLevel {
  if (levels[moduleKey]) return levels[moduleKey];
  const children = MODULAR_TO_LEGACY[moduleKey];
  const defaultLevel: ModuleAccessLevel = SENSITIVE_MODULES_DEFAULT_NONE.has(moduleKey)
    ? 'NONE'
    : 'WRITE';
  if (children.length === 0) return defaultLevel;
  const childLevels = children.map((c) => levels[c]).filter(Boolean) as ModuleAccessLevel[];
  if (childLevels.length > 0 && childLevels.every((l) => l === 'NONE')) return 'NONE';
  if (childLevels.length === 0) return defaultLevel;
  return 'WRITE';
}

/** Apakah ada baris legacy yang memblokir satu kunci lama (untuk Sidebar per halaman). */
export function legacyBlocked(levels: Record<string, ModuleAccessLevel>, legacyKey: string): boolean {
  return levels[legacyKey] === 'NONE';
}

// ---------------------------------------------------------------------------
// Kuota karyawan
// ---------------------------------------------------------------------------

/** Tolak bila jumlah member aktif sudah mencapai kuota langganan. */
export async function checkUserQuota(organizationId: string): Promise<void> {
  const sub = await getSubscription(organizationId);
  if (!sub || sub.userQuota <= 0) return; // tanpa kuota = tanpa batas
  const count = await prisma.membership.count({
    where: { organizationId, status: 'ACTIVE' },
  });
  if (count >= sub.userQuota) {
    throw apiErr(
      `Kuota karyawan tercapai (${count}/${sub.userQuota} pengguna). Perpanjang atau naikkan kuota langganan untuk menambah karyawan.`,
      422
    );
  }
}

export async function countActiveMembers(organizationId: string): Promise<number> {
  return prisma.membership.count({ where: { organizationId, status: 'ACTIVE' } });
}

// ---------------------------------------------------------------------------
// Harga modul & invoice
// ---------------------------------------------------------------------------

export interface ModulePriceRow {
  moduleKey: string;
  monthlyPerUser: number;
  yearlyPerUser: number;
}

/** Harga aktif per modul berbayar (tabel ModulePrice; fallback harga default). */
export async function getModulePrices(): Promise<ModulePriceRow[]> {
  // ModulePrice adalah data platform global (hanya ada di woork_saas) —
  // baca lewat legacyPrisma, bukan proxy tenant.
  const rows = await legacyPrisma.modulePrice.findMany({
    where: { isActive: true },
    select: { moduleKey: true, monthlyPerUser: true, yearlyPerUser: true },
  });
  const byKey = new Map(rows.map((r) => [r.moduleKey, r]));
  return ['chat', 'hris', 'audit'].map((key) => {
    const r = byKey.get(key);
    if (r) return { moduleKey: key, monthlyPerUser: r.monthlyPerUser, yearlyPerUser: r.yearlyPerUser };
    const d = DEFAULT_MODULE_PRICES[key];
    return { moduleKey: key, monthlyPerUser: d.monthlyPerUser, yearlyPerUser: d.yearlyPerUser };
  });
}

/** Nomor invoice berikutnya: INV/YYYY/MM/NNN (NNN berurutan per bulan). */
export async function nextInvoiceNumber(
  tx: { invoice: { count: (args: any) => Promise<number> } },
  now = new Date()
): Promise<string> {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `INV/${y}/${m}/`;
  const count = await tx.invoice.count({ where: { number: { startsWith: prefix } } });
  return `${prefix}${String(count + 1).padStart(3, '0')}`;
}

/**
 * Sinkronkan Organization.modules (kunci lama, dipakai jalur lama) dari
 * SubscriptionModule yang aktif. Dipanggil saat invoice ditandai lunas.
 */
export async function syncOrgModulesFromSubscription(
  tx: {
    subscriptionModule: { findMany: (args: any) => Promise<Array<{ moduleKey: string }>> };
    organization: { update: (args: any) => Promise<unknown> };
  },
  organizationId: string,
  subscriptionId: string
): Promise<void> {
  const active = await tx.subscriptionModule.findMany({
    where: { subscriptionId, status: 'ACTIVE' },
    select: { moduleKey: true },
  });
  const legacyKeys = active.flatMap((m) => MODULAR_TO_LEGACY[m.moduleKey as ModularKey] ?? []);
  // Modul lama kosong = semua aktif (grandfathering); bila langganan hanya
  // mengambil sebagian modul, tulis kunci lamanya agar jalur lama konsisten.
  await tx.organization.update({
    where: { id: organizationId },
    data: { modules: JSON.stringify(legacyKeys) },
  });
}

/** Modul berbayar apa saja yang diambil kantor ini (untuk tampilan). */
export function subscribedBillableModules(sub: SubscriptionInfo | null): string[] {
  if (!sub) return ['chat', 'hris', 'audit'];
  if (sub.modules.length === 0) return ['chat', 'hris', 'audit'];
  return sub.modules.filter((m) => m.status === 'ACTIVE').map((m) => m.moduleKey);
}

export { LEGACY_TO_MODULAR };
