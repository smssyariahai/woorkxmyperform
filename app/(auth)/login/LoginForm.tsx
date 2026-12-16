'use client';

import { useEffect, useState } from 'react';
import { signIn, getSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { toast } from 'sonner';
import { loginSchema, type LoginInput } from '@/lib/validation';
import { Button } from '@/components/ui/button';
import { Input, Field, PasswordInput } from '@/components/ui/input';
import { Logo } from '@/components/ui/primitives';
import { ArrowLeft } from 'lucide-react';
import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { useAuthConfig } from '@/components/auth/useAuthConfig';
import { safeCallbackUrl } from '@/lib/safe-redirect';

const OAUTH_ERRORS: Record<string, string> = {
  OAuthSignin: 'Gagal memulai login Google. Coba lagi.',
  OAuthCallback: 'Gagal menyelesaikan login Google. Coba lagi.',
  OAuthCreateAccount: 'Gagal membuat akun dari Google.',
  CallbackRouteError: 'Terjadi kesalahan saat login Google.',
  AccessDenied: 'Akses ditolak. Akun Anda mungkin nonaktif.',
  OAuthAccountNotLinked: 'Email ini sudah terdaftar. Masuk dengan password lalu hubungkan akun Google.',
};

export function LoginForm() {
  const searchParams = useSearchParams();
  // K-10: hanya path internal; URL eksternal/protocol-relative/javascript: jatuh ke /dashboard.
  const callbackUrl = safeCallbackUrl(searchParams.get('callbackUrl'), '/dashboard');
  const oauthError = searchParams.get('error');
  const [serverError, setServerError] = useState(
    oauthError ? OAUTH_ERRORS[oauthError] ?? 'Login Google gagal. Coba lagi.' : ''
  );
  const [wrongDoor, setWrongDoor] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const authCfg = useAuthConfig();
  const googleEnabled = authCfg?.googleEnabled ?? false;
  const turnstileSiteKey = authCfg?.turnstileSiteKey ?? null;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  // Login selalu mulai dengan semua seksi sidebar terlipat — hapus status
  // lipat tersimpan dari sesi sebelumnya (kunci yang sama dipakai Sidebar).
  useEffect(() => {
    try {
      sessionStorage.removeItem('woork-sidebar-sections');
    } catch {
      /* abaikan */
    }
  }, []);

  async function onSubmit(data: LoginInput) {
    setServerError('');
    setWrongDoor(false);
    if (turnstileSiteKey && !turnstileToken) {
      setServerError('Mohon selesaikan verifikasi keamanan terlebih dahulu.');
      return;
    }
    const res = await signIn('credentials', {
      ...data,
      loginType: 'office',
      rememberMe: rememberMe ? 'true' : 'false',
      turnstileToken: turnstileToken ?? '',
      redirect: false,
    });
    if (res?.error) {
      // Kode 'wrong-door-admin' hanya muncul bila password BENAR tapi akun
      // ini akun Administrator WOORK — arahkan ke pintu yang benar.
      if ((res as any)?.code === 'wrong-door-admin') {
        setWrongDoor(true);
        setServerError('Akun Administrator WOORK login lewat /admin.');
        return;
      }
      setServerError('Email atau password salah.');
      return;
    }
    toast.success('Selamat datang kembali!');
    // LAPISAN D: tenant yang belum ACTIVE (masih provisioning / gagal)
    // diarahkan ke /provisioning, bukan ke dashboard. Status dibawa token
    // dari authorize (kredensial). Bila status tidak ada di sesi (mis.
    // login Google — tombol Google memakai redirect penuh), backstop root
    // layout yang mengarahkan; karena itu di sini hanya redirect bila
    // statusnya JELAS bukan ACTIVE.
    const fresh = await getSession();
    const tenantCode = (fresh?.user as any)?.tenantCode as string | undefined;
    const tenantStatus = (fresh?.user as any)?.tenantStatus as string | undefined;
    // Login-lihat-status: pendaftar pending diarahkan ke halaman Status
    // Pendaftaran (bukan dashboard) — middleware juga memblokir halaman
    // lain untuk sesi seperti ini.
    if ((fresh?.user as any)?.pendingRegistrationId) {
      window.location.href = '/register/status';
      return;
    }
    // Navigasi PENUH (bukan router.push): cookie sesi yang baru dipasang
    // dijamin dibaca segar oleh server — tidak ada sisa cache router /
    // useSession lama yang membuat login terasa "tidak masuk".
    if (tenantCode && tenantStatus && tenantStatus !== 'ACTIVE') {
      window.location.href = `/provisioning?tenant=${tenantCode}`;
      return;
    }
    window.location.href = callbackUrl;
  }

  return (
    <div>
      <Link
        href="/"
        className="mb-6 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-muted transition-colors hover:text-brand"
      >
        <ArrowLeft className="h-4 w-4" /> Kembali ke beranda
      </Link>
      <div className="mb-8 hidden lg:block">
        <Link href="/" aria-label="WOORK — beranda">
          <Logo />
        </Link>
      </div>
      <h1 className="text-[24px] font-bold text-ink">Selamat datang kembali</h1>
      <p className="mt-1 text-sm text-muted">Masuk ke workspace Anda</p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-4" noValidate>
        {serverError && (
          <div className="rounded-input border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-danger" role="alert">
            {serverError}{' '}
            {wrongDoor && (
              <Link href="/admin" className="font-semibold underline">
                Buka login Administrator
              </Link>
            )}
          </div>
        )}
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" placeholder="nama@perusahaan.com" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <PasswordInput placeholder="••••••••" autoComplete="current-password" {...register('password')} />
        </Field>

        <div className="flex items-center justify-between text-[13px]">
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-muted">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-5 w-5 rounded accent-[#0670E8]"
            />
            Ingat saya selama 30 hari
          </label>
          <Link href="/forgot-password" className="inline-flex min-h-11 items-center font-semibold text-brand-700 hover:underline">
            Lupa password?
          </Link>
        </div>

        {turnstileSiteKey && (
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            onVerify={setTurnstileToken}
            onExpire={() => setTurnstileToken(null)}
          />
        )}

        <Button type="submit" loading={isSubmitting} className="w-full !py-3">
          Masuk
        </Button>
      </form>

      {googleEnabled && (
        <>
          <div className="my-6 flex items-center gap-3 text-[12px] text-muted">
            <span className="h-px flex-1 bg-line" /> atau <span className="h-px flex-1 bg-line" />
          </div>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => signIn('google', { callbackUrl })}
          >
            Masuk dengan Google
          </Button>
        </>
      )}

      <p className="mt-8 text-center text-[13px] text-muted">
        Belum memiliki akun?{' '}
        <Link href="/register" className="font-semibold text-brand hover:underline">
          Daftar sekarang
        </Link>
      </p>
      <p className="mt-3 text-center text-[13px] text-muted">
        Login sebagai Administrator WOORK?{' '}
        <Link href="/admin" className="font-semibold text-brand hover:underline">
          Buka login admin
        </Link>
      </p>
    </div>
  );
}
