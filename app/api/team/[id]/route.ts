import { prisma } from '@/lib/db';
import { requirePermission, getUserPermissions, assertCanGrant, getFreshMemberRoleName } from '@/lib/auth-helpers';
import { syncMemberRoleStores } from '@/lib/tenant/member-identity';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';

export const dynamic = 'force-dynamic';

/** PUT /api/team/:id — ubah role / status anggota */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('TEAM_MANAGE');
    const body = await req.json();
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
      return apiErr('Tidak dapat mengubah akun sendiri.', 409);
    }
    // K-31: role segar dari DB (ctx.role beku di JWT) untuk cek OWNER.
    const freshRole = (await getFreshMemberRoleName(ctx)) ?? ctx.role;
    // Hanya owner yang boleh mengelola sesama owner
    if (membership.role.name === 'OWNER' && freshRole !== 'OWNER' && !ctx.isSuperAdmin) {
      return apiErr('Hanya owner yang dapat mengubah akun owner lain.', 403);
    }

    const data: any = {};
    let newRoleName: string | null = null;
    if (body.role) {
      const role = await prisma.role.findFirst({
        where: { organizationId: ctx.organizationId, name: body.role },
        include: { permissions: { include: { permission: true } } },
      });
      if (!role) return apiErr('Role tidak valid.', 422);
      if (role.name === 'OWNER' && freshRole !== 'OWNER' && !ctx.isSuperAdmin) {
        return apiErr('Hanya owner yang dapat memberikan role owner.', 403);
      }
      // K-31: anti-eskalasi sama seperti jalur admin/users —
      // hanya boleh memberi role dengan permission yang dimiliki.
      const granterKeys = await getUserPermissions(ctx);
      assertCanGrant(granterKeys, role.permissions.map((rp) => rp.permission.key));
      if (membership.role.name === 'OWNER' && role.name !== 'OWNER') {
        const ownerCount = await prisma.membership.count({
          where: { organizationId: ctx.organizationId, role: { name: 'OWNER' }, status: 'ACTIVE' },
        });
        if (ownerCount <= 1) return apiErr('Workspace harus memiliki minimal 1 owner.', 409);
      }
      data.roleId = role.id;
      newRoleName = role.name;
    }
    if (body.status && ['ACTIVE', 'DISABLED'].includes(body.status)) {
      data.status = body.status;
      await prisma.user.update({ where: { id: membership.userId }, data: { status: body.status } });
    }

    const updatedRow = await prisma.membership.update({
      where: { id: membership.id },
      data,
      include: { role: true },
    });
    // Sinkronkan role ke semua penyimpan identitas (master roleReference +
    // legacy membership) — tanpa ini login ulang tetap membawa role lama.
    if (newRoleName) {
      await syncMemberRoleStores({ userId: membership.userId, roleName: newRoleName, tenantId: ctx.organizationId });
    }
    const updatedUser = await prisma.user.findUnique({
      where: { id: updatedRow.userId },
      select: { id: true, name: true, email: true },
    });
    const updated = { ...updatedRow, user: updatedUser ?? null };
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_TEAM_MEMBER',
      module: 'TEAM',
      description: `Mengubah ${membership.user.name} (${JSON.stringify(body)})`,
      ipAddress: getClientIp(req),
    });
    return apiOk(updated);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah anggota.', 500);
  }
}

/** DELETE /api/team/:id — hapus anggota */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('TEAM_MANAGE');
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
    if (membership.userId === ctx.userId) return apiErr('Tidak dapat menghapus akun sendiri.', 409);
    const freshRole = (await getFreshMemberRoleName(ctx)) ?? ctx.role;
    if (membership.role.name === 'OWNER' && freshRole !== 'OWNER' && !ctx.isSuperAdmin) {
      return apiErr('Hanya owner yang dapat menghapus akun owner lain.', 403);
    }
    if (membership.role.name === 'OWNER') {
      const ownerCount = await prisma.membership.count({
        where: { organizationId: ctx.organizationId, role: { name: 'OWNER' }, status: 'ACTIVE' },
      });
      if (ownerCount <= 1) return apiErr('Workspace harus memiliki minimal 1 owner.', 409);
    }
    await prisma.membership.delete({ where: { id: membership.id } });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'REMOVE_TEAM_MEMBER',
      module: 'TEAM',
      description: `Menghapus ${membership.user.name} dari workspace`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus anggota.', 500);
  }
}
