import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/auth-helpers';
import { legacyPrisma } from '@/lib/db';
import { getTenantClientForCode, runWithTenant } from '@/lib/tenant/resolver';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { writeFile, mkdir, unlink } from 'fs/promises';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { sniffRasterImageExt } from '@/lib/file-serve';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 2 * 1024 * 1024; // 2MB
// K-2: SVG DITOLAK (stored XSS) — logo/cover hanya gambar raster, dan
// ekstensi tersimpan ditentukan dari magic bytes isi file, bukan nama
// kiriman client. Logo SVG lama yang sudah tersimpan tetap disajikan
// aman lewat CSP sandbox (lib/file-serve.ts).
const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp'];
const ALLOWED_EXT = ['.png', '.jpg', '.jpeg', '.webp'];

/**
 * Client pemilik Organization: sesi tenant → client DB tenant itu
 * (Organization mirror di sana punya logoPath/coverPath); selain itu
 * tetap legacy. `any` disengaja — legacy PrismaClient dan tenant client
 * punya delegate yang sama bentuknya tapi tipenya beda (pola yang sama
 * seperti `client: any` di lib/office-lookup.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolveOrgClient(ctx: { tenantCode?: string }): Promise<any> {
  if (ctx.tenantCode) return getTenantClientForCode(ctx.tenantCode);
  return legacyPrisma;
}

/**
 * Audit ke DB yang benar: audit() memakai proxy `prisma` yang merutekan
 * lewat tenant context — bungkus dengan runWithTenant agar baris
 * AuditLog tercatat di DB tenant, bukan legacy (pola yang sama dipakai
 * requirePermission untuk audit di assertPermission).
 */
async function auditBranding(
  ctx: { tenantCode?: string; organizationId: string; userId: string },
  req: NextRequest,
  description: string,
): Promise<void> {
  const entry = {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: 'UPDATE_OFFICE_BRANDING',
    module: 'OFFICES',
    description,
    ipAddress: getClientIp(req),
  };
  if (ctx.tenantCode) await runWithTenant(ctx.tenantCode, () => audit(entry));
  else await audit(entry);
}

async function saveImage(file: File, orgId: string, kind: 'logo' | 'cover'): Promise<string> {
  if (!ALLOWED_MIME.includes(file.type)) {
    throw new Error('Format gambar harus PNG, JPG, atau WEBP. SVG tidak diterima.');
  }
  if (file.size > MAX_BYTES) {
    throw new Error('Ukuran gambar maksimal 2MB.');
  }
  const nameExt = extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.includes(nameExt)) {
    throw new Error('Ekstensi gambar tidak didukung. SVG tidak diterima.');
  }
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = sniffRasterImageExt(buf);
  if (!ext) {
    throw new Error('Isi file bukan gambar PNG, JPG, atau WEBP yang valid.');
  }
  const dir = join(process.cwd(), 'uploads', 'offices');
  await mkdir(dir, { recursive: true });
  const stored = `${orgId}-${kind}-${randomUUID().slice(0, 8)}${ext}`;
  await writeFile(join(dir, stored), buf);
  return stored;
}

/**
 * Upload logo / cover kantor. Butuh SETTINGS_MANAGE (Admin Kantor, IT Support).
 * Field multipart: logo?, cover?
 */
export async function POST(req: NextRequest) {
  const ctx = await requirePermission('SETTINGS_MANAGE', req);
  try {
    const form = await req.formData();
    const logo = form.get('logo');
    const cover = form.get('cover');
    if (!(logo instanceof File) && !(cover instanceof File)) {
      return apiErr('Tidak ada file gambar yang diunggah.', 422);
    }

    const client = await resolveOrgClient(ctx);
    const org = await client.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { id: true, logoPath: true, coverPath: true },
    });
    if (!org) return apiErr('Kantor tidak ditemukan.', 404);

    const data: { logoPath?: string; coverPath?: string } = {};
    const dir = join(process.cwd(), 'uploads', 'offices');

    if (logo instanceof File && logo.size > 0) {
      const stored = await saveImage(logo, org.id, 'logo');
      if (org.logoPath && existsSync(join(dir, org.logoPath))) {
        await unlink(join(dir, org.logoPath)).catch(() => {});
      }
      data.logoPath = stored;
    }
    if (cover instanceof File && cover.size > 0) {
      const stored = await saveImage(cover, org.id, 'cover');
      if (org.coverPath && existsSync(join(dir, org.coverPath))) {
        await unlink(join(dir, org.coverPath)).catch(() => {});
      }
      data.coverPath = stored;
    }

    // File ada tapi kosong (size 0) → tidak ada yang disimpan; jangan
    // lanjut ke update dengan data kosong (Prisma menolak data: {}).
    if (Object.keys(data).length === 0) {
      return apiErr('File gambar kosong atau tidak valid.', 422);
    }

    await client.organization.update({ where: { id: org.id }, data });
    await auditBranding(
      ctx,
      req,
      `Memperbarui identitas visual kantor (${Object.keys(data).join(', ')})`,
    );
    return apiOk({ ...data });
  } catch (e: any) {
    // requirePermission melempar 403 sendiri; error lain jadi 400
    if (e.message === 'FORBIDDEN') throw e;
    return apiErr(e.message || 'Gagal mengunggah gambar.', 400);
  }
}

/** Hapus logo / cover. Body: { kind: 'logo' | 'cover' } */
export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('SETTINGS_MANAGE', req);
  try {
    const body = await req.json().catch(() => ({}));
    const kind = body?.kind === 'cover' ? 'cover' : 'logo';
    const field = kind === 'cover' ? 'coverPath' : 'logoPath';

    const client = await resolveOrgClient(ctx);
    const org = await client.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { id: true, logoPath: true, coverPath: true },
    });
    if (!org) return apiErr('Kantor tidak ditemukan.', 404);

    const old = org[field];
    if (old) {
      await unlink(join(process.cwd(), 'uploads', 'offices', old)).catch(() => {});
    }
    await client.organization.update({ where: { id: org.id }, data: { [field]: null } });
    await auditBranding(ctx, req, `Menghapus ${kind} kantor`);
    return apiOk({ removed: kind });
  } catch (e: any) {
    // requirePermission melempar 403 sendiri (di luar try); error lain jadi 400
    if (e.message === 'FORBIDDEN') throw e;
    return apiErr(e.message || 'Gagal menghapus gambar.', 400);
  }
}
