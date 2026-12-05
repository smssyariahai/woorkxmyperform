import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import {
  getTenantOrgFields,
  hasOrgFilter,
  isValidProfileStatus,
  isValidVerificationStatus,
  matchesOrgFilter,
  type OrgFilter,
  type TenantOrgFields,
} from '@/lib/super/tenant-org-filters';
import { countTenantUsers } from '@/lib/super/tenant-user-count';

export const dynamic = 'force-dynamic';

/**
 * GET /api/super/tenants — daftar tenant dari master DB + status database
 * + job provisioning terakhir + langganan + PIC. secretReference TIDAK
 * PERNAH dikembalikan.
 *
 * Query params (semua opsional):
 * - q: search server-side (companyName, companySlug, tenantCode, nama
 *   database, nama PIC, email PIC). PIC tinggal di TenantRegistration —
 *   diambil lewat SATU query TenantRegistration (tanpa N+1).
 * - legalEntityType: bentuk badan usaha (PT/CV/Koperasi/Yayasan/Firma/
 *   Perseorangan/Lainnya).
 * - businessType: UMKM | BADAN_USAHA.
 * - userTierId, storageTierId: id tier dari katalog paket
 *   (GET /api/public/pricing) — TIDAK di-hardcode di sini.
 * - module: satu kunci modul berbayar (cocok dengan array moduleKeys
 *   Subscription — has).
 * - lifecycleStatus: TRIAL/AKTIF/MENUNGGAK/DITANGGUHKAN/NONAKTIF/DIHAPUS.
 * - tenantStatus, databaseStatus: status tenant / database.
 * - industry: kode industri (Organization.industry di DB tenant).
 * - verificationStatus: BELUM_DIAJUKAN | MENUNGGU_VERIFIKASI |
 *   TERVERIFIKASI | PERLU_PERBAIKAN | DITOLAK (Organization.
 *   verificationStatus di DB tenant).
 * - profileStatus: BELUM_LENGKAP | LENGKAP (Organization.profileStatus).
 *   Ketiga filter org dibaca dari DB tenant (Fase 8) — tenant yang DB-nya
 *   tidak terbaca tidak cocok bila salah satu filter org aktif.
 * - page (default 1), perPage (default 20, maks 100).
 * - sortBy: createdAt | companyName (default createdAt),
 *   sortDir: asc | desc (default desc).
 *
 * Respons: { items[], page, perPage, total, totalPages, filters }.
 * PERUBAHAN BENTUK dari versi sebelumnya (yang mengembalikan array polos):
 * client /admin/tenants harus membaca res.data.items — lihat TenantsClient
 * (Phase 2 client). Filter yang aktif di-echo di `filters`. Item kini juga
 * membawa industry / verificationStatus / profileStatus dari DB tenant
 * (null bila tidak terbaca).
 */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_VIEW', req);
    const { searchParams } = new URL(req.url);

    const q = searchParams.get('q')?.trim() ?? '';
    const legalEntityType = searchParams.get('legalEntityType')?.trim() || undefined;
    const businessType = searchParams.get('businessType')?.trim() || undefined;
    const userTierId = searchParams.get('userTierId')?.trim() || undefined;
    const storageTierId = searchParams.get('storageTierId')?.trim() || undefined;
    const moduleKey = searchParams.get('module')?.trim() || undefined;
    const lifecycleStatus = searchParams.get('lifecycleStatus')?.trim() || undefined;
    const tenantStatus = searchParams.get('tenantStatus')?.trim() || undefined;
    const databaseStatus = searchParams.get('databaseStatus')?.trim() || undefined;
    // Filter Fase 8 (dari DB tenant — lihat catatan di atas).
    const industry = searchParams.get('industry')?.trim() || undefined;
    const verificationStatusRaw = searchParams.get('verificationStatus')?.trim() || undefined;
    const verificationStatus =
      verificationStatusRaw && isValidVerificationStatus(verificationStatusRaw)
        ? verificationStatusRaw
        : undefined;
    const profileStatusRaw = searchParams.get('profileStatus')?.trim() || undefined;
    const profileStatus =
      profileStatusRaw && isValidProfileStatus(profileStatusRaw)
        ? profileStatusRaw
        : undefined;
    const orgFilter: OrgFilter = { industry, verificationStatus, profileStatus };
    const useOrgFilter = hasOrgFilter(orgFilter);

    const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number.parseInt(searchParams.get('perPage') ?? '20', 10) || 20),
    );
    const sortBy =
      searchParams.get('sortBy') === 'companyName' ? 'companyName' : 'createdAt';
    const sortDir = searchParams.get('sortDir') === 'asc' ? 'asc' : 'desc';

    // --- PIC: satu query TenantRegistration untuk pencarian q -------------
    // Registrasi yang PIC-nya cocok -> tenantId-nya masuk ke klausa OR.
    // (TenantRegistration.tenantId hanya terisi setelah approve; tenant
    // Jalur A / legacy tidak punya baris pendaftaran dan tidak ketemu
    // lewat PIC — sesuai data yang ada.)
    let picTenantIds: string[] = [];
    if (q) {
      const regs = await masterPrisma.tenantRegistration.findMany({
        where: {
          OR: [
            { picName: { contains: q, mode: 'insensitive' } },
            { picEmail: { contains: q, mode: 'insensitive' } },
          ],
          tenantId: { not: null },
        },
        select: { tenantId: true },
      });
      picTenantIds = regs
        .map((r) => r.tenantId)
        .filter((id): id is string => Boolean(id));
    }

    // --- where ------------------------------------------------------------
    const where: any = {};
    if (legalEntityType) where.legalEntityType = legalEntityType;
    if (businessType) where.businessType = businessType;
    if (tenantStatus) where.tenantStatus = tenantStatus;
    if (databaseStatus) where.databaseStatus = databaseStatus;
    if (q) {
      where.OR = [
        { companyName: { contains: q, mode: 'insensitive' } },
        { companySlug: { contains: q, mode: 'insensitive' } },
        { tenantCode: { contains: q, mode: 'insensitive' } },
        { databaseName: { contains: q, mode: 'insensitive' } },
        ...(picTenantIds.length ? [{ id: { in: picTenantIds } }] : []),
      ];
    }
    const subscriptionWhere: any = {};
    if (userTierId) subscriptionWhere.userTierId = userTierId;
    if (storageTierId) subscriptionWhere.storageTierId = storageTierId;
    if (lifecycleStatus) subscriptionWhere.lifecycleStatus = lifecycleStatus;
    if (moduleKey) subscriptionWhere.moduleKeys = { has: moduleKey };
    if (Object.keys(subscriptionWhere).length) {
      where.subscription = subscriptionWhere;
    }

    const include = {
      registry: true,
      jobs: { orderBy: { createdAt: 'desc' }, take: 1 },
      subscription: {
        select: {
          userTierId: true,
          storageTierId: true,
          moduleKeys: true,
          lifecycleStatus: true,
          plan: true,
          currentPeriodEndsAt: true,
          trialEndsAt: true,
        },
      },
    } as const;

    // --- PIC untuk tenant yang tampil: SATU query, tanpa N+1 -------------
    async function picByTenantId(ids: string[]) {
      const map = new Map<string, { picName: string; picEmail: string }>();
      if (!ids.length) return map;
      const regs = await masterPrisma.tenantRegistration.findMany({
        where: { tenantId: { in: ids } },
        select: { tenantId: true, picName: true, picEmail: true },
        orderBy: { createdAt: 'desc' },
      });
      for (const r of regs) {
        // Satu tenant bisa punya >1 pendaftaran (jarang); ambil yang terbaru.
        if (r.tenantId && !map.has(r.tenantId)) {
          map.set(r.tenantId, { picName: r.picName, picEmail: r.picEmail });
        }
      }
      return map;
    }

    function toItem(
      t: any,
      pic: { picName: string; picEmail: string } | undefined,
      org: TenantOrgFields | null,
      userCount: number | null,
    ) {
      return {
        id: t.id,
        tenantCode: t.tenantCode,
        companyName: t.companyName,
        companySlug: t.companySlug,
        databaseName: t.databaseName,
        databaseHost: t.databaseHost,
        databasePort: t.databasePort,
        databaseStatus: t.databaseStatus,
        tenantStatus: t.tenantStatus,
        legalEntityType: t.legalEntityType,
        businessType: t.businessType,
        createdAt: t.createdAt,
        connectionStatus: t.registry?.connectionStatus ?? null,
        lastHealthCheck: t.registry?.lastHealthCheck ?? null,
        migrationVersion: t.registry?.migrationVersion ?? '',
        picName: pic?.picName ?? null,
        picEmail: pic?.picEmail ?? null,
        // Field profil dari DB tenant (Fase 8; null bila tidak terbaca).
        industry: org?.industry ?? null,
        customIndustryName: org?.customIndustryName ?? null,
        entityForm: org?.entityForm ?? null,
        verificationStatus: org?.verificationStatus ?? null,
        profileStatus: org?.profileStatus ?? null,
        // Jumlah pengguna aktif (Membership ACTIVE di DB tenant; null bila
        // DB tenant tidak terbaca — UI menampilkan '—').
        userCount: userCount ?? null,
        subscription: t.subscription
          ? {
              userTierId: t.subscription.userTierId,
              storageTierId: t.subscription.storageTierId,
              moduleKeys: t.subscription.moduleKeys,
              lifecycleStatus: t.subscription.lifecycleStatus,
              plan: t.subscription.plan,
              currentPeriodEndsAt: t.subscription.currentPeriodEndsAt,
              trialEndsAt: t.subscription.trialEndsAt,
            }
          : null,
        lastJob: t.jobs[0]
          ? {
              id: t.jobs[0].id,
              status: t.jobs[0].status,
              step: t.jobs[0].step,
              attempts: t.jobs[0].attempts,
              errorMessage: t.jobs[0].errorMessage,
              createdAt: t.jobs[0].createdAt,
              finishedAt: t.jobs[0].finishedAt,
            }
          : null,
      };
    }

    const filtersEcho = {
      q: q || null,
      legalEntityType: legalEntityType ?? null,
      businessType: businessType ?? null,
      userTierId: userTierId ?? null,
      storageTierId: storageTierId ?? null,
      module: moduleKey ?? null,
      lifecycleStatus: lifecycleStatus ?? null,
      tenantStatus: tenantStatus ?? null,
      databaseStatus: databaseStatus ?? null,
      industry: industry ?? null,
      verificationStatus: verificationStatus ?? null,
      profileStatus: profileStatus ?? null,
      sortBy,
      sortDir,
    };

    if (useOrgFilter) {
      // Filter org tidak bisa dikerjakan di query master — ambil semua
      // kandidat (filter master dulu), baca org masing-masing, saring di
      // memori, lalu paginasi. Skala tenant saat ini kecil (belasan).
      const candidates = await masterPrisma.tenant.findMany({
        where,
        include,
        orderBy: { [sortBy]: sortDir },
      });
      const orgById = new Map<string, TenantOrgFields | null>();
      await Promise.all(
        candidates.map(async (t: any) => {
          orgById.set(t.id, await getTenantOrgFields(t.tenantCode, t.id));
        }),
      );
      const matched = candidates.filter((t: any) =>
        matchesOrgFilter(orgById.get(t.id) ?? null, orgFilter),
      );
      const total = matched.length;
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      const pageRows = matched.slice((page - 1) * perPage, page * perPage);
      const pics = await picByTenantId(pageRows.map((t: any) => t.id));
      // Jumlah pengguna aktif — hanya untuk baris halaman ini.
      const userCountById = new Map<string, number | null>();
      await Promise.all(
        pageRows.map(async (t: any) => {
          userCountById.set(t.id, await countTenantUsers(t.tenantCode, t.id));
        }),
      );
      return apiOk({
        items: pageRows.map((t: any) =>
          toItem(t, pics.get(t.id), orgById.get(t.id) ?? null, userCountById.get(t.id) ?? null),
        ),
        page,
        perPage,
        total,
        totalPages,
        filters: filtersEcho,
      });
    }

    const [total, tenants] = await Promise.all([
      masterPrisma.tenant.count({ where }),
      masterPrisma.tenant.findMany({
        where,
        include,
        orderBy: { [sortBy]: sortDir },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
    ]);

    const pics = await picByTenantId(tenants.map((t) => t.id));
    // Perkaya baris yang tampil dengan field org (best-effort).
    const orgById = new Map<string, TenantOrgFields | null>();
    await Promise.all(
      tenants.map(async (t: any) => {
        orgById.set(t.id, await getTenantOrgFields(t.tenantCode, t.id));
      }),
    );
    // Jumlah pengguna aktif — hanya untuk baris halaman ini.
    const userCountById = new Map<string, number | null>();
    await Promise.all(
      tenants.map(async (t: any) => {
        userCountById.set(t.id, await countTenantUsers(t.tenantCode, t.id));
      }),
    );
    const totalPages = Math.max(1, Math.ceil(total / perPage));

    return apiOk({
      items: tenants.map((t: any) =>
        toItem(t, pics.get(t.id), orgById.get(t.id) ?? null, userCountById.get(t.id) ?? null),
      ),
      page,
      perPage,
      total,
      totalPages,
      filters: filtersEcho,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar tenant.', 500);
  }
}
