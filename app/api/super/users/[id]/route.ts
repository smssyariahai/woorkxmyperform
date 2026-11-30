// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * PATCH /api/super/users/:id — edit data pengguna (khusus Administrator Pusat).
 * `:id` adalah membershipId (satu baris di halaman /admin/pengguna),
 * mengikuti pola /api/admin/users/:id dan /api/super/memberships/:id/*.
 * Body: { name?, email?, phone?, jobTitle? } — hanya field yang dikirim
 * yang diubah. Status TIDAK bisa diubah lewat sini (pakai tombol
 * aktif/nonaktif yang sudah ada); jadi tidak ada jalur menonaktifkan
 * akun sendiri lewat endpoint ini.
 *
 * Perhatian: name/email/phone adalah field akun User (global) — mengubahnya
 * berlaku untuk akun tersebut di SEMUA kantor, sama seperti reset password.
 * jobTitle adalah field Membership (per kantor ini saja).
 * Email baru harus tetap unik (User.email unik global).
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSuperAdmin(req);
    const membership = await prisma.membership.findUnique({
      where: { id: params.id },
      include: {
        user: true,
        role: { select: { id: true, name: true } },
        organization: { select: { id: true, name: true } },
      },
    });
    if (!membership) return apiErr('Pengguna tidak ditemukan.', 404);

    const body = await req.json();
    const userData: any = {};
    let jobTitleChanged = false;
    let newJobTitle: string | null = null;
    let emailChanged = false;
    const oldEmail = membership.user.email;

    if (body?.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return apiErr('Nama tidak boleh kosong.', 422);
      userData.name = name;
    }
    if (body?.email !== undefined) {
      const email = String(body.email).toLowerCase().trim();
      if (!EMAIL_RE.test(email)) return apiErr('Format email tidak valid.', 422);
      if (email !== membership.user.email) {
        const clash = await prisma.user.findFirst({
          where: { email, NOT: { id: membership.userId } },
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
    if (body?.jobTitle !== undefined) {
      newJobTitle = String(body.jobTitle).trim() || null;
      jobTitleChanged = true;
    }

    if (Object.keys(userData).length === 0 && !jobTitleChanged) {
      return apiErr('Tidak ada perubahan untuk disimpan.', 422);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (Object.keys(userData).length > 0) {
        await tx.user.update({ where: { id: membership.userId }, data: userData });
      }
      if (jobTitleChanged) {
        await tx.membership.update({ where: { id: membership.id }, data: { jobTitle: newJobTitle } });
      }
      return tx.user.findUnique({ where: { id: membership.userId } });
    });

    await audit({
      organizationId: membership.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_USER',
      module: 'USERS',
      description:
        `Administrator Pusat mengedit pengguna ${updated?.name ?? membership.user.name} (${updated?.email ?? membership.user.email})` +
        (emailChanged ? ` — email ${oldEmail} → ${updated?.email}` : '') +
        ` di kantor ${membership.organization.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ id: membership.id });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengedit pengguna.', 500);
  }
}
