// GET /api/super/verifikasi-perusahaan — antrean verifikasi perusahaan
// AKTIF untuk Master (Q10, Fase 5; pola /api/super/registrations).
// Guard PLATFORM_REGISTRATIONS_VIEW. Status dibaca dari tenant DB
// (Organization.verificationStatus) — bukan dari pendaftaran.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { COMPANY_VERIFICATION_STATUSES } from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_VIEW', req);
    const url = new URL(req.url);
    const status = url.searchParams.get('status') ?? '';
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);

    const tenants = await masterPrisma.tenant.findMany({
      where: { tenantStatus: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, tenantCode: true, companyName: true, createdAt: true },
    });

    const rows: {
      tenantId: string;
      tenantCode: string;
      companyName: string;
      verificationStatus: string;
      documentsTotal: number;
      documentsPending: number;
      documentsVerified: number;
      documentsNeedRevision: number;
      documentsRejected: number;
      createdAt: string;
      error?: string;
    }[] = [];
    const counts: Record<string, number> = {};
    for (const t of tenants) {
      try {
        const client = await getTenantClientForCode(t.tenantCode);
        const [org, grouped] = await Promise.all([
          client.organization.findUnique({
            where: { id: t.id },
            select: { verificationStatus: true },
          }),
          client.companyDocument.groupBy({
            by: ['status'],
            where: { organizationId: t.id },
            _count: { _all: true },
          }),
        ]);
        const verificationStatus =
          org?.verificationStatus ?? 'BELUM_DIAJUKAN';
        const byStatus: Record<string, number> = {};
        let total = 0;
        for (const g of grouped) {
          byStatus[g.status] = g._count._all;
          total += g._count._all;
        }
        counts[verificationStatus] = (counts[verificationStatus] ?? 0) + 1;
        rows.push({
          tenantId: t.id,
          tenantCode: t.tenantCode,
          companyName: t.companyName,
          verificationStatus,
          documentsTotal: total,
          documentsPending: byStatus.DIAJUKAN ?? 0,
          documentsVerified: byStatus.TERVERIFIKASI ?? 0,
          documentsNeedRevision: byStatus.PERLU_PERBAIKAN ?? 0,
          documentsRejected: byStatus.DITOLAK ?? 0,
          createdAt: t.createdAt.toISOString(),
        });
      } catch (e) {
        // Satu tenant DB tidak bisa dibaca — jangan gagalkan seluruh antrean.
        counts.ERROR = (counts.ERROR ?? 0) + 1;
        rows.push({
          tenantId: t.id,
          tenantCode: t.tenantCode,
          companyName: t.companyName,
          verificationStatus: 'ERROR',
          documentsTotal: 0,
          documentsPending: 0,
          documentsVerified: 0,
          documentsNeedRevision: 0,
          documentsRejected: 0,
          createdAt: t.createdAt.toISOString(),
          error: e instanceof Error ? e.message : 'Gagal membaca database tenant.',
        });
      }
    }

    let filtered = rows;
    if ((COMPANY_VERIFICATION_STATUSES as readonly string[]).includes(status)) {
      filtered = filtered.filter((r) => r.verificationStatus === status);
    }
    if (q) {
      filtered = filtered.filter(
        (r) =>
          r.companyName.toLowerCase().includes(q) ||
          r.tenantCode.toLowerCase().includes(q),
      );
    }
    const total = filtered.length;
    const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    return apiOk({ total, page, pageSize: PAGE_SIZE, counts, items: pageRows });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat antrean verifikasi perusahaan.', 500);
  }
}
