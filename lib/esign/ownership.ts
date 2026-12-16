// K-30 (Fase 4 audit 2026-12-16): ESIGN_MANAGE/ESIGN_CREATE tidak
// lagi cukup untuk memutasi dokumen milik orang lain. Mutasi hanya
// untuk pembuat dokumen (createdById), OWNER/ADMIN kantor (role
// segar dari DB), atau Administrator Pusat. Dokumen lama tanpa
// createdById hanya bisa dimutasi OWNER/ADMIN/super (fail-closed).
import { getFreshMemberRoleName, type AuthContext } from '@/lib/auth-helpers';
import { apiErr } from '@/lib/utils';

export async function assertEsignDocumentOwner(
  ctx: AuthContext,
  doc: { createdById?: string | null },
): Promise<void> {
  if (ctx.isSuperAdmin) return;
  if (doc.createdById && doc.createdById === ctx.userId) return;
  const role = await getFreshMemberRoleName(ctx);
  if (role === 'OWNER' || role === 'ADMIN') return;
  throw apiErr(
    'Dokumen ini dibuat pengguna lain. Hanya pembuat dokumen atau OWNER/ADMIN yang dapat mengubahnya.',
    403,
  );
}
