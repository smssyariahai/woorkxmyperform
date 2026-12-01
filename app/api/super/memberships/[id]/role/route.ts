// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin, getUserPermissions, assertCanGrant } from '@/lib/auth-helpers';
import { syncMemberRoleStores } from '@/lib/tenant/member-identity';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';

export const dynamic = 'force-dynamic';

/**
 * POST /api/super/memberships/:id/role — ubah role keanggotaan pengguna di
 * satu kantor (khusus Administrator Pusat). Cerminan
 * POST /api/admin/users/:id/role, tanpa batasan kantor (endpoint per-kantor
 * tidak bisa dipakai lintas kantor). Body: { roleId }.
 *
 * - Role harus milik kantor keanggotaan ini (role bersifat per-organisasi).
 * - Admin TIDAK BOLEH mengubah role dirinya sendiri (cegah lockout /
 *   eskalasi mandiri) — 409. Baris akun sendiri juga disembunyikan di UI.
 * - Tidak boleh menurunkan OWNER terakhir yang aktif di kantor itu — 409.
 * - Anti-eskalasi via assertCanGrant (untuk Administrator Pusat
 *   getUserPermissions mengembalikan {'*'} sehingga lolos — tetap dipanggil
 *   sebagai pertahanan berlapis, mengikuti rute per-kantor).
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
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
    const roleId = String(body?.roleId || '');
    if (!roleId) return apiErr('roleId wajib diisi.', 422);

    const role = await prisma.role.findFirst({
      where: { id: roleId, organizationId: membership.organizationId },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) return apiErr('Role tidak ditemukan di kantor ini.', 404);

    const granterKeys = await getUserPermissions(ctx);
    assertCanGrant(granterKeys, role.permissions.map((rp) => rp.permission.key));

    if (membership.userId === ctx.userId) {
      return apiErr('Anda tidak dapat mengubah role akun sendiri.', 409);
    }
    if (role.id === membership.roleId) {
      return apiErr('Role sudah sama dengan role saat ini.', 409);
    }

    // Jangan turunkan OWNER terakhir yang aktif di kantor ini.
    if (membership.role.name === 'OWNER' && role.name !== 'OWNER') {
      const otherOwners = await prisma.membership.count({
        where: {
          organizationId: membership.organizationId,
          status: 'ACTIVE',
          role: { name: 'OWNER' },
          NOT: { id: membership.id },
        },
      });
      if (otherOwners === 0) {
        return apiErr('Tidak dapat menurunkan OWNER terakhir di kantor ini.', 409);
      }
    }

    await prisma.membership.update({ where: { id: membership.id }, data: { roleId: role.id } });

    // Sinkronkan role ke semua penyimpan identitas (master roleReference +
    // cermin tenant) — rute ini hanya menulis legacy; tanpa sinkron, login
    // jalur tenant + permission konteks tenant tetap membawa role lama.
    await syncMemberRoleStores({ userId: membership.userId, roleName: role.name, legacyOrganizationId: membership.organizationId });

    await audit({
      organizationId: membership.organizationId,
      userId: ctx.userId,
      action: 'ASSIGN_ROLE',
      module: 'USERS',
      description: `Administrator Pusat mengubah role ${membership.user.name} (${membership.user.email}) di kantor ${membership.organization.name}: ${membership.role.name} → ${role.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ id: membership.id, role: role.name });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah role.', 500);
  }
}
