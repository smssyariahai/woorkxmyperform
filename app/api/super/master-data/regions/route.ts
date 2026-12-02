// GET /api/super/master-data/regions — info wilayah untuk tab Wilayah di
// /admin/master-data. Guard PLATFORM_MASTER_DATA_VIEW.
//
// Wilayah TIDAK dikelola sebagai CRUD di Fase 8 (keputusan audit Q12 +
// tugas Fase 8): sumbernya API publik emsifa
// (lib/perusahaan/regions.ts) + snapshot JSON statis (34 provinsi, 514
// kabupaten/kota) sebagai fallback. Route ini hanya mengembalikan hitungan
// + sumbernya supaya admin melihat dari mana data wilayah berasal —
// JANGAN duplikasi data wilayah ke tabel master.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import snapshot from '@/lib/perusahaan/regions-snapshot.json';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_MASTER_DATA_VIEW', req);
    const provinces = (snapshot.provinces as Array<{ id: string; name: string }>)
      .length;
    const regencies = Object.values(
      snapshot.regencies as Record<string, Array<{ id: string; name: string }>>,
    ).reduce((n, list) => n + list.length, 0);
    return apiOk({
      source: 'emsifa',
      sourceUrl: 'https://www.emsifa.com/api-wilayah-indonesia/api',
      snapshotDate: '2026-12-02',
      provinces,
      regencies,
      note: 'Kecamatan/desa tidak ada di snapshot (terlalu besar) — diambil live dari emsifa, fallback input teks bila gagal. Wilayah bukan data master DB.',
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat info wilayah.', 500);
  }
}
