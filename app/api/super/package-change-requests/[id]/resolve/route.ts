import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolvePackageChangeRequest } from '@/lib/tenant/package-change-requests';

export const dynamic = 'force-dynamic';

/** POST /api/super/package-change-requests/[id]/resolve — Master menandai
 *  permintaan ganti paket sebagai APPLIED (sudah diterapkan lewat
 *  change-package yang sudah ada) atau REJECTED. Guard:
 *  PLATFORM_TENANTS_MANAGE. Body { status, reason? }. */
export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  try {
    const ctx = await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const body = await req.json().catch(() => null);
    const status = body?.status;
    if (status !== 'APPLIED' && status !== 'REJECTED') {
      return apiErr('Status hanya boleh APPLIED atau REJECTED.', 400);
    }
    const reason = typeof body?.reason === 'string' ? body.reason : '';
    const row = await resolvePackageChangeRequest(params.id, {
      status,
      decidedByUserId: ctx.userId,
      reason,
    });
    return apiOk(row);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal memproses permintaan ganti paket.', 400);
  }
}
