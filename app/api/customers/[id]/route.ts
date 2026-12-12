import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { customerSchema } from '@/lib/validation';
import { getCustomerTags, syncCustomerTags } from '@/lib/crm/tags';
import { isAssignableMember, pickUser, resolveUsers } from '@/lib/crm/assignment';
import { applyCustomerStageToLead, type PipelineClient } from '@/lib/crm/pipeline';
import { isCustomerFavorite, type FavoriteClient } from '@/lib/crm/favorites';
import { deleteCustomerAttachmentFile } from '@/lib/crm/attachments';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { customerIdentityData } from '@/lib/crm/identity';
import { resolveCompanyByName } from '@/lib/crm/companies';
import { getCustomerCustomValues, setCustomerCustomValues } from '@/lib/crm/custom-fields';

export const dynamic = 'force-dynamic';

/** GET /api/customers/:id — detail + relasi */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_VIEW');
    const row: any = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      include: {
        tags: { include: { tag: true } },
        conversations: {
          include: {
            messages: { orderBy: { createdAt: 'asc' }, take: 200 },
            channel: true,
          },
          orderBy: { lastMessageAt: 'desc' },
        },
        notes: { orderBy: { createdAt: 'desc' } },
        lead: { include: { stage: true } },
        deals: { include: { stage: true }, orderBy: { createdAt: 'desc' } },
        followUps: {
          orderBy: { scheduledAt: 'asc' },
        },
        activities: { orderBy: { createdAt: 'desc' }, take: 30 },
        ...(ctx.tenantCode ? { companyRel: true } : {}),
      } as any,
    });
    if (!row) return apiErr('Pelanggan tidak ditemukan.', 404);
    // Customer TIDAK punya relasi `owner`, Note TIDAK punya `author`, Lead
    // TIDAK punya `owner`, FollowUp TIDAK punya `assignedTo` di tenant
    // client — nama dari mirror User lewat pola assignment bersama
    // (lib/crm/assignment.ts), satu query untuk semuanya.
    const byId = await resolveUsers(prisma, [
      row.ownerId,
      ...row.notes.map((n: any) => n.authorId),
      row.lead?.ownerId,
      ...row.followUps.map((f: any) => f.assignedToId),
      ...row.deals.map((d: any) => d.ownerId),
    ]);
    const ownerUser = row.ownerId ? byId.get(row.ownerId) : undefined;
    const customer = {
      ...row,
      owner: ownerUser ? { id: ownerUser.id, name: ownerUser.name, email: ownerUser.email } : null,
      notes: row.notes.map((n: any) => ({ ...n, author: pickUser(byId, n.authorId) })),
      lead: row.lead ? { ...row.lead, owner: pickUser(byId, row.lead.ownerId) } : null,
      followUps: row.followUps.map((f: any) => ({ ...f, assignedTo: pickUser(byId, f.assignedToId) })),
      deals: row.deals.map((d: any) => ({ ...d, owner: pickUser(byId, d.ownerId) })),
    };
    const tenantClient: any = ctx.tenantCode
      ? await getTenantClientForCode(ctx.tenantCode)
      : null;
    const customValues = tenantClient
      ? await getCustomerCustomValues(tenantClient, ctx.organizationId, customer.id)
      : [];
    const isFavorite = await isCustomerFavorite(
      prisma as unknown as FavoriteClient,
      ctx.organizationId,
      ctx.userId,
      customer.id,
    );
    return apiOk({
      ...customer,
      phone: customer.phone && /^meta:/i.test(customer.phone) ? null : customer.phone,
      company: (customer as any).companyRel?.name ?? customer.company ?? null,
      companyId: (customer as any).companyId ?? null,
      companyDetail: (customer as any).companyRel ?? null,
      customValues,
      tags: customer.tags.map((t: any) => t.tag),
      isFavorite,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat detail pelanggan.', 500);
  }
}

/** PUT /api/customers/:id */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const body = await req.json();
    const parsed = customerSchema.partial().safeParse(body);
    if (!parsed.success) return apiErr('Data tidak valid.', 422, parsed.error.flatten().fieldErrors);

    const existing = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!existing) return apiErr('Pelanggan tidak ditemukan.', 404);

    const d = parsed.data;
    // Pemilik pilihan harus anggota aktif kantor (pola assignment bersama);
    // ownerId null/kosong yang dikirim eksplisit = kosongkan pemilik.
    if (d.ownerId && d.ownerId !== existing.ownerId && !(await isAssignableMember(prisma, ctx.organizationId, d.ownerId))) {
      return apiErr('Pemilik pelanggan harus anggota aktif kantor ini.', 422);
    }
    // Fase 3: tautan Company + kolom ternormalisasi (tenant saja).
    const tenantClient: any = ctx.tenantCode
      ? await getTenantClientForCode(ctx.tenantCode)
      : null;
    let companyPatch: Record<string, unknown> = {};
    if (tenantClient && d.companyId !== undefined) {
      if (!d.companyId) {
        companyPatch = { companyId: null, company: null };
      } else {
        const company = await tenantClient.company.findFirst({
          where: { id: d.companyId, organizationId: ctx.organizationId },
          select: { id: true, name: true },
        });
        if (!company) return apiErr('Perusahaan tidak ditemukan di kantor ini.', 422);
        companyPatch = { companyId: company.id, company: company.name };
      }
    } else if (tenantClient && (d.companyName !== undefined || d.company !== undefined)) {
      const rawName = (d.companyName ?? d.company)?.trim() || null;
      if (!rawName) {
        companyPatch = { companyId: null, company: null };
      } else {
        const company = await resolveCompanyByName(tenantClient, ctx.organizationId, rawName);
        companyPatch = { companyId: company?.id ?? null, company: company?.name ?? rawName };
      }
    }
    const nextPhone = d.phone === undefined ? (existing as any).phone : d.phone?.trim() || null;
    const nextEmail = d.email === undefined ? existing.email : d.email?.trim() || null;
    let customer: any;
    try {
      customer = await prisma.customer.update({
        where: { id: params.id },
        // PUT parsial sejati: field yang TIDAK dikirim tidak diubah
        // (sebelumnya ganti tahap dari detail ikut mengosongkan
        // telepon/email/perusahaan/dll); dikirim kosong/null = dikosongkan.
        data: {
          name: d.name?.trim(),
          phone: d.phone === undefined ? undefined : d.phone?.trim() || null,
          email: d.email === undefined ? undefined : d.email?.trim() || null,
          company:
            companyPatch.company !== undefined
              ? (companyPatch.company as string | null)
              : d.company === undefined
                ? undefined
                : d.company?.trim() || null,
          ...(tenantClient
            ? {
                ...(companyPatch.companyId !== undefined
                  ? { companyId: companyPatch.companyId as string | null }
                  : {}),
                ...(d.phone !== undefined || d.email !== undefined
                  ? customerIdentityData({ phone: nextPhone, email: nextEmail })
                  : {}),
                ...(d.waOptOut !== undefined ? { waOptOut: d.waOptOut } : {}),
              }
            : {}),
          industry: d.industry === undefined ? undefined : d.industry?.trim() || null,
          source: d.source === undefined ? undefined : d.source?.trim() || null,
          stage: d.stage,
          score: d.score,
          business: d.business === undefined ? undefined : d.business?.trim() || null,
          interest: d.interest === undefined ? undefined : d.interest?.trim() || null,
          budget: d.budget === undefined ? undefined : d.budget?.trim() || null,
          ownerId: d.ownerId === undefined ? undefined : d.ownerId || null,
        } as any,
      });
    } catch (e: any) {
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
      );
      if (!cv.ok) return apiErr(cv.error, 422);
    }

    // Satu pipeline: tahap diubah dari dropdown CRM/detail ->
    // gerakkan lead pelanggan ke LeadStage padanan, atau buat lead
    // bila belum ada (pemetaan lib/crm/pipeline.ts).
    let leadSync = null;
    if (d.stage !== undefined && d.stage !== existing.stage) {
      leadSync = await applyCustomerStageToLead(prisma as unknown as PipelineClient, {
        organizationId: ctx.organizationId,
        customerId: customer.id,
        customerStage: d.stage,
        customerOwnerId: customer.ownerId,
        actorId: ctx.userId,
      });
      // Fase 4: riwayat stage + otomasi CRM (kegagalan tidak
      // menggagalkan simpan pelanggan).
      if (tenantClient) {
        const { recordStageEvent } = await import('@/lib/crm/stage-events');
        await recordStageEvent(tenantClient, {
          organizationId: ctx.organizationId,
          customerId: customer.id,
          entityType: 'CUSTOMER',
          fromStage: existing.stage,
          toStage: d.stage,
          actorId: ctx.userId,
        });
        const { runCrmAutomationRules } = await import('@/lib/crm/automation');
        await runCrmAutomationRules(tenantClient, {
          organizationId: ctx.organizationId,
          triggerType: 'STAGE_CHANGED',
          customerId: customer.id,
          eventKey: `stage-customer:${customer.id}:${existing.stage}->${d.stage}:${Date.now()}`,
          contextStage: d.stage,
        }).catch(() => null);
      }
    }

    // Label: bila `tags` dikirim, terapkan set persis (tambah+lepas) lewat
    // helper bersama; tidak dikirim = label tidak diubah.
    const tags =
      d.tags !== undefined
        ? await syncCustomerTags(prisma, ctx.organizationId, customer.id, d.tags)
        : await getCustomerTags(prisma, customer.id);
    const owner = pickUser(await resolveUsers(prisma, [customer.ownerId]), customer.ownerId);

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_CUSTOMER',
      module: 'CRM',
      description: `Mengubah data ${customer.name}`,
      ipAddress: getClientIp(req),
    });
    if (ctx.tenantCode) {
      const { emitCrmWebhookForTenant } = await import('@/lib/crm/webhooks');
      const { shapeCustomer } = await import('@/lib/crm/public-crm');
      const stageChanged = d.stage !== undefined && d.stage !== existing.stage;
      await emitCrmWebhookForTenant(
        ctx.tenantCode,
        ctx.organizationId,
        stageChanged ? 'customer.stage_changed' : 'customer.updated',
        stageChanged
          ? { customer: shapeCustomer(customer, tags), fromStage: existing.stage, toStage: d.stage }
          : { customer: shapeCustomer(customer, tags) },
      );
    }
    return apiOk({ ...customer, tags, owner, leadSync });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah pelanggan.', 500);
  }
}

/** DELETE /api/customers/:id */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('CRM_EDIT');
    const existing = await prisma.customer.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
    });
    if (!existing) return apiErr('Pelanggan tidak ditemukan.', 404);
    // Favorit tidak ber-FK (generik) + file lampiran di disk:
    // bersihkan eksplisit agar tidak yatim (baris lampiran cascade).
    const tenantClient: any = ctx.tenantCode
      ? await getTenantClientForCode(ctx.tenantCode)
      : null;
    const attachments = tenantClient
      ? await tenantClient.customerAttachment.findMany({
          where: { customerId: params.id, organizationId: ctx.organizationId },
          select: { storagePath: true },
        })
      : [];
    if (tenantClient) {
      await tenantClient.recordFavorite.deleteMany({
        where: { organizationId: ctx.organizationId, recordType: 'CUSTOMER', recordId: params.id },
      });
    }
    await prisma.customer.delete({ where: { id: params.id } });
    for (const a of attachments as Array<{ storagePath: string }>) {
      await deleteCustomerAttachmentFile(ctx.organizationId, a.storagePath);
    }
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'DELETE_CUSTOMER',
      module: 'CRM',
      description: `Menghapus pelanggan ${existing.name}`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ deleted: true });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menghapus pelanggan.', 500);
  }
}
