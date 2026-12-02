// Seed a fresh tenant database — replicates lib/auth.ts `seedOrgDefaults`
// (roles, permissions, lead/deal stages, channels) using the TENANT
// Prisma client. All rows are created with the given organizationId
// (which equals the Tenant.id in the master database).
//
// Idempotent: every write is an upsert, so re-running the seed after a
// failed provisioning attempt is safe.
import type { PrismaClient } from '@prisma/tenant-client';
import { ROLE_PERMISSIONS } from '../permissions';
import { parseSocialLinksJson } from '../perusahaan/company-fields';

export interface SeedTenantResult {
  roles: number;
  permissions: number;
  leadStages: number;
  dealStages: number;
  channels: number;
}

const LEAD_STAGES = [
  { name: 'Baru', color: '#087BFF' },
  { name: 'Dihubungi', color: '#8B5CF6' },
  { name: 'Terkualifikasi', color: '#22C55E' },
  { name: 'Proposal', color: '#F59E0B' },
  { name: 'Negosiasi', color: '#F97316' },
  { name: 'Menang', color: '#16A34A' },
  { name: 'Kalah', color: '#EF4444' },
];

const DEAL_STAGES = ['Prospek', 'Kualifikasi', 'Penawaran', 'Negosiasi', 'Closing'];

const CHANNELS = [
  { type: 'WHATSAPP', name: 'WhatsApp' },
  { type: 'INSTAGRAM', name: 'Instagram' },
  { type: 'FACEBOOK', name: 'Facebook' },
  { type: 'WEBSITE', name: 'Website Chat' },
];

export async function seedTenantDb(
  client: PrismaClient,
  organizationId: string,
): Promise<SeedTenantResult> {
  // 1. Permission catalog — every key used by any system role.
  const permKeys = [...new Set(Object.values(ROLE_PERMISSIONS).flat())];
  for (const key of permKeys) {
    await client.permission.upsert({ where: { key }, update: {}, create: { key } });
  }

  // 2. System roles + their RolePermission links, exactly as ROLE_PERMISSIONS.
  for (const [roleName, perms] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await client.role.upsert({
      where: { organizationId_name: { organizationId, name: roleName } },
      update: {},
      create: { organizationId, name: roleName, isSystem: true },
    });
    for (const p of perms) {
      const perm = await client.permission.findUniqueOrThrow({ where: { key: p } });
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  // 3. Lead stages (7).
  for (const [i, s] of LEAD_STAGES.entries()) {
    await client.leadStage.upsert({
      where: { organizationId_name: { organizationId, name: s.name } },
      update: {},
      create: { organizationId, name: s.name, color: s.color, order: i },
    });
  }

  // 4. Deal stages (5).
  for (const [i, name] of DEAL_STAGES.entries()) {
    await client.dealStage.upsert({
      where: { organizationId_name: { organizationId, name } },
      update: {},
      create: { organizationId, name, order: i },
    });
  }

  // 5. Channels (4).
  for (const c of CHANNELS) {
    await client.channel.upsert({
      where: { organizationId_type: { organizationId, type: c.type } },
      update: {},
      create: { organizationId, type: c.type, name: c.name },
    });
  }

  // Counts are read back from the database so the caller gets verified
  // numbers, not assumptions.
  const [roles, permissions, leadStages, dealStages, channels] = await Promise.all([
    client.role.count({ where: { organizationId } }),
    client.permission.count(),
    client.leadStage.count({ where: { organizationId } }),
    client.dealStage.count({ where: { organizationId } }),
    client.channel.count({ where: { organizationId } }),
  ]);

  return { roles, permissions, leadStages, dealStages, channels };
}

/** Number of distinct permission keys in the catalog (used by verification). */
export function expectedPermissionCount(): number {
  return new Set(Object.values(ROLE_PERMISSIONS).flat()).size;
}

// ---------------------------------------------------------------------------
// Mirror Organization & User — LAPISAN E.
// Salinan lokal skalar dari Tenant (master) + PlatformUser admin, agar kode
// aplikasi yang membaca prisma.organization / prisma.user tidak menemukan
// dashboard kosong di tenant baru. Idempotent (upsert). Master tetap
// otoritas identitas — mirror TIDAK menyimpan password.
// ---------------------------------------------------------------------------
export interface TenantMirrorInput {
  id: string;
  companySlug: string;
  companyName: string;
}

export interface TenantMirrorAdmin {
  id: string;
  email: string;
  name: string;
}

/**
 * Profil perusahaan dari wizard (Jalur A) / pendaftaran — ditulis ke
 * Organization mirror saat provisioning (Fase 2 Company Management 2.1,
 * perbaikan keterbatasan Fase 1 (b): customIndustryName dari wizard
 * sebelumnya hanya masuk wizardProfile JSON, tidak pernah sampai ke
 * Organization). Semua field opsional; hanya kunci yang terisi yang
 * ditulis. customIndustryName hanya berlaku bila industry = 'LAINNYA'
 * (aturan yang sama dengan PUT /api/perusahaan/profil).
 * Fase 7 tambahan 2: brandName / website / socialLinks (JSON string —
 * lihat lib/perusahaan/company-fields.ts) ikut di sini supaya Jalur A
 * (OfficeWizard) dan Jalur B (approveRegistration) memakai SATU mekanisme
 * yang sama untuk menulis ketiga field baru ke Organization.
 */
export interface CompanyProfileSeed {
  businessType?: string | null;
  entityForm?: string | null;
  industry?: string | null;
  customIndustryName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  country?: string | null;
  province?: string | null;
  city?: string | null;
  district?: string | null;
  village?: string | null;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  brandName?: string | null;
  website?: string | null;
  /** JSON string array [{platform, url}] (sudah ternormalisasi). */
  socialLinks?: string | null;
}

/** Tulis CompanyProfileSeed ke Organization mirror (upsert-safe). */
export async function applyCompanyProfileSeed(
  client: PrismaClient,
  organizationId: string,
  profile: CompanyProfileSeed,
): Promise<void> {
  const str = (v: string | null | undefined): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null;
  const data: {
    businessType?: string;
    entityForm?: string;
    industry?: string;
    customIndustryName?: string;
    phone?: string;
    email?: string;
    address?: string;
    country?: string;
    province?: string;
    city?: string;
    district?: string;
    village?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    brandName?: string;
    website?: string;
    socialLinks?: string;
  } = {};
  const setStr = (key: keyof typeof data, v: string | null | undefined) => {
    const s = str(v);
    if (s !== null) (data as Record<string, string>)[key] = s;
  };
  setStr('businessType', profile.businessType);
  setStr('entityForm', profile.entityForm);
  setStr('industry', profile.industry);
  // customIndustryName hanya bila industry LAINNYA (seperti profil API).
  if (str(profile.industry) === 'LAINNYA') {
    setStr('customIndustryName', profile.customIndustryName);
  }
  setStr('phone', profile.phone);
  setStr('email', profile.email);
  setStr('address', profile.address);
  setStr('country', profile.country);
  setStr('province', profile.province);
  setStr('city', profile.city);
  setStr('district', profile.district);
  setStr('village', profile.village);
  setStr('postalCode', profile.postalCode);
  // Fase 7 tambahan 2: brand + website + medsos. socialLinks disimpan
  // sebagai JSON yang sudah ternormalisasi (parse aman — string rusak
  // diabaikan, bukan throw, supaya provisioning tidak gagal karenanya).
  setStr('brandName', profile.brandName);
  setStr('website', profile.website);
  if (typeof profile.socialLinks === 'string' && profile.socialLinks.trim()) {
    const parsed = parseSocialLinksJson(profile.socialLinks);
    if (parsed.length > 0) data.socialLinks = JSON.stringify(parsed);
  }
  if (typeof profile.latitude === 'number' && Number.isFinite(profile.latitude)) {
    data.latitude = profile.latitude;
  }
  if (typeof profile.longitude === 'number' && Number.isFinite(profile.longitude)) {
    data.longitude = profile.longitude;
  }
  if (Object.keys(data).length === 0) return;
  await client.organization.update({ where: { id: organizationId }, data });
}

export async function seedTenantMirrors(
  client: PrismaClient,
  tenant: TenantMirrorInput,
  admin: TenantMirrorAdmin,
): Promise<{ organization: boolean; user: boolean }> {
  await client.organization.upsert({
    where: { id: tenant.id },
    update: {},
    create: {
      id: tenant.id,
      slug: tenant.companySlug,
      name: tenant.companyName,
      subdomain: tenant.companySlug,
      isActive: true,
      modules: '[]',
    },
  });
  await client.user.upsert({
    where: { id: admin.id },
    update: {},
    create: {
      id: admin.id,
      email: admin.email,
      name: admin.name,
    },
  });
  const [organization, user] = await Promise.all([
    client.organization.count({ where: { id: tenant.id } }),
    client.user.count({ where: { id: admin.id } }),
  ]);
  return { organization: organization === 1, user: user === 1 };
}
