import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { setCustomerFavorite, type FavoriteClient } from '@/lib/crm/favorites';

export const dynamic = 'force-dynamic';

/**
 * PUT /api/customers/:id/favorite — tandai/lepas favorit PRIBADI
 * pemanggil (Fase 2 CRM). Body { favorite: boolean }. Izin
 * CRM_VIEW (favorit pribadi, bukan mengubah data pelanggan).
 * Pelanggan kantor lain = 404.
 */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const body = await req.json().catch(() => ({}));
    if (typeof body.favorite !== 'boolean') {
      return apiErr('Field favorite (boolean) wajib diisi.', 422);
    }
    const result = await setCustomerFavorite(prisma as unknown as FavoriteClient, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      customerId: params.id,
      favorite: body.favorite,
    });
    if (!result.ok) return apiErr('Pelanggan tidak ditemukan.', 404);
    return apiOk({ customerId: params.id, isFavorite: result.favorite });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah favorit.', 500);
  }
}
