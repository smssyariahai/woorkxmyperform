// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * PATCH /api/super/users/:id — edit data akun admin (khusus Administrator Pusat).
 * `:id` adalah userId (satu baris di halaman /admin/pengguna).
 * Body: { name?, email?, phone? } — hanya field yang dikirim yang diubah.
 * Status TIDAK bisa diubah lewat sini; jadi tidak ada jalur menonaktifkan
 * akun sendiri lewat endpoint ini.
 *
 * Perhatian: name/email/phone adalah field akun User (global) — mengubahnya
 * berlaku untuk akun tersebut di SEMUA kantor, sama seperti reset password.
 * Email baru harus tetap unik (User.email unik global).
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSuperAdmin(req);
    const user = await prisma.user.findUnique({ where: { id: params.id } });
    if (!user) return apiErr('Pengguna tidak ditemukan.', 404);

    const body = await req.json();
    const userData: any = {};
    let emailChanged = false;
    const oldEmail = user.email;

    if (body?.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return apiErr('Nama tidak boleh kosong.', 422);
      userData.name = name;
    }
    if (body?.email !== undefined) {
      const email = String(body.email).toLowerCase().trim();
      if (!EMAIL_RE.test(email)) return apiErr('Format email tidak valid.', 422);
      if (email !== user.email) {
        const clash = await prisma.user.findFirst({
          where: { email, NOT: { id: user.id } },
          select: { id: true },
        });
        if (clash) return apiErr('Email sudah dipakai pengguna lain.', 409);
        userData.email = email;
        emailChanged = true;
      }
    }
    if (body?.phone !== undefined) {
      const digits = String(body.phone).replace(/\D/g, '');
      if (digits && (digits.length < 8 || digits.length > 15)) {
        return apiErr('Nomor HP harus 8–15 digit angka.', 422);
      }
      userData.phone = digits || null;
    }

    if (Object.keys(userData).length === 0) {
      return apiErr('Tidak ada perubahan untuk disimpan.', 422);
    }

    const updated = await prisma.user.update({ where: { id: user.id }, data: userData });

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_USER',
      module: 'USERS',
      description:
        `Administrator Pusat mengedit Administrator Pusat ${updated.name} (${updated.email})` +
        (emailChanged ? ` — email ${oldEmail} → ${updated.email}` : ''),
      ipAddress: getClientIp(req),
    });
    return apiOk({ id: updated.id });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengedit pengguna.', 500);
  }
}
