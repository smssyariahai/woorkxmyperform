import { apiOk, apiErr } from '@/lib/utils';
import {
  bridgeTokenConfigured,
  verifyBridgeToken,
  listQueuedReplies,
  ackQueuedReply,
  touchBridgeAccount,
} from '@/lib/ig-bridge';

export const dynamic = 'force-dynamic';

/**
 * Antrean balasan Inbox -> bridge (outbox).
 *
 * Kenapa antrean, bukan panggilan langsung? Bridge adalah proses Python
 * terpisah (di PC user) yang tidak bisa dipanggil dari server Next.js —
 * sebaliknya, bridge-lah yang polling ke sini tiap ~12 detik. Balasan
 * dari Inbox ditulis rute /api/conversations/[id]/messages dengan
 * metadata sentVia=instagram_bridge_queued (TANPA tabel baru); bridge
 * mengambilnya di sini, mengirim via reply_dm, lalu ack.
 *
 * GET  /api/channels/instagram-bridge/outbox?organizationId&accountExternalId
 *      -> { items: [{ id, conversationId, igThreadId, igRecipientId, text, createdAt }] }
 *      (sekalian heartbeat: lastTestAt/lastTestOk akun diperbarui)
 * POST /api/channels/instagram-bridge/outbox
 *      Body: { organizationId, messageId, ok, error? }
 *      -> menandai balasan terkirim (sentVia=instagram) atau gagal
 *         (sentVia=instagram_failed + error).
 */
export async function GET(req: Request) {
  if (!bridgeTokenConfigured()) {
    return apiErr('Bridge Instagram belum dikonfigurasi (IG_BRIDGE_TOKEN).', 503);
  }
  if (!verifyBridgeToken(req)) return apiErr('Token bridge tidak valid.', 401);
  const q = new URL(req.url).searchParams;
  const organizationId = q.get('organizationId') || '';
  const accountExternalId = q.get('accountExternalId') || '';
  if (!organizationId || !/^[0-9]{1,32}$/.test(accountExternalId)) {
    return apiErr('Parameter tidak valid.', 422);
  }
  try {
    await touchBridgeAccount(organizationId, accountExternalId);
    const items = await listQueuedReplies(organizationId, accountExternalId);
    return apiOk({ items });
  } catch (e: any) {
    console.error('[ig-bridge] outbox GET gagal:', (e as Error).message);
    return apiErr(e.message || 'Gagal mengambil antrean.', 500);
  }
}

export async function POST(req: Request) {
  if (!bridgeTokenConfigured()) {
    return apiErr('Bridge Instagram belum dikonfigurasi (IG_BRIDGE_TOKEN).', 503);
  }
  if (!verifyBridgeToken(req)) return apiErr('Token bridge tidak valid.', 401);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiErr('Body JSON tidak valid.', 422);
  }
  const organizationId = String(body.organizationId || '');
  const messageId = String(body.messageId || '');
  const ok = body.ok === true;
  const error = typeof body.error === 'string' ? body.error : null;
  if (!organizationId || !messageId) return apiErr('Parameter tidak valid.', 422);
  try {
    const found = await ackQueuedReply(organizationId, messageId, ok, error);
    if (!found) return apiErr('Pesan antrean tidak ditemukan.', 404);
    return apiOk({ ok: true });
  } catch (e: any) {
    console.error('[ig-bridge] outbox ack gagal:', (e as Error).message);
    return apiErr(e.message || 'Gagal ack antrean.', 500);
  }
}
