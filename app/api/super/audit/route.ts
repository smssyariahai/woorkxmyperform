// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
//
// Fase 9 (temuan F1 Fase 8): daftar ini MENGGABUNGKAN dua sumber audit —
// legacy `AuditLog` (aktivitas kantor) DAN master `PlatformAuditLog`
// (aktivitas platform: CRUD master data, provisioning, langganan, review
// verifikasi perusahaan, …). Sebelumnya hanya legacy yang dibaca, sehingga
// baris MASTER_DATA_* tidak pernah tampil di /admin/audit walau tercatat.
// Pilihan gabung (bukan tab terpisah): halaman ini bernama "Audit Global —
// seluruh aktivitas penting di semua kantor"; satu linimasa gabungan
// (urut createdAt desc) adalah yang dijanjikan judulnya, dan pola halaman
// (cari + filter kantor + paginasi) tetap sama.
//
// Paginasi gabungan: tiap sumber diambil `page * perPage` baris teratas
// (tanpa skip), digabung, diurutkan, lalu dipotong ke jendela halaman yang
// diminta — ini eksak untuk halaman mana pun (jendela halaman N selalu
// berada di dalam gabungan N halaman teratas tiap sumber). Total =
// jumlah kedua sumber.
import { legacyPrisma as prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface AuditItem {
  id: string;
  action: string;
  module: string;
  description: string | null;
  ipAddress: string | null;
  createdAt: string;
  source: 'legacy' | 'platform';
  user: { name: string; email: string } | null;
  organization: { name: string };
}

/** Ringkas metadata PlatformAuditLog jadi deskripsi satu baris. */
function platformDescription(action: string, metadataRaw: string): string {
  let meta: any = null;
  try {
    meta = JSON.parse(metadataRaw || '{}');
  } catch {
    meta = null;
  }
  if (!meta || typeof meta !== 'object') return action;
  const label = meta.label ? String(meta.label) : '';
  const changes = meta.changes && typeof meta.changes === 'object' ? meta.changes : null;
  let desc = label || action;
  if (changes) {
    const parts = Object.entries(changes)
      .slice(0, 3)
      .map(([k, v]: [string, any]) => {
        if (v && typeof v === 'object' && ('from' in v || 'to' in v)) {
          return `${k}: ${v.from ?? '—'} → ${v.to ?? '—'}`;
        }
        return `${k}: ${String(v)}`;
      });
    if (parts.length > 0) desc += ` — ${parts.join('; ')}`;
  }
  return desc;
}

/** GET /api/super/audit — audit log global seluruh kantor + platform. */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_AUDIT_VIEW', req);
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const organizationId = searchParams.get('organizationId') ?? '';
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'));
    const perPage = Math.min(100, Math.max(1, parseInt(searchParams.get('perPage') ?? '30')));
    const take = page * perPage;

    // --- Sumber 1: legacy AuditLog (aktivitas kantor) ---
    const legacyWhere: any = {};
    if (organizationId) legacyWhere.organizationId = organizationId;
    if (q) {
      legacyWhere.OR = [
        { action: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { module: { contains: q, mode: 'insensitive' } },
      ];
    }

    // --- Sumber 2: master PlatformAuditLog (aktivitas platform) ---
    // Filter kantor: tenant master memetakan ke org legacy lewat
    // legacyOrganizationId; tenant tanpa org legacy tidak cocok dengan
    // filter kantor mana pun. Baris tanpa tenant (aksi Master murni)
    // hanya tampil bila TIDAK ada filter kantor.
    let platformTenantIds: string[] | null = null;
    if (organizationId) {
      const tenants = await masterPrisma.tenant.findMany({
        where: { legacyOrganizationId: organizationId },
        select: { id: true },
      });
      platformTenantIds = tenants.map((t) => t.id);
    }
    const platformWhere: any = {};
    if (q) {
      platformWhere.OR = [
        { action: { contains: q, mode: 'insensitive' } },
        { metadata: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (platformTenantIds !== null) {
      if (platformTenantIds.length === 0) {
        platformWhere.tenantId = '__tidak-ada__';
      } else {
        platformWhere.tenantId = { in: platformTenantIds };
      }
    }

    const [legacyTotal, legacyRows, platformTotal, platformRows] = await Promise.all([
      prisma.auditLog.count({ where: legacyWhere }),
      prisma.auditLog.findMany({
        where: legacyWhere,
        include: {
          user: { select: { name: true, email: true } },
          organization: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take,
      }),
      masterPrisma.platformAuditLog.count({ where: platformWhere }),
      masterPrisma.platformAuditLog.findMany({
        where: platformWhere,
        orderBy: { createdAt: 'desc' },
        take,
      }),
    ]);

    // Resolusi nama pelaku + kantor untuk baris platform (best-effort).
    const actorIds = [...new Set(platformRows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
    const tenantIds = [...new Set(platformRows.map((r) => r.tenantId).filter((x): x is string => !!x))];
    const [actors, tenants] = await Promise.all([
      actorIds.length > 0
        ? prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })
        : Promise.resolve([]),
      tenantIds.length > 0
        ? masterPrisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, companyName: true } })
        : Promise.resolve([]),
    ]);
    const actorById = new Map(actors.map((a) => [a.id, a]));
    const tenantById = new Map(tenants.map((t) => [t.id, t]));

    const items: AuditItem[] = [
      ...legacyRows.map((l): AuditItem => ({
        id: l.id,
        action: l.action,
        module: l.module,
        description: l.description,
        ipAddress: l.ipAddress,
        createdAt: l.createdAt.toISOString(),
        source: 'legacy',
        user: l.user,
        organization: l.organization,
      })),
      ...platformRows.map((p): AuditItem => {
        let meta: any = null;
        try {
          meta = JSON.parse(p.metadata || '{}');
        } catch {
          meta = null;
        }
        const actor = p.actorUserId ? actorById.get(p.actorUserId) ?? null : null;
        const tenant = p.tenantId ? tenantById.get(p.tenantId) ?? null : null;
        return {
          id: p.id,
          action: p.action,
          module: meta?.kind ? String(meta.kind) : 'PLATFORM',
          description: platformDescription(p.action, p.metadata),
          ipAddress: null,
          createdAt: p.createdAt.toISOString(),
          source: 'platform',
          user: actor ? { name: actor.name, email: actor.email } : null,
          organization: { name: tenant ? tenant.companyName : 'Master / Platform' },
        };
      }),
    ];
    items.sort((a, b) => {
      const d = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      if (d !== 0) return d;
      return a.source === b.source ? 0 : a.source === 'legacy' ? -1 : 1;
    });
    const pageItems = items.slice((page - 1) * perPage, page * perPage);

    const total = legacyTotal + platformTotal;
    const offices = await prisma.organization.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return apiOk({
      items: pageItems,
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
      offices,
      sources: { legacy: legacyTotal, platform: platformTotal },
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat audit log.', 500);
  }
}
