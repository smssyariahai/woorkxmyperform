import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import {
  bridgeTokenConfigured,
  verifyBridgeToken,
  resolveBridgeTenant,
} from '@/lib/ig-bridge';
import { runWithTenant } from '@/lib/tenant/resolver';

export const dynamic = 'force-dynamic';

const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const NUMERIC_RE = /^[0-9]{1,32}$/;

/**
 * POST /api/channels/instagram-bridge/register — bridge mendaftarkan /
 * memperbarui akun IG-nya di WOORK (dipanggil setelah login browser dan
 * setiap login ulang, supaya sessionid selalu tersimpan di server).
 * Body: { organizationId, username, igUserId, sessionId }.
 * Channel disimpan sebagai INSTAGRAM dengan credentials
 * { source:'ig-bridge', igUserId, username, sessionId } — pola yang sama
 * dengan penyimpanan pageAccessToken di jalur Meta (JSON string di
 * ChannelAccount.credentials). sessionId TIDAK PERNAH ditulis ke log.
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
  const username = String(body.username || '').replace(/^@/, '');
  const igUserId = String(body.igUserId || '');
  const sessionId = String(body.sessionId || '');
  if (!organizationId || !USERNAME_RE.test(username) || !NUMERIC_RE.test(igUserId) || sessionId.length < 30) {
    return apiErr('Data akun tidak valid.', 422);
  }

  try {
    const { tenantCode } = await resolveBridgeTenant(organizationId);
    const result = await runWithTenant(tenantCode, async () => {
      const channel = await prisma.channel.upsert({
        where: { organizationId_type: { organizationId, type: 'INSTAGRAM' } },
        update: { status: 'CONNECTED' },
        create: { organizationId, type: 'INSTAGRAM', name: 'Instagram', status: 'CONNECTED' },
      });
      const accountId = `meta-ig-bridge-${organizationId}-${igUserId}`;
      await prisma.channelAccount.upsert({
        where: { id: accountId },
        update: {
          displayName: `@${username}`,
          externalId: igUserId,
          credentials: JSON.stringify({
            source: 'ig-bridge',
            igUserId,
            username,
            sessionId,
          }),
          status: 'CONNECTED',
          connectedAt: new Date(),
          lastError: null,
        },
        create: {
          id: accountId,
          organizationId,
          channelId: channel.id,
          displayName: `@${username}`,
          externalId: igUserId,
          credentials: JSON.stringify({
            source: 'ig-bridge',
            igUserId,
            username,
            sessionId,
          }),
          status: 'CONNECTED',
          connectedAt: new Date(),
        },
      });
      return { accountId, displayName: `@${username}` };
    });
    return apiOk(result, 201);
  } catch (e: any) {
    console.error('[ig-bridge] register gagal:', (e as Error).message);
    return apiErr(e.message || 'Gagal mendaftarkan akun bridge.', 500);
  }
}

/**
 * GET /api/channels/instagram-bridge/register?organizationId&username —
 * bridge mengambil sessionid yang tersimpan di WOORK (resume tanpa
 * browser, mis. setelah pindah PC / hapus folder data). Hanya untuk
 * bridge yang memegang token yang benar; sessionid tetap setara password.
 */
export async function GET(req: Request) {
  if (!bridgeTokenConfigured()) {
    return apiErr('Bridge Instagram belum dikonfigurasi (IG_BRIDGE_TOKEN).', 503);
  }
  if (!verifyBridgeToken(req)) return apiErr('Token bridge tidak valid.', 401);
  const q = new URL(req.url).searchParams;
  const organizationId = q.get('organizationId') || '';
  const username = (q.get('username') || '').replace(/^@/, '');
  if (!organizationId || !USERNAME_RE.test(username)) return apiErr('Parameter tidak valid.', 422);

  try {
    const { tenantCode } = await resolveBridgeTenant(organizationId);
    const found = await runWithTenant(tenantCode, async () => {
      const channel = await prisma.channel.findFirst({
        where: { organizationId, type: 'INSTAGRAM' },
        select: { id: true },
      });
      if (!channel) return null;
      const account = await prisma.channelAccount.findFirst({
        where: {
          organizationId,
          channelId: channel.id,
          displayName: `@${username}`,
          status: 'CONNECTED',
          credentials: { contains: '"source":"ig-bridge"' },
        },
        select: { credentials: true, externalId: true },
      });
      if (!account) return null;
      try {
        const creds = JSON.parse(account.credentials || '{}');
        if (creds.source !== 'ig-bridge' || !creds.sessionId) return null;
        return { sessionId: String(creds.sessionId), igUserId: String(creds.igUserId || account.externalId || ''), username };
      } catch {
        return null;
      }
    });
    if (!found) return apiErr('Session bridge tidak ditemukan.', 404);
    return apiOk(found);
  } catch (e: any) {
    console.error('[ig-bridge] ambil session gagal:', (e as Error).message);
    return apiErr(e.message || 'Gagal mengambil session.', 500);
  }
}
