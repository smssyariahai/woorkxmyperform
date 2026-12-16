'use client';

import { useRouter } from 'next/navigation';
import { PublicCompanyWizard } from '@/components/auth/PublicCompanyWizard';

/**
 * Wizard publik 5 langkah (Fase 6 Company Management 2.1, Q4): Akun Master,
 * Perusahaan, Dokumen, Paket, Review. Alternatif baru untuk /register
 * (5 langkah, tetap live) — dibangun dari komponen tab /perusahaan.
 * Setelah kirim, arahkan ke halaman status yang sama dengan /register.
 * K-13: statusToken null (dedup) -> halaman status tanpa token
 * (pendaftar login untuk melihat statusnya).
 */
export default function DaftarPerusahaanPage() {
  const router = useRouter();
  return (
    <PublicCompanyWizard
      onSuccess={(data) =>
        router.push(
          data.statusToken
            ? `/register/status?ref=${encodeURIComponent(data.registrationId)}&token=${encodeURIComponent(data.statusToken)}`
            : '/register/status',
        )}
    />
  );
}
