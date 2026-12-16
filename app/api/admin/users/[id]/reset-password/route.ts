import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { prisma, legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword } from '@/lib/password';
import { revokeAllSessions } from '@/lib/session-revocation';

export const dynamic = 'force-dynamic';

/** POST /api/admin/users/:id/reset-password — reset password anggota kantor. Body: { password } */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('USERS_UPDATE', req);
    // Membership TIDAK punya relasi `user` di tenant client — user diambil
    // terpisah lalu digabung (bentuk hasil sama).
    const membershipRow = await prisma.membership.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!membershipRow) return apiErr('Pengguna tidak ditemukan.', 404);
    const memberUser = await prisma.user.findUnique({ where: { id: membershipRow.userId } });
    if (!memberUser) return apiErr('Pengguna tidak ditemukan.', 404);
    const membership = { ...membershipRow, user: memberUser };
    if (membership.user.isSuperAdmin && !ctx.isSuperAdmin) {
      return apiErr('Tidak dapat me-reset password Administrator Pusat.', 403);
    }

    const body = await req.json();
    const password = String(body?.password || '');
    const pwErr = passwordPolicyError(password); if (pwErr) return apiErr(pwErr, 422);

    const hashed = await hashPassword(password);
    // Password TIDAK ada di User cermin tenant — tulis ke penyimpan
    // identitas yang benar. Anggota tenant login lewat master
    // (PlatformUser.passwordHash), anggota legacy lewat User.password;
    // perbarui keduanya bila ada agar reset benar-benar berlaku di jalur
    // login mana pun (pola yang sama dengan resetPasswordAction).
    const legacyUser = await legacyPrisma.user.findUnique({ where: { email: membership.user.email } });
    if (legacyUser) {
      await legacyPrisma.user.update({
        where: { id: legacyUser.id },
        data: { password: hashed },
      });
      await legacyPrisma.session.deleteMany({ where: { userId: legacyUser.id } });
    }
    const platformUser = await masterPrisma.platformUser.findUnique({ where: { email: membership.user.email } });
    if (platformUser) {
      await masterPrisma.platformUser.update({
        where: { id: platformUser.id },
        data: { passwordHash: hashed },
      });
    }
    if (!legacyUser && !platformUser) {
      return apiErr('Akun identitas pengguna tidak ditemukan.', 500);
    }

    // K-4: reset password admin mencabut semua sesi anggota ini.
    await revokeAllSessions({ email: membership.user.email });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'RESET_PASSWORD',
      module: 'USERS',
      description: `Me-reset password ${membership.user.name} (${membership.user.email})`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ id: membership.id });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal me-reset password.', 500);
  }
}
