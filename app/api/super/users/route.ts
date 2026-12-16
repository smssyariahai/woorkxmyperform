// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { legacyPrisma as prisma } from '@/lib/db';
import { requireSuperAdmin } from '@/lib/auth-helpers';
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
 * GET /api/super/users — daftar pengguna yang bisa masuk Administrator Pusat
 * (/admin). Satu baris = satu akun admin (BUKAN keanggotaan kantor).
 * Kriteria: User legacy dengan isSuperAdmin = true, ATAU pemegang peran
 * platform (PlatformRoleAssignment ke Role organizationId null).
 * Pengguna kantor biasa TIDAK ada di sini — mereka dikelola per-kantor
 * (GET /api/admin/users) dan terlihat di detail tenant.
 * Query: q (nama/email), status (akun: ACTIVE/INACTIVE), page, perPage.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const status = searchParams.get('status') ?? '';
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'));
    const perPage = Math.min(50, Math.max(1, parseInt(searchParams.get('perPage') ?? '20')));

    // Kriteria admin: super admin ATAU pemegang peran platform.
    const adminOr: any = {
      OR: [
        { isSuperAdmin: true },
        { platformRoleAssignments: { some: { role: { organizationId: null } } } },
      ],
    };
    const where: any = {};
    if (status) where.status = status;
    if (q) {
      where.AND = [
        adminOr,
        {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
          ],
        },
      ];
    } else {
      Object.assign(where, adminOr);
    }

    const [total, items] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
          isSuperAdmin: true,
          createdAt: true,
          platformRoleAssignments: {
            include: { role: { select: { id: true, name: true, organizationId: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
    ]);

    return apiOk({
      items: items.map((u) => ({
        userId: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone ?? '',
        /** Status akun global (mengunci login bila INACTIVE). */
        userStatus: u.status,
        isSuperAdmin: u.isSuperAdmin,
        /** Peran platform yang dipegang (hanya role organizationId null). */
        platformRoles: u.platformRoleAssignments
          .filter((a) => a.role.organizationId === null)
          .map((a) => a.role.name),
        /** ID role platform yang dipegang (untuk edit dari /admin/pengguna). */
        platformRoleIds: u.platformRoleAssignments
          .filter((a) => a.role.organizationId === null)
          .map((a) => a.role.id),
        /** Baris ini adalah akun sendiri (tombol super admin disembunyikan). */
        isSelf: u.email.toLowerCase() === (ctx.email ?? '').toLowerCase(),
        createdAt: u.createdAt,
      })),
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengguna.', 500);
  }
}

/**
 * POST /api/super/users — tambah Administrator Pusat (khusus Administrator Pusat).
 * Body: { name, email, phone?, password?, status? }
 *
 * Scope data: platform legacy (User dari lib/db). Pengguna tenant hasil
 * pendaftaran baru (TenantMembership master + mirror User di DB tenant)
 * TIDAK tercakup endpoint ini; mereka bukan baris di tabel legacy ini.
 *
 * - Email dicek ke akun login legacy (User.email unik global): bila sudah ada
 *   akunnya, akun itu DIPROMOSIKAN menjadi Administrator Pusat
 *   (isSuperAdmin = true; nama/HP diperbarui bila dikirim) dan sesi aktifnya
 *   dicabut (harus login ulang lewat /admin). Password yang dikirim dalam
 *   kasus ini DIABAIKAN (password akun lama tidak pernah ditimpa dari sini).
 * - Bila email belum punya akun: password awal WAJIB (min. 8 karakter,
 *   di-hash bcrypt via lib/password). Tidak ada mekanisme "wajib ganti
 *   password saat login pertama" di codebase, jadi password tidak boleh
 *   kosong untuk akun baru.
 * - Status akun: ACTIVE (default) atau INACTIVE.
 * - Pintu login legacy mengharuskan keanggotaan kantor AKTIF (lihat
 *   lib/auth.ts): akun tanpa keanggotaan tidak bisa login walau sudah
 *   Super Admin. Karena itu, akun yang belum punya keanggotaan aktif
 *   otomatis dijadikan anggota kantor WOORK.ID (role Karyawan — peran staf
 *   biasa, tanpa hak admin kantor) dalam transaksi yang sama, supaya akun
 *   yang dibuat di sini langsung bisa login lewat /admin.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = await req.json();
    const name = String(body?.name || '').trim();
    const email = String(body?.email || '').toLowerCase().trim();
    const phone = normalizePhone(body?.phone);
    const status = body?.status ? String(body.status) : 'ACTIVE';

    if (!name || !email) {
      return apiErr('Nama dan email wajib diisi.', 422);
    }
    if (!EMAIL_RE.test(email)) return apiErr('Format email tidak valid.', 422);
    if (!validPhone(body?.phone)) return apiErr('Nomor HP harus 8–15 digit angka.', 422);
    if (status !== 'ACTIVE' && status !== 'INACTIVE') return apiErr('Status tidak dikenal.', 422);

    const existingUser = await prisma.user.findUnique({ where: { email } });

    // Akun baru wajib punya password awal (tidak ada mekanisme paksa ganti
    // password di login pertama). Akun lama yang dipromosikan: password
    // diabaikan, tidak ditimpa.
    const password = String(body?.password || '').trim();
    if (!existingUser && passwordPolicyError(password)) {
      return apiErr(passwordPolicyError(password) ?? 'Password awal tidak valid.', 422);
    }

    // Keanggotaan WOORK.ID (role Karyawan) untuk akun yang belum punya
    // keanggotaan aktif — syarat login lewat pintu legacy. Dicari dulu di
    // luar transaksi supaya kegagalan di sini membatalkan pembuatan akun.
    const needsMembership =
      !existingUser ||
      !(await prisma.membership.findFirst({
        where: { userId: existingUser.id, status: 'ACTIVE' },
        select: { id: true },
      }));
    let woorkOrgId: string | null = null;
    let karyawanRoleId: string | null = null;
    if (needsMembership) {
      const org = await prisma.organization.findUnique({
        where: { slug: 'woork-demo' },
        select: { id: true },
      });
      const karyawanRole = org
        ? await prisma.role.findFirst({
            where: { organizationId: org.id, name: 'Karyawan' },
            select: { id: true },
          })
        : null;
      if (!org || !karyawanRole) {
        return apiErr(
          'Kantor WOORK.ID / role Karyawan tidak ditemukan — tidak dapat membuat akun administrator.',
          500
        );
      }
      woorkOrgId = org.id;
      karyawanRoleId = karyawanRole.id;
    }

    const user = await prisma.$transaction(async (tx) => {
      let u;
      if (existingUser) {
        u = await tx.user.update({
          where: { id: existingUser.id },
          data: { name, phone, isSuperAdmin: true, status },
        });
        // Cabut sesi aktif agar promosi langsung berlaku.
        await tx.session.deleteMany({ where: { userId: existingUser.id } });
      } else {
        u = await tx.user.create({
          data: {
            name,
            email,
            phone,
            password: await hashPassword(password),
            status,
            isSuperAdmin: true,
          },
        });
      }
      if (needsMembership && woorkOrgId && karyawanRoleId) {
        await tx.membership.create({
          data: {
            userId: u.id,
            organizationId: woorkOrgId,
            roleId: karyawanRoleId,
            status: 'ACTIVE',
          },
        });
      }
      return u;
    });

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: existingUser ? 'GRANT_SUPERADMIN' : 'CREATE_USER',
      module: 'USERS',
      description: existingUser
        ? `Administrator Pusat mempromosikan pengguna ${user.name} (${user.email}) menjadi Administrator Pusat`
        : `Administrator Pusat menambah Administrator Pusat ${user.name} (${user.email})`,
      ipAddress: getClientIp(req),
    });
    return apiOk(
      {
        userId: user.id,
        name: user.name,
        email: user.email,
        isSuperAdmin: true,
      },
      201
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menambah pengguna.', 500);
  }
}
