import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { resolveOfficeClient } from '@/lib/office-lookup';
import { apiOk, apiErr } from '@/lib/utils';
import {
  cachedPublic,
  publicReadRateLimit,
  PUBLIC_CACHE_TTL_MS,
  PUBLIC_CACHE_CONTROL,
} from '@/lib/public-cache';

export const dynamic = 'force-dynamic';

/** Bentuk item publik — sama seperti sebelumnya, di semua sumber.
 * K-27: _count.candidates TIDAK lagi diekspos publik (jumlah pelamar
 * adalah data internal perusahaan). */
interface PublicVacancy {
  id: string;
  title: string;
  department: string | null;
  location: string | null;
  employmentType: string;
  quota: number;
  description: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  publishedAt: Date | null;
  organization: { name: string };
}

const VACANCY_SELECT = {
  id: true, title: true, department: true, location: true,
  employmentType: true, quota: true, description: true,
  salaryMin: true, salaryMax: true, publishedAt: true,
} as const;

async function loadVacancies(subdomain?: string): Promise<PublicVacancy[]> {
  // Website Builder 2.0 (Fase 1): ?subdomain=<slug> — hanya lowongan
  // kantor itu (dipakai widget Lowongan di editor Puck via resolveData).
  if (subdomain) {
    const resolved = await resolveOfficeClient(subdomain);
    if (!resolved) return [];
    const [org, rows] = await Promise.all([
      resolved.client.organization.findFirst({
        where: { id: resolved.orgId },
        select: { name: true },
      }),
      resolved.client.hrVacancy.findMany({
        where: { organizationId: resolved.orgId, status: 'OPEN' },
        select: VACANCY_SELECT,
        orderBy: { publishedAt: 'desc' },
        take: 50,
      }),
    ]);
    return rows.map((r: any) => ({
      ...r,
      organization: { name: org?.name ?? '' },
    }));
  }

  const legacyRows = await prisma.hrVacancy.findMany({
    where: { status: 'OPEN' },
    select: {
      ...VACANCY_SELECT,
      organization: { select: { name: true } },
    },
    orderBy: { publishedAt: 'desc' },
    take: 50,
  });
  const items: PublicVacancy[] = legacyRows.map((r: any) => ({
    id: r.id,
    title: r.title,
    department: r.department,
    location: r.location,
    employmentType: r.employmentType,
    quota: r.quota,
    description: r.description,
    salaryMin: r.salaryMin,
    salaryMax: r.salaryMax,
    publishedAt: r.publishedAt,
    organization: { name: r.organization.name },
  }));

  let codes: { tenantCode: string }[] = [];
  try {
    codes = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      select: { tenantCode: true },
    });
  } catch (e) {
    console.error('[public-vacancies] gagal membaca daftar tenant:', e);
  }
  for (const { tenantCode } of codes) {
    try {
      const client = await getTenantClientForCode(tenantCode);
      const [org, rows] = await Promise.all([
        client.organization.findFirst({ select: { name: true } }),
        client.hrVacancy.findMany({
          where: { status: 'OPEN' },
          select: VACANCY_SELECT,
          orderBy: { publishedAt: 'desc' },
          take: 50,
        }),
      ]);
      for (const r of rows as any[]) {
        items.push({
          ...r,
          organization: { name: org?.name ?? '' },
        });
      }
    } catch (e) {
      console.error(`[public-vacancies] lewati tenant ${tenantCode}:`, (e as Error).message);
    }
  }

  // Gabung + urut ulang global (publishedAt null dianggap paling lama).
  items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return items.slice(0, 50);
}

/**
 * GET /api/public/vacancies — daftar lowongan yang DIBUKA (publik, tanpa login).
 * Hanya field yang aman untuk publik. Agregasi legacy + semua tenant AKTIF,
 * urut publishedAt desc, total maks 50.
 * K-27: hasil di-cache 60 detik + rate-limit per IP — agregasi semua
 * tenant tidak lagi jalan pada setiap request.
 */
export async function GET(req: NextRequest) {
  const limited = await publicReadRateLimit(req);
  if (limited) return limited;
  const subdomain = req.nextUrl.searchParams.get('subdomain')?.trim() || undefined;
  try {
    const items = await cachedPublic(
      `vacancies:${subdomain ?? 'all'}`,
      PUBLIC_CACHE_TTL_MS,
      () => loadVacancies(subdomain),
    );
    const res = apiOk({ items });
    res.headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
    return res;
  } catch {
    return apiErr('Gagal memuat lowongan.', 500);
  }
}
