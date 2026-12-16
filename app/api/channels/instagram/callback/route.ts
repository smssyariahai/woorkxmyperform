import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { igExchangeCode, igExchangeLongLived, getIgMe } from '@/lib/meta-instagram';
import { verifyState } from '@/lib/oauth-state';
import { audit, getClientIp } from '@/lib/audit';
import { requirePermission } from '@/lib/auth-helpers';

export const dynamic = 'force-dynamic';

/**
 * GET /api/channels/instagram/callback?code=...&state=...
 * Callback Instagram Login LANGSUNG — tukar code -> long-lived token,
 * ambil profil IG, lalu hubungkan Channel INSTAGRAM (akun direct).
 * Jalur BARU, di samping callback lama via Halaman Facebook.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const stateRaw = url.searchParams.get('state');
  const err = url.searchParams.get('error');
  const appBase =
    (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://woork-saas.xsramazys.dev').replace(/\/$/, '');

  const fail = (msg: string) =>
    NextResponse.redirect(`${appBase}/channels?meta_error=${encodeURIComponent(msg)}`);

  if (err) return fail('Login Instagram dibatalkan.');
  const state = stateRaw ? verifyState(stateRaw) : null;
  if (!state?.orgId || !state?.userId || !code) return fail('State OAuth tidak valid.');

  // K-9 (audit 2026-12-16): callback harus datang dari sesi login yang SAMA
  // dengan yang memulai OAuth (state.userId/orgId) dan pemegang
  // SETTINGS_MANAGE — sebelum code ditukar & ChannelAccount ditulis.
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE', req);
    if (ctx.userId !== state.userId || ctx.organizationId !== state.orgId) {
      return fail('Sesi login tidak cocok dengan permintaan hubungkan Instagram. Silakan ulangi dari halaman Saluran.');
    }
  } catch {
    return fail('Anda tidak memiliki akses mengelola channel kantor.');
  }

  try {
    const short = await igExchangeCode(code);
    const long = await igExchangeLongLived(short.access_token);
    const me = await getIgMe(long.access_token);
    const igId = String(me.id);
    const orgId = state.orgId;
    const expiresAt = long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null;

    const igChannel = await prisma.channel.upsert({
      where: { organizationId_type: { organizationId: orgId, type: 'INSTAGRAM' } },
      update: { status: 'CONNECTED' },
      create: { organizationId: orgId, type: 'INSTAGRAM', name: 'Instagram', status: 'CONNECTED' },
    });
    const credentials = JSON.stringify({
      igUserToken: long.access_token,
      igId,
      username: me.username,
      tokenExpiresAt: expiresAt ? expiresAt.toISOString() : null,
    });
    await prisma.channelAccount.upsert({
      where: { id: `meta-ig-direct-${orgId}-${igId}` },
      update: {
        displayName: `@${me.username}`,
        externalId: igId,
        credentials,
        status: 'CONNECTED',
        connectedAt: new Date(),
        lastError: null,
      },
      create: {
        id: `meta-ig-direct-${orgId}-${igId}`,
        organizationId: orgId,
        channelId: igChannel.id,
        displayName: `@${me.username}`,
        externalId: igId,
        credentials,
        status: 'CONNECTED',
        connectedAt: new Date(),
      },
    });

    await audit({
      organizationId: orgId,
      userId: state.userId,
      action: 'META_IG_DIRECT_CONNECT',
      module: 'CHANNELS',
      description: `Menghubungkan Instagram langsung (@${me.username}) via Instagram Login`,
      ipAddress: getClientIp(req),
    });

    return NextResponse.redirect(`${appBase}/channels?instagram_connected=1`);
  } catch (e: any) {
    return fail(e.message || 'Gagal menyelesaikan login Instagram.');
  }
}
