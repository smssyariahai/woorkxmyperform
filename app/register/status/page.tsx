'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/primitives';
import { apiJson } from '@/lib/calendar/client';
import { BUSINESS_TYPE_LABEL } from '@/lib/perusahaan/constants';

interface RegistrationStatus {
  id: string;
  companyName: string;
  status: string;
  decisionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** Jenis Usaha ('UMKM' | 'BADAN_USAHA'); null = pendaftaran lama. */
  businessType?: string | null;
  /** Bentuk badan usaha — fallback label Jenis Usaha bila businessType null. */
  legalEntityType?: string | null;
  /** Token status — dipakai tautan kirim ulang (mode login). */
  statusToken?: string | null;
  /** Fase 6: pendaftar membuat kata sandi (bisa langsung masuk). */
  hasPassword?: boolean;
}

/** Label Jenis Usaha: dari businessType; pendaftaran lama diturunkan dari legalEntityType. */
function jenisUsahaLabel(d: RegistrationStatus): string | null {
  if (d.businessType === 'UMKM' || d.businessType === 'BADAN_USAHA') {
    return BUSINESS_TYPE_LABEL[d.businessType];
  }
  if (d.legalEntityType === 'Perseorangan') return BUSINESS_TYPE_LABEL.UMKM;
  if (d.legalEntityType) return BUSINESS_TYPE_LABEL.BADAN_USAHA;
  return null;
}

const STATUS_META: Record<string, { label: string; badge: string; title: string; desc: string }> = {
  PENDING_VERIFICATION: {
    label: 'Menunggu Verifikasi',
    badge: 'bg-amber-100 text-amber-800',
    title: 'Pendaftaran Anda sedang diverifikasi',
    desc: 'Master akan memeriksa data dan dokumen perusahaan Anda. Anda dapat mengecek status pendaftaran kapan saja lewat tautan ini — tidak perlu login.',
  },
  NEEDS_REVISION: {
    label: 'Perlu Perbaikan',
    badge: 'bg-amber-100 text-amber-800',
    title: 'Pendaftaran Anda perlu diperbaiki',
    desc: 'Master meminta perbaikan pada pendaftaran Anda. Perbaiki data yang disebutkan di bawah ini, lalu kirim ulang pendaftaran Anda.',
  },
  REJECTED: {
    label: 'Ditolak',
    badge: 'bg-red-100 text-danger',
    title: 'Pendaftaran Anda ditolak',
    desc: 'Master menolak pendaftaran ini dengan alasan di bawah. Anda dapat mendaftar ulang dari awal dengan data yang sudah diperbaiki.',
  },
  APPROVED: {
    label: 'Disetujui',
    badge: 'bg-emerald-100 text-emerald-800',
    title: 'Pendaftaran Anda disetujui',
    desc: 'Selamat! Workspace perusahaan Anda sudah dibuat. Masuk dengan email dan kata sandi yang Anda buat saat mendaftar — bila Anda tidak membuat kata sandi, atur dulu lewat lupa-password.',
  },
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return iso;
  }
}

function StatusInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: session, status: sessionStatus, update } = useSession();
  const ref = params.get('ref') ?? '';
  const token = params.get('token') ?? '';
  // Mode login (2026-12-03): tanpa ref/token, pendaftar yang login memakai
  // sesi pending-nya; status diambil dari /api/registrations/mine.
  const loginMode = !ref && !token;
  const [data, setData] = useState<RegistrationStatus | null>(null);
  const [usedToken, setUsedToken] = useState(token);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!loginMode) {
      if (!ref || !token) {
        setError('Tautan status tidak lengkap. Buka tautan status yang Anda terima setelah mendaftar.');
        setLoading(false);
        return;
      }
      apiJson<RegistrationStatus>(`/api/public/registrations/${encodeURIComponent(ref)}?token=${encodeURIComponent(token)}`)
        .then((d) => { setData(d); setUsedToken(token); })
        .catch(() => setError('Pendaftaran tidak ditemukan atau tautan sudah tidak berlaku.'))
        .finally(() => setLoading(false));
      return;
    }
    // Mode login: tunggu sesi selesai dimuat.
    if (sessionStatus === 'loading') return;
    if (!(session?.user as any)?.pendingRegistrationId) {
      if (sessionStatus === 'authenticated') {
        // Pengguna biasa (bukan pendaftar pending) — status pendaftaran
        // bukan untuknya; kembali ke dashboard.
        router.replace('/dashboard');
        return;
      }
      setError('Masuk dulu dengan email dan kata sandi yang Anda buat saat mendaftar, atau buka tautan status di email Anda.');
      setLoading(false);
      return;
    }
    apiJson<RegistrationStatus>('/api/registrations/mine')
      .then((d) => { setData(d); if (d.statusToken) setUsedToken(d.statusToken); })
      .catch(() => setError('Pendaftaran tidak ditemukan.'))
      .finally(() => setLoading(false));
  }, [loginMode, ref, token, session, sessionStatus, router]);

  const meta = data ? STATUS_META[data.status] : null;
  // Mode login: deskripsi "lewat tautan ini — tidak perlu login" tidak
  // berlaku (pengguna memang sudah login).
  const desc =
    loginMode && data?.status === 'PENDING_VERIFICATION'
      ? 'Master akan memeriksa data dan dokumen perusahaan Anda. Anda dapat mengecek status ini kapan saja setelah masuk.'
      : meta?.desc;

  return (
    <div>
      <div className="mb-8 hidden lg:block">
        <Logo />
      </div>
      <h1 className="text-[24px] font-bold text-ink">Status Pendaftaran</h1>

      {loading && <p className="mt-8 text-sm text-muted">Memuat status pendaftaran…</p>}

      {!loading && error && (
        <div className="mt-8 rounded-input border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-danger" role="alert">
          {error}
        </div>
      )}

      {!loading && data && meta && (
        <div className="mt-8 space-y-4">
          <span className={'inline-block rounded-full px-3 py-1 text-[12px] font-bold ' + meta.badge}>
            {meta.label}
          </span>
          <h2 className="text-[16px] font-bold text-ink">{meta.title}</h2>
          <p className="text-[13px] text-muted">{desc}</p>
          <div className="rounded-input border border-line px-4 py-3 text-[13px] space-y-1">
            <p className="flex justify-between"><span className="text-muted">Perusahaan</span><span className="font-semibold text-ink">{data.companyName}</span></p>
            {jenisUsahaLabel(data) && (
              <p className="flex justify-between"><span className="text-muted">Jenis Usaha</span><span className="font-semibold text-ink">{jenisUsahaLabel(data)}</span></p>
            )}
            <p className="flex justify-between"><span className="text-muted">Didaftarkan</span><span className="font-semibold text-ink">{formatDate(data.createdAt)}</span></p>
            {data.decidedAt && (
              <p className="flex justify-between"><span className="text-muted">Diputuskan</span><span className="font-semibold text-ink">{formatDate(data.decidedAt)}</span></p>
            )}
          </div>
          {data.decisionReason && (
            <div className="rounded-input bg-canvas px-4 py-3 text-[13px]">
              <p className="font-bold text-ink">Catatan Master</p>
              <p className="mt-1 text-muted">{data.decisionReason}</p>
            </div>
          )}
          {(data.status === 'PENDING_VERIFICATION' || data.status === 'APPROVED') && (
            <div className="rounded-input border border-line bg-canvas px-4 py-3 text-[13px]">
              <p className="font-bold text-ink">Langkah berikutnya: Pembayaran</p>
              <p className="mt-1 text-muted">
                {data.status === 'APPROVED'
                  ? 'Invoice pertama untuk paket yang Anda pilih sudah dibuat dan dikirim ke email Anda. Bayar dengan transfer bank — total transfer sudah termasuk kode unik — lalu laporkan pembayaran di menu Langganan. Modul paket Anda dibuka setelah tim WOORK memvalidasi pembayaran.'
                  : 'Setelah pendaftaran disetujui, invoice pertama untuk paket yang Anda pilih langsung dibuat dan dikirim ke email Anda. Bayar dengan transfer bank — total transfer sudah termasuk kode unik. Setelah masuk, tagihan dapat dilihat di menu Langganan.'}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-3 pt-2">
            {data.status === 'APPROVED' && !loginMode && (
              <Link href="/login">
                <Button className="w-full !py-3">Masuk ke WOORK</Button>
              </Link>
            )}
            {/* Mode login + disetujui: akun ini sudah Owner. Sebelum
                navigasi, paksa update sesi dulu — update() menjalankan
                jwt callback yang menaikkan sesi pending jadi sesi tenant
                dan memperbarui cookie; tanpa ini middleware masih
                membaca flag pending lama dan mengembalikan ke sini. */}
            {data.status === 'APPROVED' && loginMode && (
              <Button className="w-full !py-3" onClick={async () => { try { await update(); } catch { /* lanjut saja — middleware yang menilai */ } window.location.href = '/dashboard'; }}>
                Masuk ke Dashboard
              </Button>
            )}
            {data.status === 'NEEDS_REVISION' && (
              <Link href={`/register/resubmit?ref=${encodeURIComponent(data.id)}&token=${encodeURIComponent(usedToken)}`}>
                <Button className="w-full !py-3">Perbaiki &amp; Kirim Ulang</Button>
              </Link>
            )}
            {(data.status === 'NEEDS_REVISION' || data.status === 'REJECTED') && (
              <Link href="/register">
                <Button className="w-full !py-3">Daftar Ulang</Button>
              </Link>
            )}
            {loginMode ? (
              <button
                type="button"
                onClick={() => void signOut({ callbackUrl: '/login' })}
                className="text-center text-[13px] font-semibold text-brand hover:underline"
              >
                Keluar
              </button>
            ) : (
              <Link href="/login" className="text-center text-[13px] font-semibold text-brand hover:underline">
                Sudah memiliki akun? Masuk
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function RegistrationStatusPage() {
  return (
    <Suspense fallback={<p className="mt-8 text-sm text-muted">Memuat status pendaftaran…</p>}>
      <StatusInner />
    </Suspense>
  );
}
