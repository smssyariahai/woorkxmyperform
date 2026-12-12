import { prisma } from '@/lib/db';
import { requireAuth, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { customerSchema } from '@/lib/validation';
import { syncCustomerTags } from '@/lib/crm/tags';
import { isAssignableMember, pickUser, resolveUsers } from '@/lib/crm/assignment';
import { findDuplicateCustomers, type DuplicateClient } from '@/lib/crm/duplicates';
import {
  buildCustomerListWhere,
  customerListOrderBy,
  parseCustomerListQuery,
  shapeCustomerGroups,
} from '@/lib/crm/customer-list';
import { listFavoriteCustomerIds, type FavoriteClient } from '@/lib/crm/favorites';
import { customerIdentityData } from '@/lib/crm/identity';
import { resolveCompanyByName } from '@/lib/crm/companies';
import { setCustomerCustomValues, validateCustomerCustomValuesInput } from '@/lib/crm/custom-fields';
import { getTenantClientForCode } from '@/lib/tenant/resolver';

export const dynamic = 'force-dynamic';

/**
 * GET /api/customers — daftar + cari/filter lanjutan + sort +
 * group-by + pagination (Fase 2 CRM). Filter: q, stage, score,
 * ownerId (atau 'none'), tagId, source, dateField+dateFrom/dateTo,
 * favorite=1; sort name|createdAt|updatedAt|nextFollowUp + dir;
 * groupBy stage|owner (total grup atas seluruh hasil filter).
 * Nilai invalid = 422. Definisi SavedView CRM memakai kunci sama.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const parsed = parseCustomerListQuery(new URL(req.url).searchParams);
    if (!parsed.ok) return apiErr(parsed.error, 422);
    const { filter, page, perPage } = parsed;

    const favoriteIds = await listFavoriteCustomerIds(
      prisma as unknown as FavoriteClient,
      ctx.organizationId,
      ctx.userId,
    );
    const where: any = buildCustomerListWhere(ctx.organizationId, filter, favoriteIds);

    const [total, rows, groupRows, sourceRows] = await Promise.all([
      prisma.customer.count({ where }),
      prisma.customer.findMany({
        where,
        include: {
          tags: { include: { tag: true } },
          // Fase 3: relasi Company (hanya ada di skema tenant).
          ...(ctx.tenantCode ? { companyRel: { select: { id: true, name: true } } } : {}),
          conversations: { select: { channelType: true }, take: 1, orderBy: { lastMessageAt: 'desc' } },
        } as any,
        orderBy: customerListOrderBy(filter) as any,
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      filter.groupBy
        ? (prisma.customer.groupBy as any)({
            by: [filter.groupBy === 'stage' ? 'stage' : filter.groupBy === 'company' ? 'companyId' : 'ownerId'],
            where,
            _count: { _all: true },
          })
        : Promise.resolve(null),
      prisma.customer.groupBy({
        by: ['source'],
        where: { organizationId: ctx.organizationId, source: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { source: 'desc' } },
        take: 50,
      }),
    ]);
    // Customer TIDAK punya relasi `owner` di tenant client — nama owner
    // dari mirror User lewat pola assignment bersama (lib/crm/assignment.ts).
    const groupOwnerIds = groupRows
      ? groupRows.map((g: any) => g.ownerId).filter(Boolean)
      : [];
    const owners = await resolveUsers(prisma, [
      ...rows.map((c) => c.ownerId),
      ...groupOwnerIds,
    ]);
    const favoriteSet = new Set(favoriteIds);
    const items = rows.map((c: any) => ({
      ...c,
      // Identitas Meta lama bukan telepon; company = nama Company
      // tertaut bila ada, selain itu teks asal.
      phone: c.phone && /^meta:/i.test(c.phone) ? null : c.phone,
      company: c.companyRel?.name ?? c.company ?? null,
      companyId: c.companyId ?? null,
      owner: pickUser(owners, c.ownerId),
      tags: c.tags.map((t: any) => t.tag),
      channel: c.conversations[0]?.channelType ?? null,
      isFavorite: favoriteSet.has(c.id),
    }));
    let companyNames: Map<string, { name: string | null }> | undefined;
    if (filter.groupBy === 'company' && ctx.tenantCode) {
      const tenantClient: any = await getTenantClientForCode(ctx.tenantCode);
      const ids = (groupRows ?? []).map((g: any) => g.companyId).filter(Boolean);
      const companies = ids.length
        ? await tenantClient.company.findMany({
            where: { organizationId: ctx.organizationId, id: { in: ids } },
            select: { id: true, name: true },
          })
        : [];
      companyNames = new Map(companies.map((c: any) => [c.id, { name: c.name }]));
    }
    const groups = filter.groupBy
      ? shapeCustomerGroups(filter.groupBy, groupRows ?? [], owners, companyNames)
      : null;

    return apiOk({
      items,
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
      groups,
      groupBy: filter.groupBy ?? null,
      sources: sourceRows.map((r) => r.source).filter((v): v is string => !!v && v.trim() !== ''),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pelanggan.', 500);
  }
}

/** POST /api/customers — buat pelanggan baru */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    const parsed = customerSchema.safeParse(body);
    if (!parsed.success) {
      return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);
    }
    const d = parsed.data;
    // Pemilik pilihan harus anggota aktif kantor (pola assignment bersama);
    // kosong = pembuatnya sendiri.
    if (d.ownerId && !(await isAssignableMember(prisma, ctx.organizationId, d.ownerId))) {
      return apiErr('Pemilik pelanggan harus anggota aktif kantor ini.', 422);
    }
    // Peringatan duplikat (bukan blokir): telepon ternormalisasi/email
    // sama dengan pelanggan lain di kantor ini -> 409 + daftar mirip;
    // UI menampilkan peringatan dan jalan keluar sadar
    // (kirim ulang confirmDuplicate=true untuk tetap simpan).
    if (body.confirmDuplicate !== true) {
      const duplicates = await findDuplicateCustomers(
        prisma as unknown as DuplicateClient,
        ctx.organizationId,
        { phone: d.phone, email: d.email },
      );
      if (duplicates.length > 0) {
        return apiErr(
          'Ada pelanggan lain dengan nomor telepon atau email yang sama.',
          409,
          { code: 'DUPLICATE_CUSTOMER', duplicates },
        );
      }
    }
    // Fase 3: Company tertaut (companyId tervalidasi milik kantor,
    // atau companyName/company teks -> get-or-create) + kolom
    // ternormalisasi. Hanya kantor tenant yang punya tabel Company.
    const tenantClient: any = ctx.tenantCode
      ? await getTenantClientForCode(ctx.tenantCode)
      : null;
    let companyId: string | null = null;
    let companyName: string | null = d.company?.trim() || null;
    if (tenantClient && d.companyId) {
      const company = await tenantClient.company.findFirst({
        where: { id: d.companyId, organizationId: ctx.organizationId },
        select: { id: true, name: true },
      });
      if (!company) return apiErr('Perusahaan tidak ditemukan di kantor ini.', 422);
      companyId = company.id;
      companyName = company.name;
    } else if (tenantClient && (d.companyName?.trim() || companyName)) {
      const company = await resolveCompanyByName(
        tenantClient, ctx.organizationId, d.companyName?.trim() || companyName,
      );
      companyId = company?.id ?? null;
      companyName = company?.name ?? companyName;
    }
    if (tenantClient && d.customValues !== undefined) {
      const pre = await validateCustomerCustomValuesInput(
        tenantClient, ctx.organizationId, d.customValues, { requireAll: true },
      );
      if (!pre.ok) return apiErr(pre.error, 422);
    }
    let customer: any;
    try {
      customer = await prisma.customer.create({
        data: {
          organizationId: ctx.organizationId,
          name: d.name.trim(),
          phone: d.phone?.trim() || null,
          email: d.email?.trim() || null,
          company: companyName,
          ...(tenantClient
            ? {
                companyId,
                ...customerIdentityData({ phone: d.phone, email: d.email }),
              }
            : {}),
          industry: d.industry?.trim() || null,
          source: d.source?.trim() || null,
          stage: d.stage || 'Baru',
          score: d.score || null,
          business: d.business?.trim() || null,
          interest: d.interest?.trim() || null,
          budget: d.budget?.trim() || null,
          ownerId: d.ownerId || ctx.userId,
        } as any,
      });
    } catch (e: any) {
      // Indeks unik parsial telepon/email (Fase 3): race/duplikat
      // yang lolos peringatan dijawab jujur 409, bukan 500.
      if (e?.code === 'P2002') {
        return apiErr(
          'Nomor telepon atau email sudah dipakai pelanggan lain di kantor ini.',
          409,
          { code: 'DUPLICATE_CUSTOMER_UNIQUE' },
        );
      }
      throw e;
    }
    if (tenantClient && d.customValues !== undefined) {
      const cv = await setCustomerCustomValues(
        tenantClient, ctx.organizationId, customer.id, d.customValues,
        { requireAll: true },
      );
      if (!cv.ok) return apiErr(cv.error, 422);
    }
    // Label dipasang lewat helper bersama (sama dengan PUT + panel Inbox).
    const tags = d.tags?.length
      ? await syncCustomerTags(prisma, ctx.organizationId, customer.id, d.tags)
      : [];
    const owner = pickUser(await resolveUsers(prisma, [customer.ownerId]), customer.ownerId);

    await prisma.activity.create({
      data: {
        organizationId: ctx.organizationId,
        customerId: customer.id,
        actorId: ctx.userId,
        type: 'CUSTOMER_CREATED',
        title: 'Pelanggan dibuat',
        description: `${ctx.name} menambahkan ${customer.name}`,
      },
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_CUSTOMER',
      module: 'CRM',
      description: `Membuat pelanggan ${customer.name}`,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') ?? undefined,
    });

    // CRM Fase 5: webhook keluar (best-effort, tidak menggagalkan simpan).
    if (ctx.tenantCode) {
      const { emitCrmWebhookForTenant } = await import('@/lib/crm/webhooks');
      const { shapeCustomer } = await import('@/lib/crm/public-crm');
      await emitCrmWebhookForTenant(ctx.tenantCode, ctx.organizationId, 'customer.created', {
        customer: shapeCustomer(customer, tags),
      });
    }
    return apiOk({ ...customer, tags, owner }, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat pelanggan.', 500);
  }
}
