'use client';

/**
 * Halaman verifikasi email pendaftaran Jalur A (K-5 Fase 2 audit).
 * Token dari tautan email dikirim via POST saat pengguna menekan
 * tombol — bukan otomatis saat halaman dibuka, agar pemindai tautan
 * email tidak mengonsumsi token. Sukses -> halaman provisioning.
 */
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/primitives';
import { CheckCircle2, MailCheck } from 'lucide-react';

function VerifyEmailInner() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get('token') ?? '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function verify() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/public/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        throw new Error(j?.message || 'Verifikasi gagal. Silakan coba lagi.');
      }
      setDone(true);
      const tenantCode = j.data?.tenantCode as string | undefined;
      setTimeout(() => {
        router.push(tenantCode ? `/provisioning?tenant=${tenantCode}` : '/login');
      }, 1200);
    } catch (e: any) {
      setError(e?.message || 'Verifikasi gagal. Silakan coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-8 hidden lg:block">
        <Logo />
      </div>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
        {done ? <CheckCircle2 className="h-6 w-6" /> : <MailCheck className="h-6 w-6" />}
      </div>
      <h1 className="text-[24px] font-bold text-ink">Verifikasi email Anda</h1>
      <p className="mt-2 text-[14px] leading-relaxed text-slate-500">
        {done
          ? 'Email terverifikasi. Kantor Anda sedang dibuat — Anda akan diarahkan ke halaman statusnya.'
          : 'Tekan tombol di bawah untuk membuktikan email ini milik Anda. Kantor Anda baru dibuat setelah verifikasi ini.'}
      </p>
      {!token && (
        <p className="mt-4 rounded-input border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-danger">
          Tautan verifikasi tidak lengkap. Buka tautan dari email Anda, atau daftar ulang.
        </p>
      )}
      {error && (
        <p className="mt-4 rounded-input border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-danger">
          {error}
        </p>
      )}
      {!done && (
        <Button
          className="mt-6 w-full"
          disabled={!token || busy}
          onClick={verify}
        >
          {busy ? 'Memverifikasi…' : 'Verifikasi & buat kantor saya'}
        </Button>
      )}
      <p className="mt-6 text-[13px] text-slate-500">
        Sudah punya akun?{' '}
        <Link href="/login" className="font-semibold text-brand-600">
          Masuk
        </Link>
      </p>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmailInner />
    </Suspense>
  );
}
