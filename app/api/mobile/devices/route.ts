import { apiOk, apiErr } from '@/lib/utils';
import { requireAuth } from '@/lib/auth-helpers';
import { masterPrisma } from '@/lib/tenant/master';

export const dynamic = 'force-dynamic';

/**
 * POST /api/mobile/devices (Bearer) {fcmToken, platform:'android', deviceName?}
 * Register/upsert token FCM perangkat ini, terikat user + tenant aktif.
 * Token yang sama berpindah pengguna (HP berganti akun) diikat ulang.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireAuth();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const fcmToken = String(body.fcmToken ?? '').trim();
    const platform = String(body.platform ?? 'android').trim().toLowerCase();
    if (!fcmToken || fcmToken.length > 4096) return apiErr('Token perangkat tidak sah.', 400);
    if (platform !== 'android' && platform !== 'ios') {
      return apiErr('Platform perangkat tidak didukung.', 400);
    }
    const deviceName =
      typeof body.deviceName === 'string' ? body.deviceName.slice(0, 120) : null;
    await masterPrisma.mobileDeviceToken.upsert({
      where: { fcmToken },
      create: {
        userId: ctx.userId,
        tenantCode: ctx.tenantCode ?? null,
        organizationId: ctx.organizationId,
        fcmToken,
        platform,
        deviceName,
      },
      update: {
        userId: ctx.userId,
        tenantCode: ctx.tenantCode ?? null,
        organizationId: ctx.organizationId,
        platform,
        deviceName,
        lastSeenAt: new Date(),
      },
    });
    return apiOk({ ok: true });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[mobile/devices POST]', e);
    return apiErr('Gagal mendaftarkan perangkat.', 500);
  }
}

/** DELETE /api/mobile/devices (Bearer) {fcmToken} — hapus token ini. */
export async function DELETE(req: Request) {
  try {
    const ctx = await requireAuth();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const fcmToken = String(body.fcmToken ?? '').trim();
    if (!fcmToken) return apiErr('Token perangkat wajib diisi.', 400);
    // Hanya token milik pemanggil yang bisa dihapus.
    await masterPrisma.mobileDeviceToken.deleteMany({
      where: { fcmToken, userId: ctx.userId },
    });
    return apiOk({ ok: true });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[mobile/devices DELETE]', e);
    return apiErr('Gagal menghapus perangkat.', 500);
  }
}
