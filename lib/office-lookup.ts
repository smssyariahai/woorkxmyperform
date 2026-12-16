// lib/office-lookup.ts — SERVER ONLY. Resolver kantor untuk situs publik
// /o/[subdomain] (halaman kantor, detail lowongan, logo & cover).
//
// Masalah yang diperbaiki (2026-11-30): halaman-halaman itu membaca
// prisma.organization dari DB LEGACY, sehingga tenant baru (database-per-
// tenant — Organization hanya ada di DB tenant sebagai mirror) selalu 404.
// Resolver ini mencoba legacy dulu, lalu Tenant master berdasarkan
// companySlug + Organization mirror di DB tenant.
import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';

export interface ResolvedOffice {
  /** Client Prisma yang bisa membaca Organization tenant ini. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  orgId: string;
}

export async function resolveOfficeClient(
  subdomain: string,
): Promise<ResolvedOffice | null> {
  const slug = subdomain.toLowerCase();

  // K-44: bila slug ini milik tenant master yang TIDAK aktif
  // (SUSPENDED/DELETED/dll), situs publik tidak boleh tayang lewat
  // jalur legacy mirror lama.
  const masterTenant = await masterPrisma.tenant.findFirst({
    where: { companySlug: { equals: slug, mode: 'insensitive' } },
    select: { tenantStatus: true },
  }).catch(() => null);
  if (masterTenant && masterTenant.tenantStatus !== 'ACTIVE') return null;

  // 1) Kantor lama: Organization di DB legacy.
  const legacy = await prisma.organization.findFirst({
    where: { subdomain: slug, isActive: true },
    select: { id: true },
  });
  if (legacy) return { client: prisma, orgId: legacy.id };

  // 2) Tenant baru: Tenant master berdasarkan companySlug (harus AKTIF),
  //    lalu Organization mirror di DB tenant.
  const tenant = await masterPrisma.tenant.findFirst({
    where: {
      companySlug: { equals: slug, mode: 'insensitive' },
      tenantStatus: 'ACTIVE',
    },
    select: { tenantCode: true },
  });
  if (!tenant) return null;
  let tenantClient: any;
  try {
    tenantClient = await getTenantClientForCode(tenant.tenantCode);
  } catch {
    return null;
  }
  const org = await tenantClient.organization.findFirst({
    where: { subdomain: slug, isActive: true },
    select: { id: true },
  });
  if (!org) return null;
  return { client: tenantClient, orgId: org.id };
}
