/**
 * Pemicu notifikasi + push pesan inbox masuk (Fase 0 native).
 *
 * KEPUTUSAN (dicatat untuk konfirmasi user): penerima = assignee
 * percakapan bila ada; bila tidak ada assignee, semua pemegang
 * permission INBOX_VIEW yang membership-nya ACTIVE di tenant itu
 * (maks 50). Deep-link data: {type:'inbox', conversationId}.
 *
 * Dipanggil fire-and-forget SESUDAH orkestrasi incoming (automation /
 * auto-assign) selesai, supaya assignee hasil auto-assign ikut
 * terhitung. Tidak pernah melempar ke pemanggil.
 */
import { legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { notify } from '@/lib/notify';

export async function notifyIncomingInboxMessage(opts: {
  organizationId: string;
  conversationId: string;
  customerName?: string | null;
  body?: string | null;
}): Promise<void> {
  try {
    // Client yang benar: tenant bila organizationId adalah tenant
    // master, selain itu legacy. Jangan percaya konteks ALS pemanggil
    // (webhook/bot berjalan tanpa request pengguna).
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: opts.organizationId },
      select: { tenantCode: true },
    });
    const client: any = tenant
      ? await getTenantClientForCode(tenant.tenantCode)
      : legacyPrisma;
    const conv = await client.conversation.findFirst({
      where: { id: opts.conversationId, organizationId: opts.organizationId },
      select: { assigneeId: true },
    });
    if (!conv) return;
    let userIds: string[] = [];
    if (conv.assigneeId) {
      userIds = [conv.assigneeId];
    } else {
      const memberships = await client.membership.findMany({
        where: {
          organizationId: opts.organizationId,
          status: 'ACTIVE',
          role: {
            permissions: { some: { permission: { key: 'INBOX_VIEW' } } },
          },
        },
        select: { userId: true },
        take: 50,
      });
      userIds = memberships.map((m: any) => m.userId);
    }
    if (userIds.length === 0) return;
    const name = opts.customerName?.trim() || 'Pelanggan';
    const preview = (opts.body ?? '').trim().slice(0, 140);
    await notify({
      organizationId: opts.organizationId,
      userIds,
      type: 'INBOX',
      title: `Pesan baru dari ${name}`,
      body: preview || 'Lampiran baru di Inbox',
      data: { type: 'inbox', conversationId: opts.conversationId },
      client,
    });
  } catch (e) {
    console.error('[inbox-notify] gagal:', (e as Error).message);
  }
}
