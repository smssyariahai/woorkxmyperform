// Website Builder 2.0 (Fase 1, Langkah 6) — media library tenant.
//
// GET  /api/website/media — daftar file media tenant (terbaru dulu).
// POST /api/website/media — upload satu file (multipart `file`,
//        opsional `altText`). Validasi pola E-ARSIP: maks 10 MB +
//        magic bytes; storage lokal uploads/website/<orgId>/.
//        Kuota agregat per tenant: 500 MB (ASUMSI Fase 1).
import { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { resolveWebsiteClient } from '@/lib/website/server';
import {
  validateWebsiteMediaFile,
  saveWebsiteMediaFile,
  WEBSITE_MEDIA_TOTAL_CAP_BYTES,
} from '@/lib/website/media';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission('WEBSITE_VIEW', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    const client = await resolveWebsiteClient(ctx);
    const rows = await client.websiteMedia.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const totalBytes = await client.websiteMedia
      .aggregate({ where: { organizationId: ctx.organizationId }, _sum: { fileSize: true } })
      .then((r: { _sum: { fileSize: number | null } }) => r._sum.fileSize ?? 0);
    return apiOk({
      items: rows.map((m: Record<string, unknown>) => ({
        id: m.id,
        filePath: m.filePath,
        originalFilename: m.originalFilename,
        mimeType: m.mimeType,
        fileSize: m.fileSize,
        altText: m.altText,
        createdAt: m.createdAt,
      })),
      quota: { usedBytes: totalBytes, capBytes: WEBSITE_MEDIA_TOTAL_CAP_BYTES },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat media.', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('WEBSITE_MANAGE', req);
    if (!ctx.tenantCode) return apiErr('Website Builder hanya tersedia lewat pintu kantor (/login).', 403);
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return apiErr('Body harus multipart/form-data.', 400);
    }
    const file = form.get('file');
    if (!(file instanceof File)) return apiErr('Field file wajib diisi.', 400);
    const altText = form.get('altText');
    const buffer = Buffer.from(await file.arrayBuffer());
    const check = validateWebsiteMediaFile(file, buffer);
    if (check.error) return apiErr(check.error, 400);

    const client = await resolveWebsiteClient(ctx);
    const total = await client.websiteMedia
      .aggregate({ where: { organizationId: ctx.organizationId }, _sum: { fileSize: true } })
      .then((r: { _sum: { fileSize: number | null } }) => r._sum.fileSize ?? 0);
    if (total + buffer.length > WEBSITE_MEDIA_TOTAL_CAP_BYTES) {
      return apiErr('Kuota media tenant (500 MB) sudah penuh. Hapus file lama dulu.', 413);
    }

    const mediaId = randomUUID();
    const filePath = await saveWebsiteMediaFile(ctx.organizationId, mediaId, buffer, check.ext!);
    const row = await client.websiteMedia.create({
      data: {
        id: mediaId,
        organizationId: ctx.organizationId,
        filePath,
        originalFilename: file.name,
        mimeType: check.mime!,
        fileSize: buffer.length,
        altText: typeof altText === 'string' && altText.trim() ? altText.trim().slice(0, 200) : null,
        createdById: ctx.userId,
      },
    });
    const org = await client.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { subdomain: true },
    });
    const fileName = filePath.split('/').pop()!;
    return apiOk(
      {
        id: row.id,
        filePath: row.filePath,
        originalFilename: row.originalFilename,
        mimeType: row.mimeType,
        fileSize: row.fileSize,
        altText: row.altText,
        url: org?.subdomain ? `/api/o/${encodeURIComponent(org.subdomain)}/media/${fileName}` : null,
      },
      201,
    );
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengunggah media.', 500);
  }
}
