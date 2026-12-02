import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import {
  prepareRetryProvisioning,
  runProvisioningSteps,
} from '@/lib/tenant/provisioning';

export const dynamic = 'force-dynamic';

/**
 * POST /api/super/tenants/[id]/retry — ulangi provisioning tenant yang gagal.
 * Guard: PLATFORM_TENANTS_MANAGE. 404 bila tenant tidak ada, 409 bila tenant
 * sudah ACTIVE (tidak perlu retry). Job retry dibuat secara SINKRON
 * (prepareRetryProvisioning) sehingga `jobId` BISA dikembalikan di respons
 * 202 — Fase 7 memperbaiki penyimpangan spes awal yang tidak mengembalikan
 * jobId karena job dibuat di dalam proses background. Langkah-langkah
 * tetap berjalan fire-and-forget; job terbaru bisa dipantau via
 * GET /api/super/tenants.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const tenant = await masterPrisma.tenant.findUnique({ where: { id: params.id } });
    if (!tenant) {
      return apiErr('Tenant tidak ditemukan.', 404);
    }
    if (tenant.tenantStatus === 'ACTIVE') {
      return apiErr('Tenant sudah aktif, tidak perlu retry provisioning.', 409);
    }
    // Job dibuat sinkron di sini (jobId diketahui sebelum respons);
    // langkah-langkah berjalan fire-and-forget. Kegagalan sudah dicatat
    // di job + audit log oleh engine provisioning sendiri.
    let prepared;
    try {
      prepared = await prepareRetryProvisioning(tenant.id);
    } catch (e: any) {
      return apiErr(e?.message ?? 'Gagal menyiapkan retry provisioning.', 400);
    }
    const { job, ctx } = prepared;
    setImmediate(() => {
      runProvisioningSteps(tenant, job, ctx).catch(() => {});
    });
    return apiOk(
      {
        tenantId: tenant.id,
        tenantCode: tenant.tenantCode,
        jobId: job.id,
        status: 'PROVISIONING',
      },
      202,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memulai ulang provisioning.', 500);
  }
}
