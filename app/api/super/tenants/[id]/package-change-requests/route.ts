import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { listPackageChangeRequests } from '@/lib/tenant/package-change-requests';

export const dynamic = 'force-dynamic';

/** GET /api/super/tenants/[id]/package-change-requests — permintaan ganti
 *  paket satu tenant (terbaru dulu). Guard: PLATFORM_TENANTS_VIEW. */
export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_VIEW', _req);
    const rows = await listPackageChangeRequests(params.id);
    return apiOk(rows);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat permintaan ganti paket.', 500);
  }
}
