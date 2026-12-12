import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { noteSchema } from '@/lib/validation';
import { createConversationNote, listConversationNotes } from '@/lib/crm/notes';
import { getTenantClientForCode } from '@/lib/tenant/resolver';

export const dynamic = 'force-dynamic';

// Catatan internal thread (fondasi Fase 1 Inbox+CRM, 2026-12-11): model
// Note yang sama dengan catatan pelanggan CRM, ditempel ke percakapan
// lewat Note.conversationId. BUKAN ConversationMessage — tidak pernah
// terkirim ke pelanggan. UI di thread adalah milestone B; ini API dasar.
// Kolom conversationId hanya ada di skema tenant, jadi client tenant
// di-resolve eksplisit dari ctx.tenantCode (pola lib/sidebar-favorites.ts).

async function tenantClient(ctx: { tenantCode?: string }) {
  if (!ctx.tenantCode) {
    throw apiErr('Catatan internal hanya tersedia untuk kantor tenant.', 400);
  }
  return getTenantClientForCode(ctx.tenantCode);
}

/** GET /api/conversations/:id/notes — catatan internal thread, urut waktu. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_VIEW');
    const client = await tenantClient(ctx);
    const notes = await listConversationNotes(client, ctx.organizationId, params.id);
    if (!notes) return apiErr('Percakapan tidak ditemukan.', 404);
    return apiOk(notes);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat catatan internal.', 500);
  }
}

/** POST /api/conversations/:id/notes — tambah catatan internal thread. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const ctx = await requirePermission('INBOX_REPLY');
    const body = await req.json().catch(() => null);
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) return apiErr('Catatan tidak valid.', 422);
    const client = await tenantClient(ctx);
    const note = await createConversationNote(client, {
      organizationId: ctx.organizationId,
      conversationId: params.id,
      authorId: ctx.userId,
      authorName: ctx.name,
      body: parsed.data.body,
    });
    if (!note) return apiErr('Percakapan tidak ditemukan.', 404);
    // Segarkan daftar client lain TANPA message:new — catatan internal
    // tidak berbunyi dan tidak pernah tampil sebagai pesan pelanggan.
    try {
      const { publishConversation } = await import('@/lib/realtime');
      publishConversation(ctx.organizationId, params.id);
    } catch {}
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'CREATE_CONVERSATION_NOTE',
      module: 'INBOX',
      description: `${ctx.name} menambah catatan internal di percakapan`,
      ipAddress: getClientIp(req),
    });
    return apiOk(note, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menambah catatan internal.', 500);
  }
}
