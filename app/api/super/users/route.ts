// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin, getUserPermissions, assertCanGrant } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { hashPassword } from '@/lib/password';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Normalisasi nomor HP: hanya digit; kosong bila tidak diisi. */
function normalizePhone(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits || null;
}

function validPhone(raw: unknown): boolean {
  const phone = normalizePhone(raw);
  return phone === null || (phone.length >= 8 && phone.length <= 15);
}

/**
 * GET /api/super/users — daftar pengguna SEMUA kantor (khusus Administrator Pusat).
 * Satu baris = satu keanggotaan (user yang terdaftar di 2 kantor muncul 2x).
 * Query: q (nama/email), organizationId, role (nama role), status (membership:
 * ACTIVE/INACTIVE), page, perPage.
 * Catatan: JANGAN samakan dengan GET /api/admin/users — endpoint itu
 * per-kantor (where organizationId = ctx.organizationId) dan tidak diubah.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const organizationId = searchParams.get('organizationId') ?? '';
    const role = searchParams.get('role') ?? '';
    const status = searchParams.get('status') ?? '';
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'));
    const perPage = Math.min(50, Math.max(1, parseInt(searchParams.get('perPage') ?? '20')));

    const where: any = {};
    if (organizationId) where.organizationId = organizationId;
    if (role) where.role = { name: role };
    if (status) where.status = status;
    if (q) {
      where.user = {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
        ],
      };
    }

    const [total, items, organizations, roleNames, roleOpts] = await Promise.all([
      prisma.membership.count({ where }),
      prisma.membership.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true, phone: true, status: true, isSuperAdmin: true, createdAt: true } },
          role: { select: { id: true, name: true } },
          organization: { select: { id: true, name: true } },
        },
        orderBy: { joinedAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.organization.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.role.findMany({ select: { name: true }, distinct: ['name'], orderBy: { name: 'asc' } }),
      // Opsi role per kantor (untuk form tambah pengguna & ubah role).
      // Role bersifat per-organisasi (unique [organizationId, name]).
      prisma.role.findMany({
        select: { id: true, name: true, organizationId: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return apiOk({
      items: items.map((m) => ({
        membershipId: m.id,
        userId: m.user.id,
        name: m.user.name,
        email: m.user.email,
        phone: m.user.phone ?? '',
        /** Status akun global (mengunci login bila INACTIVE). */
        userStatus: m.user.status,
        isSuperAdmin: m.user.isSuperAdmin,
        /** Baris ini adalah akun sendiri (tombol super admin disembunyikan). */
        isSelf: m.user.id === ctx.userId,
        /** Status keanggotaan di kantor ini (yang diubah tombol aktif/nonaktif). */
        status: m.status,
        roleId: m.role.id,
        role: m.role.name,
        organizationId: m.organization.id,
        organization: m.organization.name,
        jobTitle: m.jobTitle ?? '',
        joinedAt: m.joinedAt,
      })),
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
      organizations,
      roles: roleNames.map((r) => r.name),
      roleOptions: roleOpts,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengguna.', 500);
  }
}

/**
 * POST /api/super/users — tambah pengguna ke satu kantor (khusus Administrator Pusat).
 * Body: { name, email, phone?, organizationId, roleId, jobTitle?, password?, status? }
 *
 * Scope data: platform legacy (prisma.organization/membership/user/role dari
 * lib/db) — SAMA seperti GET di atas. Pengguna tenant hasil pendaftaran baru
 * (TenantMembership master + mirror User di DB tenant) TIDAK tercakup
 * endpoint ini; mereka bukan baris di tabel legacy ini.
 *
 * - Email dicek ke akun login legacy (User.email unik global): bila sudah ada
 *   akunnya, akun itu dipakai kembali (TIDAK dibuat akun login duplikat) dan
 *   hanya Membership baru yang dibuat; 409 bila email sudah jadi anggota
 *   kantor yang dipilih. Password yang dikirim dalam kasus ini DIABAIKAN
 *   (password akun lama tidak pernah ditimpa dari sini).
 * - Bila email belum punya akun: password awal WAJIB (min. 8 karakter,
 *   di-hash bcrypt via lib/password). Tidak ada mekanisme "wajib ganti
 *   password saat login pertama" di codebase, jadi password tidak boleh
 *   kosong untuk akun baru.
 * - Role harus milik kantor yang dipilih (role bersifat per-organisasi).
 * - Status keanggotaan: ACTIVE (default) atau INACTIVE.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = await req.json();
    const name = String(body?.name || '').trim();
    const email = String(body?.email || '').toLowerCase().trim();
    const organizationId = String(body?.organizationId || '');
    const roleId = String(body?.roleId || '');
    const jobTitle = body?.jobTitle ? String(body.jobTitle).trim() : null;
    const phone = normalizePhone(body?.phone);
    const status = body?.status ? String(body.status) : 'ACTIVE';

    if (!name || !email || !organizationId || !roleId) {
      return apiErr('Nama, email, perusahaan, dan role wajib diisi.', 422);
    }
    if (!EMAIL_RE.test(email)) return apiErr('Format email tidak valid.', 422);
    if (!validPhone(body?.phone)) return apiErr('Nomor HP harus 8–15 digit angka.', 422);
    if (status !== 'ACTIVE' && status !== 'INACTIVE') return apiErr('Status tidak dikenal.', 422);

    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) return apiErr('Perusahaan tidak ditemukan.', 404);

    // Role harus milik kantor ini + anti-eskalasi (untuk Administrator Pusat
    // getUserPermissions mengembalikan {'*'} sehingga assert lolos — tetap
    // dipanggil sebagai pertahanan berlapis, mengikuti /api/admin/users).
    const role = await prisma.role.findFirst({
      where: { id: roleId, organizationId },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) return apiErr('Role tidak ditemukan di kantor ini.', 404);
    const granterKeys = await getUserPermissions(ctx);
    assertCanGrant(granterKeys, role.permissions.map((rp) => rp.permission.key));

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      const existingMember = await prisma.membership.findFirst({
        where: { userId: existingUser.id, organizationId },
      });
      if (existingMember) return apiErr('Email sudah terdaftar di kantor ini.', 409);
    }

    // Akun baru wajib punya password awal (tidak ada mekanisme paksa ganti
    // password di login pertama). Akun lama yang dipakai kembali: password
    // diabaikan, tidak ditimpa.
    const password = String(body?.password || '').trim();
    if (!existingUser && password.length < 8) {
      return apiErr('Password awal minimal 8 karakter.', 422);
    }

    const { user, membership } = await prisma.$transaction(async (tx) => {
      const u = existingUser
        ? existingUser
        : await tx.user.create({
            data: {
              name,
              email,
              phone,
              password: await hashPassword(password),
              status: 'ACTIVE',
            },
          });
      const m = await tx.membership.create({
        data: {
          userId: u.id,
          organizationId: org.id,
          roleId: role.id,
          jobTitle,
          status,
        },
      });
      return { user: u, membership: m };
    });

    await audit({
      organizationId: org.id,
      userId: ctx.userId,
      action: 'CREATE_USER',
      module: 'USERS',
      description: `Administrator Pusat menambah pengguna ${user.name} (${user.email}) ke kantor ${org.name} sebagai ${role.name}${existingUser ? ' (akun lama dipakai kembali)' : ''}`,
      ipAddress: getClientIp(req),
    });
    return apiOk(
      {
        membershipId: membership.id,
        userId: user.id,
        name: user.name,
        email: user.email,
        role: role.name,
        organization: org.name,
      },
      201
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menambah pengguna.', 500);
  }
}
