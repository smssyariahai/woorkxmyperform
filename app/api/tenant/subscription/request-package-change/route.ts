import { requireAuth } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveOwnSubscription } from '@/lib/tenant/subscription-lifecycle';
import {
  createPackageChangeRequest,
  listPackageChangeRequests,
} from '@/lib/tenant/package-change-requests';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tenant/subscription/request-package-change — daftar permintaan
 * ganti paket tenant sendiri (terbaru dulu). POST — OWNER mengajukan
 * permintaan ganti paket ke Master (Bab 7: perubahan paket wewenang
 * Master). TIDAK mengubah paket: Master menerapkan lewat jalur
 * change-package yang sudah ada. 403 bila bukan OWNER.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    let tenantId = ctx.organizationId;
    if (!ctx.tenantCode) {
      const own = await resolveOwnSubscription({ id: ctx.userId, email: ctx.email });
      if (!own) return apiErr('Tenant tidak ditemukan.', 404);
      tenantId = own.tenant.id;
    }
    const rows = await listPackageChangeRequests(tenantId);
    return apiOk(rows);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat permintaan ganti paket.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireAuth();
    let tenantId = ctx.organizationId;
    let isOwner = ctx.role === 'OWNER';
    if (!ctx.tenantCode) {
      const own = await resolveOwnSubscription({ id: ctx.userId, email: ctx.email });
      if (!own) return apiErr('Tenant tidak ditemukan.', 404);
      tenantId = own.tenant.id;
      isOwner = own.isOwner;
    }
    if (!isOwner) {
      return apiErr(
        'Hanya admin kantor (OWNER) yang bisa mengajukan perubahan paket.',
        403,
      );
    }
    const body = await req.json().catch(() => null);
    const userTierId = typeof body?.userTierId === 'string' ? body.userTierId : '';
    const storageTierId =
      typeof body?.storageTierId === 'string' ? body.storageTierId : '';
    const moduleKeys = Array.isArray(body?.moduleKeys)
      ? body.moduleKeys.filter((k: unknown) => typeof k === 'string')
      : [];
    const billingCycle =
      body?.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const note = typeof body?.note === 'string' ? body.note : '';
    if (!userTierId || !storageTierId) {
      return apiErr('Tier pengguna dan tier storage wajib dipilih.', 400);
    }
    const created = await createPackageChangeRequest(tenantId, ctx.userId, {
      userTierId,
      storageTierId,
      moduleKeys,
      billingCycle,
      note,
    });
    return apiOk(created, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal mengajukan perubahan paket.', 400);
  }
}
