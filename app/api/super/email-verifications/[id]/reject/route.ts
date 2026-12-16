import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { rejectPendingCompanyRegistration } from '@/lib/tenant/email-verification';

export const dynamic = 'force-dynamic';

/** POST — tolak/hapus pendaftaran Jalur A yang menunggu verifikasi. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_MANAGE', req);
    const removed = await rejectPendingCompanyRegistration(params.id);
    if (!removed) return apiErr('Pendaftaran tidak ditemukan.', 404);
    return apiOk({ removed: true });
  } catch (e) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menolak pendaftaran.', 500);
  }
}
