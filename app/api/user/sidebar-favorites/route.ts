import { getAuthContext } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  getAllowedModuleKeys,
  getSidebarFavorites,
  saveSidebarFavorites,
} from '@/lib/sidebar-favorites';
import { resolveFavorites } from '@/lib/sidebar-favorites-order';

export const dynamic = 'force-dynamic';

/**
 * GET /api/user/sidebar-favorites — favorit sidebar user yang sedang login
 * di kantor aktif. `favorites` null = belum pernah disimpan (default: semua
 * modul yang diizinkan, urutan default). `allowed` = modul yang diizinkan
 * user ini (cerminan visibilitas sidebar).
 */
export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const [favorites, allowed] = await Promise.all([
      getSidebarFavorites(ctx),
      getAllowedModuleKeys(ctx),
    ]);
    const { favorites: effective, others } = resolveFavorites(favorites, allowed);
    return apiOk({ favorites, allowed, effectiveFavorites: effective, others });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat modul favorit.', 500);
  }
}

/**
 * PUT /api/user/sidebar-favorites — simpan array favorit.
 * Body: { favoriteModuleKeys: string[] }. Kunci yang tidak dikenal atau
 * tidak diizinkan user ini diabaikan (lihat saveSidebarFavorites).
 */
export async function PUT(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const body = await req.json().catch(() => null);
    const saved = await saveSidebarFavorites(ctx, body?.favoriteModuleKeys);
    return apiOk({ favorites: saved });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal menyimpan modul favorit.', 400);
  }
}
