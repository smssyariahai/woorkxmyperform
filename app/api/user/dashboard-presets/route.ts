import { getAuthContext } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  createCustomPreset,
  deleteCustomPreset,
  getCustomPresets,
  renameCustomPreset,
} from '@/lib/dashboard-customization';

export const dynamic = 'force-dynamic';

/**
 * /api/user/dashboard-presets — preset kustom bernama milik user yang sedang
 * login di kantor aktif (Fase 3). Tersimpan di Membership.dashboardPresets,
 * per pengguna per kantor, TIDAK dibagikan antar-pengguna/kantor di v1.
 *
 * KEPUTUSAN DESAIN: route terpisah dari /api/user/dashboard-layout (bukan
 * digabung). Route layout tetap hanya mengurus layout AKTIF (terapkan preset
 * / simpan susunan); route ini mengurus KOLEKSI preset bernama (daftar /
 * buat / ubah nama / hapus). Menerapkan preset kustom tetap lewat
 * PUT /api/user/dashboard-layout dengan { presetId: 'kustom:<id>' }.
 *
 * - GET    → { presets: CustomDashboardPreset[] }
 * - POST   → buat baru. Body: { name: string, sections?: [{ id, visible }] }.
 *            `sections` = layout yang sedang diedit di modal (draft); bila
 *            tidak dikirim, dipakai layout aktif tersimpan. Layout yang sama
 *            persis dengan preset bawaan tetap boleh disimpan sebagai kustom.
 *            Nama kosong/duplikat (case-insensitive) → 400; sudah 10 → 400.
 * - PUT    → ubah nama. Body: { id: string, name: string }.
 * - DELETE → hapus. Body: { id: string }. Bila preset yang dihapus sedang
 *            aktif, layout aktif jadi 'custom' dengan sections yang sama
 *            (bukan terhapus); respons berisi { presets, layout }.
 */
export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const presets = await getCustomPresets(ctx);
    return apiOk({ presets });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat preset kustom.', 500);
  }
}

export async function POST(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const body = await req.json().catch(() => null);
    const preset = await createCustomPreset(ctx, body);
    return apiOk({ preset }, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal membuat preset kustom.', 400);
  }
}

export async function PUT(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const body = await req.json().catch(() => null);
    const preset = await renameCustomPreset(ctx, body);
    return apiOk({ preset });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal mengubah nama preset.', 400);
  }
}

export async function DELETE(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Belum login.', 401);
  try {
    const body = await req.json().catch(() => null);
    const result = await deleteCustomPreset(ctx, body);
    return apiOk(result);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal menghapus preset.', 400);
  }
}
