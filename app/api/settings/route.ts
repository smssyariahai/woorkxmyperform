import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { prisma, legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { requirePermission, requireAuth } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword, verifyPassword } from '@/lib/password';
import { revokeAllSessions } from '@/lib/session-revocation';

export const dynamic = 'force-dynamic';

/** GET /api/settings — profil org + user */
export async function GET() {
  try {
    const ctx = await requireAuth();
    // Organization mirror di tenant client TIDAK punya relasi `subscription`
    // — langganan diambil terpisah lalu ditempel dengan bentuk yang sama
    // (`subscription: {...} | null`).
    const [orgRow, subscription, user, sessions] = await Promise.all([
      prisma.organization.findUnique({ where: { id: ctx.organizationId } }),
      prisma.subscription.findUnique({ where: { organizationId: ctx.organizationId } }),
      prisma.user.findUnique({
        where: { id: ctx.userId },
        select: { id: true, name: true, email: true, phone: true, avatar: true },
      }),
      prisma.session.findMany({
        where: { userId: ctx.userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    const org = orgRow ? { ...orgRow, subscription } : null;
    return apiOk({ org, user, role: ctx.role, sessions });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengaturan.', 500);
  }
}

/** PUT /api/settings — ubah workspace / profil / password */
export async function PUT(req: Request) {
  try {
    const ctx = await requireAuth();
    const body = await req.json();
    const { scope } = body;

    if (scope === 'workspace') {
      await requirePermission('SETTINGS_MANAGE');
      const org = await prisma.organization.update({
        where: { id: ctx.organizationId },
        data: {
          name: body.name?.trim(),
          industry: body.industry || null,
          teamSize: body.teamSize || null,
        },
      });
      await audit({
        organizationId: ctx.organizationId, userId: ctx.userId,
        action: 'UPDATE_SETTINGS', module: 'SETTINGS',
        description: 'Mengubah pengaturan workspace', ipAddress: getClientIp(req),
      });
      return apiOk(org);
    }

    if (scope === 'profile') {
      const user = await prisma.user.update({
        where: { id: ctx.userId },
        data: { name: body.name?.trim(), phone: body.phone?.trim() || null },
        select: { id: true, name: true, email: true, phone: true, avatar: true },
      });
      // Nama/telepon di cermin tenant sudah benar (GET membaca dari sana
      // juga) — sinkronkan best-effort ke penyimpan identitas agar nama di
      // sidebar/sesi ikut berubah. Kegagalan sinkron tidak menggagalkan
      // penyimpanan profil yang sudah berhasil.
      try {
        const [platformUser, legacyUser] = await Promise.all([
          masterPrisma.platformUser.findUnique({ where: { id: ctx.userId } }),
          legacyPrisma.user.findUnique({ where: { id: ctx.userId } }),
        ]);
        if (platformUser && platformUser.name !== body.name?.trim()) {
          await masterPrisma.platformUser.update({ where: { id: platformUser.id }, data: { name: body.name?.trim() } });
        }
        if (legacyUser) {
          await legacyPrisma.user.update({
            where: { id: legacyUser.id },
            data: { name: body.name?.trim(), phone: body.phone?.trim() || null },
          });
        }
      } catch (e) {
        console.error('[settings] sinkron profil ke penyimpan identitas gagal:', (e as any)?.message ?? e);
      }
      return apiOk(user);
    }

    if (scope === 'password') {
      // Password TIDAK ada di User cermin tenant — baca + tulis ke penyimpan
      // identitas. Anggota tenant login lewat master (passwordHash), anggota
      // legacy lewat User.password; verifikasi memakai hash jalur loginnya,
      // lalu kedua penyimpan yang ada diperbarui agar tetap sinkron.
      const [platformUser, legacyUser] = await Promise.all([
        masterPrisma.platformUser.findUnique({ where: { id: ctx.userId } }),
        legacyPrisma.user.findUnique({ where: { id: ctx.userId } }),
      ]);
      const currentHash = platformUser?.passwordHash ?? legacyUser?.password ?? null;
      if (!currentHash) {
        return apiErr('Akun ini belum memiliki password. Gunakan "Lupa password" untuk membuatnya.', 422);
      }
      if (!(await verifyPassword(body.currentPassword ?? '', currentHash))) {
        return apiErr('Password saat ini salah.', 422);
      }
      const pwErr = passwordPolicyError(String(body.newPassword || ''));
      if (pwErr) return apiErr(pwErr, 422);
      const hashed = await hashPassword(body.newPassword);
      if (platformUser) {
        await masterPrisma.platformUser.update({ where: { id: platformUser.id }, data: { passwordHash: hashed } });
      }
      if (legacyUser) {
        await legacyPrisma.user.update({ where: { id: legacyUser.id }, data: { password: hashed } });
      }
      // K-4: ganti password mencabut semua sesi lama (termasuk sesi
      // ini) — pengguna masuk lagi dengan password baru.
      await revokeAllSessions({ userId: ctx.userId, email: ctx.email });
      await audit({
        organizationId: ctx.organizationId, userId: ctx.userId,
        action: 'CHANGE_PASSWORD', module: 'SECURITY',
        description: `${ctx.name} mengubah password`, ipAddress: getClientIp(req),
      });
      return apiOk({ ok: true, reloginRequired: true });
    }

    return apiErr('Scope tidak valid.', 422);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan pengaturan.', 500);
  }
}
