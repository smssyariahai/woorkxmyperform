import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  LifecycleError,
  changePackage,
  shapeSubscription,
} from '@/lib/tenant/subscription-lifecycle';

export const dynamic = 'force-dynamic';

/** POST /api/super/tenants/[id]/subscription/change-package — ubah paket.
 *  Guard: PLATFORM_TENANTS_MANAGE. Body { userTierId, storageTierId,
 *  moduleKeys, billingCycle?, allowEmptyModules? }. Bila billingCycle tidak
 *  diisi, siklus lama dipertahankan. allowEmptyModules=true (hanya dipakai
 *  pengaturan modul Master di /admin/langganan) membolehkan paket kosong —
 *  tanpa flag ini langganan berbayar tetap wajib ≥1 modul aktif. 400 bila
 *  validasi paket gagal, 404 bila tenant tidak ada. */
export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  try {
    const ctx = await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const body = await req.json().catch(() => null);
    const userTierId = typeof body?.userTierId === 'string' ? body.userTierId : '';
    const storageTierId =
      typeof body?.storageTierId === 'string' ? body.storageTierId : '';
    const moduleKeys = Array.isArray(body?.moduleKeys)
      ? body.moduleKeys.filter((k: unknown) => typeof k === 'string')
      : [];
    const allowEmptyModules = body?.allowEmptyModules === true;
    // Fase 6 (perbaikan pasca-verifikasi): siklus tagihan opsional — bila
    // diisi harus MONTHLY/YEARLY; nilai lain ditolak 400.
    const billingCycle =
      body?.billingCycle === 'MONTHLY' || body?.billingCycle === 'YEARLY'
        ? body.billingCycle
        : body?.billingCycle === undefined || body?.billingCycle === null
          ? undefined
          : null;
    if (billingCycle === null) {
      return apiErr('Siklus penagihan hanya boleh MONTHLY atau YEARLY.', 400);
    }
    if (!userTierId || !storageTierId) {
      return apiErr('Tier pengguna dan tier storage wajib dipilih.', 400);
    }
    const { subscription, packageSyncWarning } = await changePackage(
      params.id,
      { userTierId, storageTierId, moduleKeys, billingCycle, allowEmptyModules },
      ctx.userId,
    );
    return apiOk({ subscription: shapeSubscription(subscription), packageSyncWarning });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e instanceof LifecycleError) return apiErr(e.message, e.status);
    return apiErr('Gagal mengubah paket langganan.', 500);
  }
}
