// PUT /api/super/tenants/[id]/profile — Master mengubah profil perusahaan
// tenant (Jenis Usaha + Bentuk Badan Usaha + Industri).
//
// Guard PLATFORM_TENANTS_MANAGE (sama dengan aksi edit tenant lain di
// halaman detail: ubah paket, suspend, perpanjang). Logika tulis +
// validasi ada di lib/super/tenant-profile.ts (file route tidak boleh
// mengekspor selain handler — Next.js menolaknya saat build).
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  profileUpdateSchema,
  updateTenantOrganizationProfile,
} from '@/lib/super/tenant-profile';

export const dynamic = 'force-dynamic';

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const body = (await req.json().catch(() => null)) as unknown;
    const parsed = profileUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return apiErr(parsed.error.issues[0]?.message ?? 'Data tidak valid.', 400);
    }
    const result = await updateTenantOrganizationProfile(params.id, parsed.data, ctx.userId);
    return apiOk(result);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan profil perusahaan.', 500);
  }
}
