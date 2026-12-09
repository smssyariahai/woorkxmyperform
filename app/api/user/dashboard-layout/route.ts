import { getAuthContext } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  BUILTIN_PRESETS,
  defaultLayout,
  getDashboardLayout,
  saveDashboardLayout,
} from '@/lib/dashboard-customization';

export const dynamic = 'force-dynamic';

/**
 * GET /api/user/dashboard-layout — layout seksi dashboard user yang sedang
 * login di kantor aktif. `layout` null = belum pernah disimpan (klien
 * memakai `default` = preset Seimbang). `presets` = 5 preset bawaan.
 */
export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const layout = await getDashboardLayout(ctx);
    return apiOk({ layout, default: defaultLayout(), presets: BUILTIN_PRESETS });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat layout dashboard.', 500);
  }
}

/**
 * PUT /api/user/dashboard-layout — terapkan preset atau simpan layout.
 * Body: { presetId: string } ATAU { sections: [{ id, visible }] }.
 * Id preset tak dikenal → 400; id seksi tak dikenal di dalam sections
 * diabaikan (lihat saveDashboardLayout).
 */
export async function PUT(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const body = await req.json().catch(() => null);
    const layout = await saveDashboardLayout(ctx, body);
    return apiOk({ layout });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal menyimpan layout dashboard.', 400);
  }
}
