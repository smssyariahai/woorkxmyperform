// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword } from '@/lib/password';
import { revokeAllSessions } from '@/lib/session-revocation';
import { masterPrisma } from '@/lib/tenant/master';

export const dynamic = 'force-dynamic';

/** POST /api/super/users/:id/reset-password — reset password user. Body: { password } */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requireSuperAdmin(req);
    const user = await prisma.user.findUnique({ where: { id: params.id } });
    if (!user) return apiErr('User tidak ditemukan.', 404);
    const body = await req.json();
    const password = String(body?.password || '');
    const pwErr = passwordPolicyError(password); if (pwErr) return apiErr(pwErr, 422);

    const hashed = await hashPassword(password);
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashed },
    });
    // K-38: passwordHash PlatformUser master ikut diganti — login
    // tenant membaca master, reset legacy saja tidak berpengaruh.
    await masterPrisma.platformUser.updateMany({
      where: { OR: [{ id: user.id }, { email: user.email }] },
      data: { passwordHash: hashed },
    }).catch(() => {});
    // Cabut sesi aktif agar password lama tidak bisa dipakai lagi.
    // K-4/K-38: tokenVersion + passwordHash naik di kedua penyimpan.
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await revokeAllSessions({ userId: user.id, email: user.email });

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'RESET_PASSWORD',
      module: 'USERS',
      description: `Administrator Pusat me-reset password ${user.name} (${user.email})`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ id: user.id });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal me-reset password.', 500);
  }
}
