import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { getConversationTags, syncConversationTags } from '@/lib/inbox/conversations';

export const dynamic = 'force-dynamic';

// Label percakapan (Fase 1 Inbox, 2026-12-11): katalog Tag yang sama
// dengan label pelanggan, join ConversationTag hanya ada di skema
// tenant — client tenant di-resolve eksplisit dari ctx.tenantCode
// (pola catatan internal app/api/conversations/[id]/notes).

async function tenantClient(ctx: { tenantCode?: string }) {
  if (!ctx.tenantCode) {
    throw apiErr('Label percakapan hanya tersedia untuk kantor tenant.', 400);
  }
  return getTenantClientForCode(ctx.tenantCode);
}

/** GET /api/conversations/:id/tags — label terpasang pada percakapan. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    const client: any = await tenantClient(ctx);
    const conv = await client.conversation.findFirst({
      where: { id: params.id, organizationId: ctx.organizationId },
      select: { id: true },
    });
    if (!conv) return apiErr('Percakapan tidak ditemukan.', 404);
    return apiOk({ conversationId: params.id, tags: await getConversationTags(client, params.id) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat label percakapan.', 500);
  }
}

/**
 * PUT /api/conversations/:id/tags — terapkan SET label percakapan
 * persis seperti body { tags: string[] } (pasang + lepas sekaligus,
 * pola label pelanggan). Label baru dibuat di katalog kantor.
 */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.tags) || body.tags.some((t: unknown) => typeof t !== 'string')) {
      return apiErr('Data label tidak valid.', 422);
    }
    const client: any = await tenantClient(ctx);
    const before = await getConversationTags(client, params.id).catch(() => []);
    const tags = await syncConversationTags(client, ctx.organizationId, params.id, body.tags);
    if (!tags) return apiErr('Percakapan tidak ditemukan.', 404);
    // Fase 3: label yang BARU dipasang manual memicu aturan otomasi
    // TAG_ADDED (aksi aturan sendiri tidak memicu — anti-loop).
    try {
      const added = tags.filter((t) => !before.some((b) => b.id === t.id));
      if (added.length) {
        const { runAutomationRules } = await import('@/lib/inbox/automation');
        for (const t of added) {
          await runAutomationRules(client, {
            organizationId: ctx.organizationId,
            conversationId: params.id,
            triggerType: 'TAG_ADDED',
            value: t.name,
            eventKey: `tag:${params.id}:${t.id}:${Date.now()}`,
          });
        }
      }
    } catch {}
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_CONVERSATION_TAGS',
      module: 'INBOX',
      description: `Mengubah label percakapan: ${tags.map((t) => t.name).join(', ') || '(tanpa label)'}`,
      ipAddress: getClientIp(req),
    });
    try {
      const { publishConversation } = await import('@/lib/realtime');
      publishConversation(ctx.organizationId, params.id);
    } catch {}
    return apiOk({ conversationId: params.id, tags });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah label percakapan.', 500);
  }
}
