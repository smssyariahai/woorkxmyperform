// POST /api/absensi/photo — unggah satu foto selfie (multipart) sebelum
// check in/out. Mengembalikan photoId (path relatif `absensi/<file>`) yang
// kemudian disertakan di body JSON check-in/out — rute check-in/out tetap
// JSON (kontrak Daily Workspace tidak berubah). Upload yang berhasil
// dicatat di audit log (ATTENDANCE_UPLOAD_SELFIE, Fase 3).
// GET /api/absensi/photo?path=absensi/<file> — sajikan foto dengan otorisasi:
// pemilik record atau pemegang ATTENDANCE_MANAGE di organisasi yang sama.
// Bukan URL file mentah: file di uploads/ tidak disajikan statis.
import { uploadImageHeaders } from '@/lib/file-serve';
import { NextRequest } from 'next/server';
import { getAuthContext, getUserPermissions, requirePermission } from '@/lib/auth-helpers';
import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import { getClientIp } from '@/lib/audit';
import { writeFile, mkdir, readFile } from 'fs/promises';
import { join, extname } from 'path';
import { existsSync } from 'fs';
import {
  SELFIE_MAX_BYTES,
  SELFIE_UPLOAD_DIR,
  auditSelfieUpload,
  buildSelfieFileName,
  detectSelfieMime,
  parseSelfiePhotoId,
} from '@/lib/attendance/photo';

export const dynamic = 'force-dynamic';

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/**
 * Unggah selfie. Field multipart: photo (File gambar), kind ('in' | 'out').
 * Perlu ATTENDANCE_CHECKIN (izin yang sama dengan check in/out).
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('ATTENDANCE_CHECKIN', req);
    const form = await req.formData().catch(() => null);
    if (!form) return apiErr('Data formulir tidak valid.', 400);
    const kindRaw = form.get('kind');
    const kind = kindRaw === 'out' ? 'out' : kindRaw === 'in' ? 'in' : null;
    if (!kind) return apiErr("Jenis foto harus 'in' (check in) atau 'out' (check out).", 400);
    const file = form.get('photo');
    if (!(file instanceof File) || file.size === 0) {
      return apiErr('Tidak ada file foto yang diunggah.', 422);
    }
    if (file.size > SELFIE_MAX_BYTES) {
      return apiErr('Ukuran foto maksimal 2 MB. Foto dikompres otomatis sebelum diunggah.', 400);
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const detected = detectSelfieMime(buf);
    if (!detected) {
      return apiErr('File bukan gambar JPG, PNG, atau WebP yang valid (header file tidak cocok).', 400);
    }
    const dir = join(process.cwd(), 'uploads', SELFIE_UPLOAD_DIR);
    await mkdir(dir, { recursive: true });
    const stored = buildSelfieFileName(ctx.userId, kind, detected.ext);
    await writeFile(join(dir, stored), buf);
    // Jejak audit upload (Fase 3) — foto belum ditempel ke record mana pun.
    await auditSelfieUpload({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      kind,
      ipAddress: getClientIp(req),
    });
    return apiOk({ photoId: `${SELFIE_UPLOAD_DIR}/${stored}` });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[absensi/photo POST]', e);
    return apiErr('Gagal mengunggah foto selfie.', 500);
  }
}

/** Sajikan satu foto selfie (hanya pemilik record / HRD pengelola absensi). */
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext();
  if (!ctx) return new Response('Unauthorized', { status: 401 });
  const path = new URL(req.url).searchParams.get('path') || '';
  const parsed = parseSelfiePhotoId(path);
  if (!parsed) return new Response('Not found', { status: 404 });
  const record = await prisma.attendanceRecord.findFirst({
    where: {
      organizationId: ctx.organizationId,
      OR: [{ checkInPhotoPath: path }, { checkOutPhotoPath: path }],
    },
    select: { userId: true },
  });
  // Foto yang diunggah tapi belum ditempel ke record mana pun tidak bisa
  // dilihat siapa pun (belum ada pemiliknya).
  if (!record) return new Response('Not found', { status: 404 });
  const perms = await getUserPermissions(ctx);
  const allowed =
    record.userId === ctx.userId || ctx.isSuperAdmin || perms.has('*') || perms.has('ATTENDANCE_MANAGE');
  if (!allowed) return new Response('Not found', { status: 404 });
  const full = join(process.cwd(), 'uploads', SELFIE_UPLOAD_DIR, parsed.fileName);
  if (!existsSync(full)) return new Response('Not found', { status: 404 });
  const buf = await readFile(full);
  const ext = extname(parsed.fileName).toLowerCase();
  return new Response(buf, {
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
      ...uploadImageHeaders(ext),
    },
  });
}
