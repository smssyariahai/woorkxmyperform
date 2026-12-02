// GET /api/perusahaan/storage-quota — pemakaian storage agregat vs kuota
// tier paket tenant (Q11, Fase 5). Dipakai UI dokumen sebagai indikator
// kuota (bukan penegakan — penegakan ada di route upload).
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  getCompanyStorageUsage,
  getTenantStorageQuota,
} from '@/lib/perusahaan/storage-quota';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(ctx.tenantCode);
    const [quota, usage] = await Promise.all([
      getTenantStorageQuota(ctx.tenantCode),
      getCompanyStorageUsage(client, ctx.organizationId),
    ]);
    return apiOk({
      usedBytes: usage.usedBytes,
      documentsBytes: usage.documentsBytes,
      archiveBytes: usage.archiveBytes,
      mediaBytes: usage.mediaBytes,
      quotaBytes: quota.quotaBytes,
      tierName: quota.tierName,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat kuota storage.', 500);
  }
}
