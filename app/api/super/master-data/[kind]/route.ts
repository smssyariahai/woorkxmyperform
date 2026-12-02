// GET /api/super/master-data/[kind] — daftar master data (paginasi +
// pencarian + filter isActive). Guard PLATFORM_MASTER_DATA_VIEW.
// POST — tambah baris baru. Guard PLATFORM_MASTER_DATA_MANAGE.
// Logika di lib/super/master-data-admin.ts (dipakai juga harness).
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  createMasterDataRow,
  listMasterData,
  MasterDataError,
} from '@/lib/super/master-data-admin';
import { isMasterDataKind } from '@/lib/super/master-data-kinds';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: { kind: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_MASTER_DATA_VIEW', req);
    if (!isMasterDataKind(params.kind)) {
      return apiErr('Jenis master data tidak dikenal.', 400);
    }
    const url = new URL(req.url);
    const q = url.searchParams.get('q') ?? '';
    const isActiveParam = url.searchParams.get('isActive');
    const isActive =
      isActiveParam === 'true' ? true : isActiveParam === 'false' ? false : null;
    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get('perPage') ?? '20') || 20),
    );
    const result = await listMasterData(params.kind, { q, isActive, page, perPage });
    return apiOk(result);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat master data.', 500);
  }
}

export async function POST(
  req: Request,
  { params }: { params: { kind: string } },
) {
  try {
    const ctx = await requirePlatformPermission(
      'PLATFORM_MASTER_DATA_MANAGE',
      req,
    );
    if (!isMasterDataKind(params.kind)) {
      return apiErr('Jenis master data tidak dikenal.', 400);
    }
    const body = (await req.json().catch(() => null)) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return apiErr('Data tidak valid.', 400);
    }
    const row = await createMasterDataRow(
      params.kind,
      body as Record<string, unknown>,
      ctx.userId,
    );
    return apiOk(row, 201);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof MasterDataError) return apiErr(e.message, e.status);
    return apiErr('Gagal menambah master data.', 500);
  }
}
