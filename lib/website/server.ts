// Website Builder 2.0 (Fase 1) — helper server untuk route /api/website/*.
//
// Pola yang sama seperti lib/office-lookup.ts: client `any` disengaja —
// legacy PrismaClient dan tenant client punya delegate yang sama
// bentuknya tapi tipenya beda.
import type { AuthContext } from '@/lib/auth-helpers';
import { legacyPrisma } from '@/lib/db';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import type { Data } from '@measured/puck';
import type { OfficeMirror, OfficeStats, VacancyPublic } from './default-site';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolveWebsiteClient(ctx: { tenantCode?: string }): Promise<any> {
  if (ctx.tenantCode) return getTenantClientForCode(ctx.tenantCode);
  return legacyPrisma;
}

/** Ambil Organization mirror + statistik untuk dokumen default. */
export async function getOfficeForWebsite(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  organizationId: string,
): Promise<{ org: OfficeMirror; stats: OfficeStats } | null> {
  const org = await client.organization.findUnique({ where: { id: organizationId } });
  if (!org) return null;
  const [membershipCount, openVacancies] = await Promise.all([
    client.membership.count({ where: { organizationId, status: 'ACTIVE' } }).catch(() => 0),
    client.hrVacancy
      .findMany({
        where: { organizationId, status: 'OPEN' },
        orderBy: { publishedAt: 'desc' },
        take: 1,
        select: { location: true },
      })
      .catch(() => []),
  ]);
  const openVacancyCount = await client.hrVacancy
    .count({ where: { organizationId, status: 'OPEN' } })
    .catch(() => 0);
  return {
    org: org as OfficeMirror,
    stats: {
      membershipCount,
      openVacancyCount,
      firstVacancyLocation: openVacancies[0]?.location ?? null,
    },
  };
}

/** Lowongan terbuka untuk injeksi ke komponen Vacancies. */
export async function getOpenVacancies(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  organizationId: string,
): Promise<VacancyPublic[]> {
  const rows = await client.hrVacancy.findMany({
    where: { organizationId, status: 'OPEN' },
    orderBy: { publishedAt: 'desc' },
    take: 50,
  });
  return rows.map((v: Record<string, unknown>) => ({
    id: String(v.id),
    title: String(v.title ?? ''),
    department: (v.department as string | null) ?? null,
    location: (v.location as string | null) ?? null,
    employmentType: String(v.employmentType ?? 'PKWTT'),
    salaryMin: typeof v.salaryMin === 'number' ? v.salaryMin : null,
    salaryMax: typeof v.salaryMax === 'number' ? v.salaryMax : null,
  }));
}

/**
 * Validasi bentuk minimal dokumen Puck: object dengan `content` array
 * (komponen) dan `root` object bila ada. Menolak array kosong yang
 * bukan object, content yang bukan array, dan komponen tanpa `type`.
 * Mengembalikan pesan error atau null bila valid.
 */
export function validatePuckData(content: unknown): string | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return 'Dokumen website tidak valid (harus object Puck).';
  }
  const data = content as Partial<Data> & { zones?: unknown };
  if (data.content !== undefined && !Array.isArray(data.content)) {
    return 'Dokumen website tidak valid (content harus array).';
  }
  if (data.root !== undefined && (typeof data.root !== 'object' || data.root === null)) {
    return 'Dokumen website tidak valid (root harus object).';
  }
  for (const item of data.content ?? []) {
    if (!item || typeof item !== 'object' || typeof (item as { type?: unknown }).type !== 'string') {
      return 'Dokumen website tidak valid (komponen tanpa type).';
    }
  }
  if (data.zones !== undefined && (typeof data.zones !== 'object' || data.zones === null || Array.isArray(data.zones))) {
    return 'Dokumen website tidak valid (zones harus object).';
  }
  return null;
}

/** Ambil dokumen publikasi aktif situs (bila ada) — snapshot yang tayang. */
export async function getActivePublicationDocument(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  siteId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ publicationId: string; versionNumber: number; snapshot: any } | null> {
  const site = await client.websiteSite.findUnique({ where: { id: siteId } });
  if (!site?.activePublicationId) return null;
  const pub = await client.websitePublication.findUnique({
    where: { id: site.activePublicationId },
  });
  if (!pub || pub.status !== 'active') return null;
  return { publicationId: pub.id, versionNumber: pub.versionNumber, snapshot: pub.snapshot };
}

/** Muat dokumen draft halaman beranda situs (halaman isHomepage). */
export async function getHomepageDocument(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  siteId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ pageId: string; document: any } | null> {
  const page = await client.websitePage.findFirst({
    where: { siteId, isHomepage: true },
    orderBy: { sortOrder: 'asc' },
  });
  if (!page) return null;
  const doc = await client.websiteDocument.findUnique({ where: { pageId: page.id } });
  if (!doc) return null;
  return { pageId: page.id, document: doc.content };
}

export type { AuthContext };
