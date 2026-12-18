import { apiOk, apiErr } from '@/lib/utils';
import { getUserPermissions, hasPermission, requireAuth, type AuthContext } from '@/lib/auth-helpers';
import { prisma } from '@/lib/db';
import { runWithTenant } from '@/lib/tenant/resolver';
import { getTodayStatus } from '@/lib/attendance/service';
import {
  activeModulesOf,
  effectiveModuleLevel,
  getSubscription,
  getUserModuleLevels,
} from '@/lib/subscription';
import { MODULAR_MODULE_MAP } from '@/lib/modular';
import { getAllModuleMenus } from '@/lib/sidebar-favorites';

export const dynamic = 'force-dynamic';

/**
 * GET /api/mobile/home (Bearer) — agregat layar utama aplikasi native
 * dalam satu panggilan: user ringkas, status absensi hari ini, jumlah
 * pengumuman belum dibaca, tiket saya terbuka, notifikasi belum
 * dibaca, modul aktif. Disaring per permission: bagian yang tidak
 * diizinkan = null/0, TIDAK pernah 403 total.
 *
 * Fase 2 (aditif, klien lama mengabaikan field baru):
 * - allModules: menu "Semua Modul" yang terlihat user ini, dihitung
 *   getAllModuleMenus dengan aturan visibilitas sidebar web yang sama
 *   (paket + level per pengguna + permission halaman).
 * - permissions: permission role user, untuk gating sub-modul/tombol
 *   di aplikasi (Inbox vs CRM, Persetujuan, buat acara kalender).
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    const run = () => buildHome(ctx, req);
    // Query modul harus berjalan dalam tenant context (pola
    // requirePermission): enterWith di requireAuth tidak menembus
    // batas await ke frame handler ini.
    const data = ctx.tenantCode ? await runWithTenant(ctx.tenantCode, run) : await run();
    return apiOk(data);
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[mobile/home]', e);
    return apiErr('Gagal memuat beranda.', 500);
  }
}

async function buildHome(ctx: AuthContext, req: Request) {
  const [canAttendance, canTicket] = await Promise.all([
    hasPermission(ctx, 'ATTENDANCE_VIEW'),
    hasPermission(ctx, 'TIKET_VIEW'),
  ]);

  const [attendance, announcementUnread, myOpenTickets, notificationUnread, subscription, moduleLevels, allModules, permissions, fotoProfil] =
    await Promise.all([
      canAttendance
        ? getTodayStatus(ctx.organizationId, ctx.userId)
            .then((s) => ({
              date: s.date,
              timezone: s.timezone,
              status: s.record?.status ?? null,
              checkInAt: s.record?.checkInAt?.toISOString() ?? null,
              checkOutAt: s.record?.checkOutAt?.toISOString() ?? null,
              canCheckIn: s.canCheckIn,
              canCheckOut: s.canCheckOut,
              isHoliday: s.isHoliday,
              holidayName: s.holidayName,
              isOnLeave: s.isOnLeave,
              shift: s.shift
                ? { id: s.shift.id, name: s.shift.name, startTime: s.shift.startTime, endTime: s.shift.endTime }
                : null,
            }))
            .catch(() => null)
        : Promise.resolve(null),
      // Pengumuman belum dibaca = Notification PENGUMUMAN belum dibaca
      // (publish membuat baris per penerima; /baca menandainya).
      prisma.notification
        .count({
          where: {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            type: 'PENGUMUMAN',
            isRead: false,
          },
        })
        .catch(() => 0),
      canTicket
        ? prisma.ticket
            .count({
              where: {
                organizationId: ctx.organizationId,
                status: { in: ['TERBUKA', 'DIPROSES', 'MENUNGGU_BALASAN'] },
                OR: [{ createdById: ctx.userId }, { assignedToId: ctx.userId }],
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
      prisma.notification
        .count({
          where: { organizationId: ctx.organizationId, userId: ctx.userId, isRead: false },
        })
        .catch(() => 0),
      getSubscription(ctx.organizationId, { tenantCode: ctx.tenantCode }).catch(() => null),
      getUserModuleLevels(ctx.userId, ctx.organizationId).catch(() => ({})),
      // Gagal hitung menu (mis. org legacy tanpa baris tenant master)
      // tidak boleh menjatuhkan beranda: klien jatuh ke daftar modules.
      getAllModuleMenus(ctx).catch(() => null),
      getUserPermissions(ctx)
        .then((perms) => [...perms])
        .catch(() => [] as string[]),
      // Foto profil pengguna (User.avatar; mirror tenant / legacy).
      prisma.user
        .findUnique({ where: { id: ctx.userId }, select: { avatar: true } })
        .then((u) => u?.avatar ?? null)
        .catch(() => null),
    ]);

  void req;
  return {
    user: {
      id: ctx.userId,
      name: ctx.name,
      email: ctx.email,
      role: ctx.role,
      image: fotoProfil,
      organizationId: ctx.organizationId,
      organizationName: ctx.organizationName,
      tenantCode: ctx.tenantCode ?? null,
    },
    attendance,
    announcementUnread,
    myOpenTickets,
    notificationUnread,
    modules: activeModulesOf(subscription).map((key) => ({
      key,
      label: MODULAR_MODULE_MAP.get(key)?.label ?? key,
      level: effectiveModuleLevel(moduleLevels as Record<string, never>, key),
    })),
    allModules,
    permissions,
  };
}
