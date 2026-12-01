// Website Builder 2.0 (Fase 1) — dokumen default situs tenant.
//
// Konten /o/ lama dimigrasikan menjadi dokumen Puck default per tenant:
// Header, Hero, Statistik, Tentang (kolom teks + kartu kontak),
// Lowongan (dinamis), CTA, Footer — mereproduksi halaman /o/ yang ada.
// URL dan slug TIDAK BERUBAH. Semua fungsi idempotent: bila situs sudah
// ada, tidak dibuat ulang.
//
// Catatan: angka statistik (tim, lowongan, lokasi) adalah snapshot saat
// migrasi — nilai "Lowongan terbuka" ikut disegarkan saat halaman publik
// dirender (lihat injectVacancies + penyegaran di route /o/).
import type { Data } from '@measured/puck';
import type { PrismaClient as TenantPrismaClient, Prisma } from '@prisma/tenant-client';
import type { TiptapNode } from './tiptap-render';

export interface OfficeMirror {
  id: string;
  name: string;
  subdomain: string | null;
  description: string | null;
  tagline: string | null;
  industry: string | null;
  teamSize: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  logoPath: string | null;
  coverPath: string | null;
}

export interface OfficeStats {
  membershipCount: number;
  openVacancyCount: number;
  firstVacancyLocation: string | null;
}

export interface VacancyPublic {
  id: string;
  title: string;
  department: string | null;
  location: string | null;
  employmentType: string;
  salaryMin: number | null;
  salaryMax: number | null;
}

function textToTiptap(text: string): TiptapNode {
  const paragraphs = text.split('\n').map((p) => p.trim()).filter(Boolean);
  return {
    type: 'doc',
    content:
      paragraphs.length > 0
        ? paragraphs.map((p) => ({
            type: 'paragraph',
            content: [{ type: 'text', text: p }],
          }))
        : [{ type: 'paragraph' }],
  };
}

/** Bangun dokumen Puck default dari data Organization mirror. */
export function buildDefaultPuckData(org: OfficeMirror, stats: OfficeStats): Data {
  const subdomain = org.subdomain ?? '';
  const logoUrl = org.logoPath ? `/api/o/${subdomain}/logo` : '';
  const coverUrl = org.coverPath ? `/api/o/${subdomain}/cover` : '';
  const description =
    org.description ??
    `${org.name} adalah kantor yang terhubung dalam ekosistem WOORK — platform omnichannel CRM & customer management. Kami terus bertumbuh dan mencari talenta terbaik untuk bergabung dengan tim kami.`;
  return {
    root: { props: { title: org.name } },
    content: [
      {
        type: 'Header',
        props: {
          id: 'header',
          siteName: org.name,
          logoUrl,
          navLinks: [
            { label: 'Tentang', href: '#tentang' },
            { label: 'Lowongan', href: '#lowongan' },
            { label: 'Kontak', href: '#kontak' },
          ],
          ctaLabel: 'Lamar Sekarang',
          ctaHref: '#lowongan',
        },
      },
      {
        type: 'Hero',
        props: {
          id: 'hero',
          industry: org.industry ?? '',
          title: org.name,
          subtitle:
            org.tagline ??
            org.description?.split('\n')[0] ??
            `Bergabunglah dengan tim ${org.name}.`,
          logoUrl,
          coverUrl,
          ctaPrimaryLabel: 'Lihat Lowongan',
          ctaPrimaryHref: '#lowongan',
          ctaSecondaryLabel: 'Hubungi Kami',
          ctaSecondaryHref: '#kontak',
        },
      },
      {
        type: 'FeatureCards',
        props: {
          id: 'stats',
          eyebrow: '',
          title: '',
          subtitle: '',
          items: [
            { icon: 'building', title: org.industry ?? '—', text: 'Industri' },
            { icon: 'users', title: org.teamSize ?? `${stats.membershipCount} anggota`, text: 'Tim' },
            { icon: 'briefcase', title: String(stats.openVacancyCount), text: 'Lowongan terbuka' },
            {
              icon: 'pin',
              title: org.address?.split(',')[0] ?? stats.firstVacancyLocation ?? 'Indonesia',
              text: 'Lokasi',
            },
          ],
        },
      },
      {
        type: 'Columns',
        props: {
          id: 'col-tentang',
          ratio: 'wide-left',
        },
      },
      {
        type: 'Vacancies',
        props: {
          id: 'vacancies',
          title: 'Lowongan Terbuka',
          subtitle: 'Temukan peran yang cocok dan kirim lamaran Anda langsung melalui website ini.',
          subdomain,
          emptyText: 'Belum ada lowongan terbuka',
          vacancies: [],
        },
      },
      {
        type: 'CTA',
        props: {
          id: 'cta',
          title: `Tertarik bergabung dengan ${org.name}?`,
          text: 'Jelajahi lowongan di atas dan kirim lamaran Anda — atau hubungi kami langsung.',
          primaryLabel: 'Lihat Lowongan',
          primaryHref: '#lowongan',
          secondaryLabel: org.phone ? 'WhatsApp Kami' : '',
          secondaryHref: org.phone ? `https://wa.me/${org.phone.replace(/\D/g, '')}` : '',
        },
      },
      {
        type: 'Footer',
        props: {
          id: 'footer',
          siteName: org.name,
          logoUrl,
          copyright: 'Seluruh hak cipta dilindungi.',
        },
      },
    ],
    zones: {
      'col-tentang:left': [
        {
          type: 'Heading',
          props: {
            id: 'tentang-heading',
            eyebrow: 'Tentang Kami',
            text: `Profil ${org.name}`,
            level: 'h2',
            align: 'left',
          },
        },
        {
          type: 'Text',
          props: { id: 'tentang-text', content: textToTiptap(description), align: 'left' },
        },
      ],
      'col-tentang:right': [
        {
          type: 'ContactInfo',
          props: {
            id: 'kontak-info',
            title: 'Informasi Kantor',
            address: org.address ?? '',
            phone: org.phone ?? '',
            email: org.email ?? '',
            website: org.website ?? '',
          },
        },
      ],
    },
  } as unknown as Data;
}

/** Suntikkan lowongan terbaru ke komponen Vacancies di dalam dokumen (deep copy). */
export function injectVacancies(data: Data, vacancies: VacancyPublic[]): Data {
  const copy = JSON.parse(JSON.stringify(data)) as Data;
  const walk = (items: Data['content']): void => {
    for (const item of items ?? []) {
      if (item.type === 'Vacancies') {
        (item.props as Record<string, unknown>).vacancies = vacancies.map((v) => ({
          id: v.id,
          title: v.title,
          department: v.department ?? '',
          location: v.location ?? '',
          employmentType: v.employmentType,
          salaryMin: v.salaryMin ?? 0,
          salaryMax: v.salaryMax ?? 0,
        }));
      }
    }
  };
  walk(copy.content);
  return copy;
}

/** Segarkan angka "Lowongan terbuka" di kartu statistik (bila ada). */
export function refreshStatsCount(data: Data, openVacancyCount: number): Data {
  const copy = JSON.parse(JSON.stringify(data)) as Data;
  for (const item of copy.content ?? []) {
    if (item.type === 'FeatureCards') {
      const props = item.props as { items?: { title: string; text: string }[] };
      const target = (props.items ?? []).find((i) => i.text === 'Lowongan terbuka');
      if (target) target.title = String(openVacancyCount);
    }
  }
  return copy;
}

export interface EnsuredSite {
  siteId: string;
  pageId: string;
  created: boolean;
}

/**
 * Pastikan tenant punya WebsiteSite + halaman beranda + dokumen default.
 * Idempotent: bila sudah ada, kembalikan yang ada tanpa mengubah isinya.
 */
export async function ensureDefaultWebsiteSite(
  client: TenantPrismaClient,
  org: OfficeMirror,
  stats: OfficeStats,
): Promise<EnsuredSite> {
  const existing = await client.websiteSite.findUnique({
    where: { organizationId: org.id },
  });
  let page: { id: string } | null = null;
  if (existing) {
    const pages = await client.websitePage.findMany({
      where: { siteId: existing.id },
      orderBy: { sortOrder: 'asc' },
      take: 1,
    });
    page = pages[0] ?? null;
    if (page) {
      const doc = await client.websiteDocument.findUnique({ where: { pageId: page.id } });
      if (doc) return { siteId: existing.id, pageId: page.id, created: false };
    }
  }
  const site = existing
    ? existing
    : await client.websiteSite.create({
        data: {
          organizationId: org.id,
          name: org.name,
          websiteTitle: org.name,
          websiteTheme: {},
          isPublished: false,
        },
      });
  if (!page) {
    page = await client.websitePage.create({
      data: {
        organizationId: org.id,
        siteId: site.id,
        slug: 'beranda',
        title: 'Beranda',
        status: 'draft',
        sortOrder: 0,
        isHomepage: true,
      },
    });
  }
  const doc = await client.websiteDocument.findUnique({ where: { pageId: page.id } });
  if (!doc) {
    await client.websiteDocument.create({
      data: {
        organizationId: org.id,
        pageId: page.id,
        schemaVersion: 1,
        content: buildDefaultPuckData(org, stats) as unknown as Prisma.InputJsonValue,
        revision: 1,
      },
    });
  }
  return { siteId: site.id, pageId: page.id, created: !existing };
}

/** Snapshot situs penuh (semua halaman + dokumen) untuk publikasi. */
export async function buildPublicationSnapshot(
  client: TenantPrismaClient,
  siteId: string,
): Promise<{ pages: { slug: string; title: string; isHomepage: boolean; document: unknown }[] }> {
  const pages = await client.websitePage.findMany({
    where: { siteId },
    orderBy: { sortOrder: 'asc' },
  });
  const docs = await client.websiteDocument.findMany({
    where: { pageId: { in: pages.map((p) => p.id) } },
  });
  const byPage = new Map(docs.map((d) => [d.pageId, d.content]));
  return {
    pages: pages.map((p) => ({
      slug: p.slug,
      title: p.title,
      isHomepage: p.isHomepage,
      document: byPage.get(p.id) ?? null,
    })),
  };
}
