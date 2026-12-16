import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { prisma, legacyPrisma } from '@/lib/db';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { createTenantMember } from '@/lib/tenant/member-identity';
import { requirePermission, getUserPermissions, assertCanGrant } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword } from '@/lib/password';
import { z } from 'zod';
import { checkUserQuota } from '@/lib/subscription';

export const dynamic = 'force-dynamic';

const createUserSchema = z.object({
  name: z.string().min(3, 'Nama minimal 3 karakter').max(100),
  email: z.string().email('Format email tidak valid'),
  password: z.string().max(100).refine((v) => !passwordPolicyError(v), (v) => ({ message: passwordPolicyError(v) ?? 'Password tidak valid.' })),
  role: z.enum(['ADMIN', 'SUPERVISOR', 'AGENT', 'VIEWER']),
});

/** POST /api/team/create — buat akun anggota langsung (tanpa undangan) */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('TEAM_MANAGE');
    // Kuota karyawan langganan (Sistem Modular menggantikan batas trial).
    await checkUserQuota(ctx.organizationId);
    const body = await req.json();
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);
    }

    const email = parsed.data.email.toLowerCase().trim();
    const role = await prisma.role.findFirst({
      where: { organizationId: ctx.organizationId, name: parsed.data.role },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) return apiErr('Role tidak valid.', 422);
    // K-31: anti-eskalasi — tidak boleh membuat akun berpermission
    // melebihi yang dimiliki pembuat.
    assertCanGrant(await getUserPermissions(ctx), role.permissions.map((rp) => rp.permission.key));

    // Pembuatan identitas mengikuti konteks pemanggil — JANGAN lewat proxy
    // `prisma`: dalam konteks tenant, proxy menulis ke database tenant yang
    // User-nya TIDAK punya field password ("Unknown argument `password`").
    // - Pemanggil tenant: identitas modern (PlatformUser + TenantMembership
    //   di master, cermin User + Membership di database tenant, jangkar User
    //   legacy) — lihat lib/tenant/member-identity.ts.
    // - Pemanggil legacy (tanpa tenant): perilaku lama, eksplisit legacyPrisma.
    const passwordHash = await hashPassword(parsed.data.password);
    let user: { id: string; name: string; email: string };
    let membership: any;
    if (ctx.tenantCode) {
      const existingMirror = await prisma.user.findUnique({ where: { email } });
      if (existingMirror) {
        const existing = await prisma.membership.findFirst({
          where: { userId: existingMirror.id, organizationId: ctx.organizationId },
        });
        if (existing) return apiErr('Email sudah menjadi anggota workspace.', 409);
      }
      const created = await createTenantMember({
        tenantClient: await getTenantClientForCode(ctx.tenantCode),
        tenantId: ctx.organizationId,
        name: parsed.data.name.trim(),
        email,
        username: null,
        phone: null,
        passwordHash,
        roleId: role.id,
        roleName: role.name,
        departmentId: null,
        jobTitle: null,
      });
      user = created.user;
      membership = created.membership;
    } else {
      let legacyUser = await legacyPrisma.user.findUnique({ where: { email } });
      if (legacyUser) {
        const existing = await legacyPrisma.membership.findFirst({
          where: { userId: legacyUser.id, organizationId: ctx.organizationId },
        });
        if (existing) return apiErr('Email sudah menjadi anggota workspace.', 409);
      } else {
        legacyUser = await legacyPrisma.user.create({
          data: {
            name: parsed.data.name.trim(),
            email,
            password: passwordHash,
            emailVerified: new Date(),
          },
        });
      }
      user = legacyUser;
      membership = await legacyPrisma.membership.create({
        data: {
          userId: legacyUser.id,
          organizationId: ctx.organizationId,
          roleId: role.id,
          status: 'ACTIVE',
        },
      });
    }

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_USER',
      module: 'TEAM',
      description: `Membuat akun ${email} sebagai ${role.name}`,
      ipAddress: getClientIp(req),
    });
    // Membership TIDAK punya relasi `user`/`role` di tenant client — bentuk
    // respons sama seperti include lama (Lapisan F).
    return apiOk(
      {
        ...membership,
        user: { id: user.id, name: user.name, email: user.email },
        role: { name: role.name },
      },
      201
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat akun.', 500);
  }
}
