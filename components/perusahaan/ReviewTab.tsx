'use client';

// Tab Review (Fase 2 Company Management 2.1) — ringkasan per seksi dari
// data nyata profil + tombol Ubah ke tab terkait. Pola ReviewSection /
// ReviewRow dari components/auth/RegistrationForm.tsx dan
// components/super/OfficeWizard.tsx (judul + tombol Ubah di kanan).

import Link from 'next/link';
import {
  BUSINESS_TYPE_LABEL,
  docTypesFor,
  entityFormLabelFor,
  industryLabelFor,
} from '@/lib/perusahaan/constants';
import type { ProfileData } from './PerusahaanClient';

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="break-words text-right font-medium text-ink">{value}</span>
    </p>
  );
}

function ReviewSection({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-input border border-line p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[14px] font-bold text-ink">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          className="text-[13px] font-semibold text-brand hover:underline"
        >
          Ubah
        </button>
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

const VERIFICATION_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Menunggu verifikasi Master',
  NEEDS_REVISION: 'Perlu revisi',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
};

type TabKey = 'master' | 'perusahaan' | 'dokumen' | 'paket' | 'review';

export function ReviewTab({
  profile,
  onNavigate,
}: {
  profile: ProfileData;
  onNavigate: (tab: TabKey) => void;
}) {
  const org = profile.organization;
  const tax = profile.tax;
  const master = profile.masterAccount;
  const c = profile.completeness;
  const sub = profile.subscription;

  const addressParts = [org.address, org.village, org.district, org.city, org.province]
    .filter((x) => x && x.trim().length > 0)
    .join(', ');
  const location =
    org.latitude !== null && org.longitude !== null
      ? `${org.latitude.toFixed(6)}, ${org.longitude.toFixed(6)}`
      : '—';

  const defs = docTypesFor(org.businessType);
  const uploadedTypes = new Set(profile.documents.map((d) => d.docType));

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-6">
        <h2 className="text-base font-semibold text-ink">Review Profil Perusahaan</h2>
        <p className="mt-0.5 text-sm text-muted">
          Ringkasan seluruh data perusahaan. Kelengkapan saat ini {c.percent}% (
          {c.status === 'LENGKAP' ? 'Lengkap' : 'Belum Lengkap'}
          {c.missing.length > 0 ? ` — masih kurang: ${c.missing.join(', ')}` : ''}).
        </p>
      </div>

      <div className="card p-4 sm:p-6 space-y-3">
        <ReviewSection title="Akun Master" onEdit={() => onNavigate('master')}>
          <ReviewRow label="Nama lengkap" value={master?.name ?? '—'} />
          <ReviewRow label="Email" value={master?.email ?? '—'} />
          <ReviewRow label="Jabatan" value={master?.jobTitle ?? '—'} />
          <ReviewRow label="Nomor HP PIC" value={master?.phone ?? '—'} />
        </ReviewSection>

        <ReviewSection title="Informasi Perusahaan" onEdit={() => onNavigate('perusahaan')}>
          <ReviewRow label="Nama perusahaan" value={org.name || '—'} />
          <ReviewRow label="Telepon perusahaan" value={org.phone ?? '—'} />
          <ReviewRow
            label="Jenis usaha"
            value={org.businessType ? (BUSINESS_TYPE_LABEL[org.businessType as keyof typeof BUSINESS_TYPE_LABEL] ?? org.businessType) : '—'}
          />
          <ReviewRow
            label="Bentuk badan usaha"
            value={entityFormLabelFor(org.entityForm) ?? '—'}
          />
          <ReviewRow
            label="Industri"
            value={industryLabelFor(org.industry, org.customIndustryName) ?? '—'}
          />
          <ReviewRow label="Email perusahaan" value={org.email ?? '—'} />
          <ReviewRow label="Alamat" value={addressParts || '—'} />
          <ReviewRow label="Kode pos" value={org.postalCode ?? '—'} />
          <ReviewRow label="Lokasi kantor pusat" value={location} />
          <ReviewRow label="Logo" value={org.logoPath ? 'Terunggah' : 'Belum ada'} />
        </ReviewSection>

        <ReviewSection title="Informasi Pajak" onEdit={() => onNavigate('perusahaan')}>
          <ReviewRow label="NPWP 15 digit" value={tax?.npwp15 ?? '—'} />
          <ReviewRow label="NPWP 16 digit" value={tax?.npwp16 ?? '—'} />
          <ReviewRow label="Tanggal terdaftar PKP" value={tax?.taxDate ?? '—'} />
          <ReviewRow label="Nama wajib pajak" value={tax?.taxpayerName ?? '—'} />
          <ReviewRow label="Wajib pajak NPWP" value={tax ? (tax.isTaxpayer ? 'Ya' : 'Tidak') : '—'} />
        </ReviewSection>

        <ReviewSection title="Dokumen Perusahaan" onEdit={() => onNavigate('dokumen')}>
          {defs.length === 0 && (
            <ReviewRow label="Dokumen" value="Pilih jenis usaha dulu untuk melihat daftar dokumen." />
          )}
          {defs.map((def) => (
            <ReviewRow
              key={def.key}
              label={`${def.label}${def.required ? ' (wajib)' : ''}`}
              value={uploadedTypes.has(def.key) ? 'Terunggah' : 'Belum diunggah'}
            />
          ))}
          <ReviewRow label="Total dokumen" value={`${profile.documents.length} file`} />
        </ReviewSection>

        <ReviewSection title="Paket & Langganan" onEdit={() => onNavigate('paket')}>
          <ReviewRow label="Tier pengguna" value={sub?.userTierName ?? '—'} />
          <ReviewRow label="Tier storage" value={sub?.storageTierName ?? '—'} />
          <ReviewRow
            label="Modul aktif"
            value={sub && sub.moduleNames.length > 0 ? sub.moduleNames.join(', ') : '—'}
          />
          <ReviewRow
            label="Siklus pembayaran"
            value={sub?.billingCycle === 'YEARLY' ? 'Tahunan' : sub?.billingCycle === 'MONTHLY' ? 'Bulanan' : '—'}
          />
          <ReviewRow label="Status langganan" value={sub?.lifecycleStatus ?? '—'} />
          <ReviewRow
            label="Status verifikasi"
            value={
              profile.verification
                ? (VERIFICATION_LABEL[profile.verification.status] ?? profile.verification.status)
                : 'data belum tersedia'
            }
          />
        </ReviewSection>
      </div>

      {/* Fase 6: langkah berikutnya yang nyata — pembayaran via /langganan
          (invoice + transfer bank + kode unik). Bukan checkout online. */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div>
          <h2 className="text-base font-semibold text-ink">Lanjutkan ke Pembayaran</h2>
          <p className="mt-0.5 text-sm text-muted">
            Lihat invoice yang belum dibayar dan bayar dengan transfer bank (total
            transfer sudah termasuk kode unik) di halaman Langganan.
          </p>
        </div>
        <Link href="/langganan" className="btn-primary !py-2 text-[13px]">
          Lanjutkan ke Pembayaran
        </Link>
      </div>
    </div>
  );
}
