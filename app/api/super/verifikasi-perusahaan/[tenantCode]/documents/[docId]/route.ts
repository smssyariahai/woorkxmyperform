// GET /api/super/verifikasi-perusahaan/[tenantCode]/documents/[docId] —
// unduh / preview satu dokumen verifikasi perusahaan (guard
// PLATFORM_REGISTRATIONS_VIEW; Master saja). Pola disalin dari route
// bukti transfer (app/api/super/billing/queue/reports/[id]/proof):
// validasi path + normalisasi backslash + `?preview=1` -> inline.
// File TIDAK pernah disajikan lewat rute publik/statis.
import { readFile } from 'fs/promises';
import { basename } from 'path';
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { perusahaanFilePath } from '@/lib/perusahaan/server';

export const dynamic = 'force-dynamic';

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function sanitizeFileName(name: string, fallback: string): string {
  const base = basename(name).replace(/["\r\n]/g, '').trim();
  return base || fallback;
}

export async function GET(
  req: Request,
  { params }: { params: { tenantCode: string; docId: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_VIEW', req);
    const tenant = await masterPrisma.tenant.findUnique({
      where: { tenantCode: params.tenantCode },
      select: { id: true, tenantCode: true },
    });
    if (!tenant) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(tenant.tenantCode);
    const doc = await client.companyDocument.findUnique({
      where: { id: params.docId },
    });
    // Dokumen harus milik tenant ini — docId tenant lain -> 404.
    if (!doc || doc.organizationId !== tenant.id) {
      return apiErr('Dokumen tidak ditemukan.', 404);
    }
    // Tolak path traversal: file harus di bawah
    // uploads/perusahaan/<organizationId>/ (normalisasi backslash dulu:
    // dokumen yang dibuat di server Windows menyimpan backslash).
    const normalized = doc.filePath.replace(/\\/g, '/');
    const prefix = `uploads/perusahaan/${tenant.id}/`;
    if (!normalized.startsWith(prefix)) {
      return apiErr('File dokumen tidak ditemukan di server.', 404);
    }
    const abs = perusahaanFilePath(doc.filePath);
    if (!abs) return apiErr('File dokumen tidak ditemukan di server.', 404);
    let buf: Buffer;
    try {
      buf = await readFile(abs);
    } catch {
      return apiErr('File dokumen tidak ditemukan di server.', 404);
    }
    const dot = normalized.lastIndexOf('.');
    const ext = dot >= 0 ? normalized.slice(dot).toLowerCase() : '';
    const mime =
      typeof doc.mimeType === 'string' &&
      (/^application\//.test(doc.mimeType) || /^image\//.test(doc.mimeType))
        ? doc.mimeType
        : (MIME_BY_EXT[ext] ?? 'application/octet-stream');
    // Preview (?preview=1): tampilkan inline di browser (modal preview);
    // tanpa itu: unduh sebagai attachment seperti sebelumnya.
    const preview = new URL(req.url).searchParams.get('preview') === '1';
    return new Response(new Uint8Array(buf), {
      headers: {
        'content-type': mime,
        'content-disposition': preview
          ? 'inline'
          : `attachment; filename="${sanitizeFileName(doc.originalName, `dokumen-${doc.id}${ext}`)}"`,
        'content-length': String(buf.length),
      },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat dokumen.', 500);
  }
}
