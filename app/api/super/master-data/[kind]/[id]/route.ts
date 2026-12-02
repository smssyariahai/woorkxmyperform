// GET /api/super/master-data/[kind]/[id] — satu baris master data.
// Guard PLATFORM_MASTER_DATA_VIEW.
// PATCH — ubah baris (termasuk isActive=false = nonaktifkan, soft
// deactivate; TIDAK ADA hard-delete). Guard PLATFORM_MASTER_DATA_MANAGE.
// Field identitas (code/key/docType/businessType) tidak bisa diubah —
// ditolak 400 oleh lib (dipakai data tenant / kunci unik).
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  getMasterDataRow,
  updateMasterDataRow,
  MasterDataError,
} from '@/lib/super/master-data-admin';
import { isMasterDataKind } from '@/lib/super/master-data-kinds';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: { kind: string; id: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_MASTER_DATA_VIEW', req);
    if (!isMasterDataKind(params.kind)) {
      return apiErr('Jenis master data tidak dikenal.', 400);
    }
    const row = await getMasterDataRow(params.kind, params.id);
    if (!row) return apiErr('Data tidak ditemukan.', 404);
    return apiOk(row);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat master data.', 500);
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: { kind: string; id: string } },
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
    const row = await updateMasterDataRow(
      params.kind,
      params.id,
      body as Record<string, unknown>,
      ctx.userId,
    );
    return apiOk(row);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    if (e instanceof MasterDataError) return apiErr(e.message, e.status);
    return apiErr('Gagal mengubah master data.', 500);
  }
}
