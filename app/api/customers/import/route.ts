import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { listAssignableMembers } from '@/lib/crm/assignment';
import { commitImport, previewImport, type ImportMode } from '@/lib/crm/import-csv';

export const dynamic = 'force-dynamic';

/**
 * POST /api/customers/import (CRM_EDIT, modul chat) — impor CSV.
 * Body JSON: { csv, commit?: boolean, mode?: skip|update|create,
 * idempotencyKey?, mapping? }. commit=false/kosong = pratinjau
 * (tidak menulis apa pun). Commit wajib idempotencyKey agar retry
 * tidak menggandakan.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    if (!ctx.tenantCode) return apiErr('Impor hanya tersedia untuk kantor tenant.', 400);
    const body = await req.json().catch(() => null);
    const csv = typeof body?.csv === 'string' ? body.csv : '';
    if (!csv.trim()) return apiErr('Isi CSV wajib dikirim.', 422);
    const prisma: any = await getTenantClientForCode(ctx.tenantCode);
    const mapping =
      body?.mapping && typeof body.mapping === 'object' && !Array.isArray(body.mapping)
        ? body.mapping
        : undefined;

    if (body?.commit !== true) {
      const preview = await previewImport(prisma, ctx.organizationId, csv, mapping);
      if (!preview.ok) return apiErr(preview.error, 422);
      return apiOk(preview);
    }

    const members = await listAssignableMembers(prisma, ctx.organizationId);
    const ownerResolver = async (raw: string): Promise<string | null> => {
      const needle = raw.trim().toLowerCase();
      const hit = members.find(
        (m) => m.email.toLowerCase() === needle || m.name.trim().toLowerCase() === needle || m.id === raw.trim(),
      );
      return hit?.id ?? null;
    };
    const res = await commitImport(
      prisma,
      ctx.organizationId,
      ctx.userId,
      csv,
      (body?.mode ?? 'skip') as ImportMode,
      String(body?.idempotencyKey ?? ''),
      ownerResolver,
      mapping,
    );
    if (!res.ok) return apiErr(res.error, 422);
    await audit({
      organizationId: ctx.organizationId, userId: ctx.userId,
      action: 'IMPORT_CUSTOMERS', module: 'CRM',
      description: `Impor CSV pelanggan: ${res.result.created} dibuat, ${res.result.updated} diperbarui, ${res.result.skipped} dilewati, ${res.result.errors} error${res.result.idempotentReplay ? ' (replay idempoten)' : ''}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(res.result);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengimpor pelanggan.', 500);
  }
}
