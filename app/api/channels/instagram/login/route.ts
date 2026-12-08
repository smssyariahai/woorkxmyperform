import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-helpers';
import { apiErr } from '@/lib/utils';
import { instagramConfigured, igAuthUrl } from '@/lib/meta-instagram';
import { signState } from '@/lib/oauth-state';

export const dynamic = 'force-dynamic';

/**
 * GET /api/channels/instagram/login
 * Mulai Instagram Login LANGSUNG — redirect ke dialog otorisasi instagram.com.
 * Jalur BARU, di samping jalur lama via Halaman Facebook (/api/channels/meta/login).
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    if (!instagramConfigured()) {
      return apiErr('Integrasi Instagram belum dikonfigurasi (INSTAGRAM_APP_ID/SECRET).', 500);
    }
    const state = signState({
      orgId: ctx.organizationId,
      userId: ctx.userId,
      provider: 'instagram-direct',
    });
    const url = igAuthUrl(state);
    return NextResponse.redirect(url);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memulai login Instagram.', 500);
  }
}
