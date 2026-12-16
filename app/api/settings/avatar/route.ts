import { NextRequest } from 'next/server';
import { getAuthContext } from '@/lib/auth-helpers';
import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import { writeFile, mkdir, unlink } from 'fs/promises';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { sniffRasterImageExt } from '@/lib/file-serve';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 2 * 1024 * 1024; // 2MB
// K-2: SVG DITOLAK (stored XSS) — avatar hanya gambar raster, dan
// ekstensi tersimpan ditentukan dari magic bytes isi file, bukan nama
// kiriman client.
const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp'];
const ALLOWED_EXT = ['.png', '.jpg', '.jpeg', '.webp'];

/** Foto hasil upload disimpan sebagai URL rute penyaji; foto Google tetap URL eksternal. */
function isUploadedAvatar(avatar: string | null | undefined): avatar is string {
  return !!avatar && avatar.startsWith('/api/users/avatar');
}

async function removeUploadedFile(avatar: string | null | undefined) {
  if (!isUploadedAvatar(avatar)) return;
  const file = avatar.split('?')[0].split('/').pop();
  if (!file) return;
  await unlink(join(process.cwd(), 'uploads', 'avatars', file)).catch(() => {});
}

/**
 * Upload foto profil pribadi. Field multipart: avatar.
 * Siapa pun yang login boleh mengganti fotonya sendiri.
 */
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Unauthorized', 401);
  try {
    const form = await req.formData();
    const file = form.get('avatar');
    if (!(file instanceof File) || file.size === 0) {
      return apiErr('Tidak ada file gambar yang diunggah.', 422);
    }
    if (!ALLOWED_MIME.includes(file.type)) {
      return apiErr('Format gambar harus PNG, JPG, atau WEBP. SVG tidak diterima.', 400);
    }
    if (file.size > MAX_BYTES) {
      return apiErr('Ukuran gambar maksimal 2MB.', 400);
    }
    const nameExt = extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.includes(nameExt)) {
      return apiErr('Ekstensi gambar tidak didukung. SVG tidak diterima.', 400);
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const ext = sniffRasterImageExt(buf);
    if (!ext) {
      return apiErr('Isi file bukan gambar PNG, JPG, atau WEBP yang valid.', 400);
    }
    const dir = join(process.cwd(), 'uploads', 'avatars');
    await mkdir(dir, { recursive: true });
    const stored = `${ctx.userId}-avatar-${randomUUID().slice(0, 8)}${ext}`;
    await writeFile(join(dir, stored), buf);

    const user = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { avatar: true },
    });
    await removeUploadedFile(user?.avatar);

    // `v=` membatalkan cache browser setelah foto diganti.
    const avatar = `/api/users/avatar?userId=${ctx.userId}&v=${Date.now()}`;
    await prisma.user.update({ where: { id: ctx.userId }, data: { avatar } });
    return apiOk({ avatar });
  } catch (e: any) {
    return apiErr(e.message || 'Gagal mengunggah foto.', 400);
  }
}

/** Hapus foto profil (kembali ke huruf awal). */
export async function DELETE() {
  const ctx = await getAuthContext();
  if (!ctx) return apiErr('Unauthorized', 401);
  const user = await prisma.user.findUnique({
    where: { id: ctx.userId },
    select: { avatar: true },
  });
  await removeUploadedFile(user?.avatar);
  await prisma.user.update({ where: { id: ctx.userId }, data: { avatar: null } });
  return apiOk({ removed: true });
}
