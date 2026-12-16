import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { prisma, legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword } from '@/lib/password';
import { revokeAllSessions } from '@/lib/session-revocation';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const resetSchema = z.object({
  newPassword: z.string().max(100).refine((v) => !passwordPolicyError(v), (v) => ({ message: passwordPolicyError(v) ?? 'Password tidak valid.' })),
});

/** POST /api/team/:id/reset-password — admin mereset password anggota */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('TEAM_MANAGE');
    const body = await req.json();
    const parsed = resetSchema.safeParse(body);
    if (!parsed.success) {
      return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);
    }

    // Membership TIDAK punya relasi `user` di tenant client — user diambil
    // terpisah lalu digabung (bentuk hasil sama).
    const membershipRow = await prisma.membership.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: { role: true },
    });
    if (!membershipRow) return apiErr('Anggota tidak ditemukan.', 404);
    const memberUser = await prisma.user.findUnique({ where: { id: membershipRow.userId } });
    if (!memberUser) return apiErr('Anggota tidak ditemukan.', 404);
    const membership = { ...membershipRow, user: memberUser };
    if (membership.userId === ctx.userId) {
      return apiErr('Gunakan halaman Profil untuk mengubah password sendiri.', 409);
    }
    if (membership.role.name === 'OWNER' && ctx.role !== 'OWNER') {
      return apiErr('Hanya owner yang dapat mereset password owner lain.', 403);
    }

    const hashed = await hashPassword(parsed.data.newPassword);
    // Password TIDAK ada di User cermin tenant — tulis ke penyimpan
    // identitas yang benar (legacy dan/atau master, mana pun yang ada),
    // agar reset benar-benar berlaku di jalur login anggota tersebut.
    const legacyUser = await legacyPrisma.user.findUnique({ where: { email: membership.user.email } });
    if (legacyUser) {
      await legacyPrisma.user.update({
        where: { id: legacyUser.id },
        data: { password: hashed },
      });
    }
    const platformUser = await masterPrisma.platformUser.findUnique({ where: { email: membership.user.email } });
    if (platformUser) {
      await masterPrisma.platformUser.update({
        where: { id: platformUser.id },
        data: { passwordHash: hashed },
      });
    }
    if (!legacyUser && !platformUser) {
      return apiErr('Akun identitas anggota tidak ditemukan.', 500);
    }

    // K-4: reset password admin mencabut semua sesi anggota ini.
    await revokeAllSessions({ email: membership.user.email });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'RESET_PASSWORD',
      module: 'TEAM',
      description: `Mereset password ${membership.user.name} (${membership.user.email})`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ ok: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mereset password.', 500);
  }
}
