import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { approveRegistration } from '@/lib/tenant/registration-review';
import { RegistrationError } from '@/lib/tenant/tenant-registration';

export const dynamic = 'force-dynamic';

/**
 * POST /api/super/registrations/[id]/approve — setujui pendaftaran
 * (guard MANAGE). Membuat tenant + admin pertama via registerCompany,
 * menimpa Subscription dengan paket pendaftaran.
 */
export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  try {
    const ctx = await requirePlatformPermission(
      'PLATFORM_REGISTRATIONS_MANAGE',
      req,
    );
    const result = await approveRegistration(params.id, ctx.userId);
    const emailNote = result.email?.ok
      ? `Email pemberitahuan disetujui sudah dikirim ke ${result.email.to}.`
      : `Email pemberitahuan disetujui TIDAK terkirim (${result.email?.reason === 'not_configured' ? 'SMTP belum diatur di Pengaturan Sistem' : 'gagal dikirim'}) — beri tahu PIC secara manual.`;
    return apiOk({
      ...result,
      // Fase 6 (perbaikan pasca-verifikasi): catatan menyesuaikan fakta —
      // bila pendaftar membuat password dan password itu benar-benar dipakai,
      // admin bisa langsung masuk; bila tidak, tetap jalur lupa-password.
      // Email keputusan kini dikirim ke PIC (lihat result.email).
      invitationNote: result.passwordReady
        ? `Akun Client Admin ${result.adminEmail} dibuat dengan kata sandi yang dibuat saat pendaftaran — admin bisa langsung masuk dengan kata sandi itu (atau atur ulang lewat /forgot-password bila lupa). ${emailNote}`
        : `Akun Client Admin ${result.adminEmail} dibuat tanpa password — petunjuk mengatur password lewat /forgot-password sudah dikirim lewat email ke PIC. ${emailNote}`,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e instanceof RegistrationError) {
      return apiErr(e.message, e.status);
    }
    console.error('[super/registrations/[id]/approve] POST gagal:', e);
    return apiErr('Persetujuan gagal diproses. Silakan coba lagi.', 500);
  }
}
