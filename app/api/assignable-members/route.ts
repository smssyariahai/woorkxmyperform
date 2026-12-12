import { prisma } from '@/lib/db';
import { apiOk, apiErr } from '@/lib/utils';
import { listAssignableMembers } from '@/lib/crm/assignment';
import { requireSharedView } from '@/lib/crm/permissions';

export const dynamic = 'force-dynamic';

/**
 * GET /api/assignable-members?for=crm|inbox — anggota kantor aktif yang
 * bisa jadi pemilik pelanggan / agen percakapan (pola bersama
 * lib/crm/assignment.ts). Izin mengikuti permukaan: CRM_VIEW /
 * INBOX_VIEW (modul chat) — bukan TEAM_MANAGE seperti /api/team, karena
 * pemilih owner/agen dipakai pengguna CRM/Inbox biasa.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSharedView(req);
    return apiOk(await listAssignableMembers(prisma, ctx.organizationId));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar anggota.', 500);
  }
}
