import { apiOk, apiErr } from '@/lib/utils';
import {
  bridgeTokenConfigured,
  verifyBridgeToken,
  ingestBridgeMessage,
} from '@/lib/ig-bridge';

export const dynamic = 'force-dynamic';

/**
 * POST /api/channels/instagram-bridge/inbound — bridge -> WOORK.
 * Body: { organizationId, accountExternalId, threadId, messageId,
 *         senderIgId, senderUsername, text }.
 * Membuat/update Customer + Conversation + Message di DB tenant
 * (struktur sama dengan webhook Meta) supaya tampil di Inbox yang sama.
 * Pesan duplikat (id sudah ada) dijawab duplicate=true, bukan error.
 */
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
  const accountExternalId = String(body.accountExternalId || '');
  const threadId = String(body.threadId || '');
  const messageId = String(body.messageId || '');
  const senderIgId = String(body.senderIgId || '');
  const senderUsername = String(body.senderUsername || '').slice(0, 60);
  const text = String(body.text || '');
  if (
    !organizationId ||
    !/^[0-9]{1,32}$/.test(accountExternalId) ||
    !/^[0-9]{1,32}$/.test(threadId) ||
    !messageId ||
    messageId.length > 64 ||
    !/^[0-9]{1,32}$/.test(senderIgId) ||
    !text.trim()
  ) {
    return apiErr('Payload inbound tidak valid.', 422);
  }

  try {
    const result = await ingestBridgeMessage({
      organizationId,
      accountExternalId,
      threadId,
      messageId,
      senderIgId,
      senderUsername,
      text,
    });
    return apiOk(result, 201);
  } catch (e: any) {
    console.error('[ig-bridge] inbound gagal:', (e as Error).message);
    return apiErr(e.message || 'Gagal menerima DM.', 500);
  }
}
