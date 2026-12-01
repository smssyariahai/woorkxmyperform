import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { resolveOfficeClient } from '@/lib/office-lookup';
import { apiOk, apiErr } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/** Bentuk item publik — sama seperti sebelumnya, di semua sumber. */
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
  _count: { candidates: number };
}

/**
 * GET /api/public/vacancies — daftar lowongan yang DIBUKA (publik, tanpa login).
 * Hanya field yang aman untuk publik. Agregasi legacy + semua tenant AKTIF,
 * urut publishedAt desc, total maks 50.
 *
 * Catatan skema tenant (Lapisan E): HrVacancy tenant TIDAK punya relasi
 * `organization` seperti legacy (hanya `candidates`), jadi nama organisasi
 * diambil dari Organization mirror di DB tenant yang sama (satu baris per
 * DB tenant). `_count.candidates` tetap bisa dipakai karena relasi
 * HrVacancy → HrCandidate ADA di skema tenant. Tenant yang DB-nya tidak
 * bisa dijangkau dilewati (dicatat), bukan menggagalkan seluruh daftar.
 */
export async function GET(req: NextRequest) {
  // Website Builder 2.0 (Fase 1): ?subdomain=<slug> — hanya lowongan
  // kantor itu (dipakai widget Lowongan di editor Puck via resolveData).
  const subdomain = req.nextUrl.searchParams.get('subdomain')?.trim();
  if (subdomain) {
    try {
      const resolved = await resolveOfficeClient(subdomain);
      if (!resolved) return apiOk({ items: [] });
      const [org, rows] = await Promise.all([
        resolved.client.organization.findFirst({
          where: { id: resolved.orgId },
          select: { name: true },
        }),
        resolved.client.hrVacancy.findMany({
          where: { organizationId: resolved.orgId, status: 'OPEN' },
          select: {
            id: true, title: true, department: true, location: true,
            employmentType: true, quota: true, description: true,
            salaryMin: true, salaryMax: true, publishedAt: true,
            _count: { select: { candidates: true } },
          },
          orderBy: { publishedAt: 'desc' },
          take: 50,
        }),
      ]);
      return apiOk({
        items: rows.map((r: PublicVacancy & { publishedAt: Date | null }) => ({
          ...r,
          organization: { name: org?.name ?? '' },
        })),
      });
    } catch {
      return apiErr('Gagal memuat lowongan.', 500);
    }
  }

  try {
    const legacyRows = await prisma.hrVacancy.findMany({
      where: { status: 'OPEN' },
      select: {
        id: true, title: true, department: true, location: true,
        employmentType: true, quota: true, description: true,
        salaryMin: true, salaryMax: true, publishedAt: true,
        organization: { select: { name: true } },
        _count: { select: { candidates: true } },
      },
      orderBy: { publishedAt: 'desc' },
      take: 50,
    });
    const items: PublicVacancy[] = legacyRows.map((r) => ({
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
      _count: { candidates: r._count.candidates },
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
            select: {
              id: true, title: true, department: true, location: true,
              employmentType: true, quota: true, description: true,
              salaryMin: true, salaryMax: true, publishedAt: true,
              _count: { select: { candidates: true } },
            },
            orderBy: { publishedAt: 'desc' },
            take: 50,
          }),
        ]);
        for (const r of rows) {
          items.push({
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
            organization: { name: org?.name ?? '' },
            _count: { candidates: r._count.candidates },
          });
        }
      } catch (e) {
        console.error(`[public-vacancies] lewati tenant ${tenantCode}:`, (e as Error).message);
      }
    }

    // Gabung + urut ulang global (publishedAt null dianggap paling lama).
    items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    return apiOk({ items: items.slice(0, 50) });
  } catch {
    return apiErr('Gagal memuat lowongan.', 500);
  }
}
