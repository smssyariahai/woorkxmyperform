// Kartu verifikasi perusahaan + kuota storage — WOORK Company Management
// 2.1, Fase 5 (Q10 + Q11). Dipakai tab Dokumen (/perusahaan).
//
// - Status verifikasi perusahaan aktif + tombol "Ajukan Verifikasi"
//   (POST /api/perusahaan/verifikasi/submit; syarat profil LENGKAP —
//   server yang menolak bila belum lengkap, dengan daftar kekurangan).
// - Catatan Master terakhir (bila PERLU_PERBAIKAN / DITOLAK) + riwayat
//   review (5 terakhir).
// - Kuota storage agregat (dokumen + E-Arsip + media website) vs tier paket.
'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatBytes } from '@/lib/perusahaan/constants';
import { apiJson } from './PerusahaanClient';

// Label status — salinan COMPANY_VERIFICATION_LABEL di
// lib/perusahaan/company-verification.ts (lib server; komponen client
// tidak boleh meng-import lib server).
const COMPANY_VERIFICATION_LABEL: Record<string, string> = {
  BELUM_DIAJUKAN: 'Belum diajukan',
  MENUNGGU_VERIFIKASI: 'Menunggu verifikasi Master',
  TERVERIFIKASI: 'Terverifikasi',
  PERLU_PERBAIKAN: 'Perlu perbaikan',
  DITOLAK: 'Ditolak',
};

type CompanyVerificationStatus = keyof typeof COMPANY_VERIFICATION_LABEL;

const REVIEW_ACTION_LABEL: Record<string, string> = {
  SUBMIT: 'Diajukan',
  RESUBMIT: 'Diajukan ulang',
  APPROVE: 'Disetujui',
  REJECT: 'Ditolak',
  REQUEST_REVISION: 'Diminta perbaikan',
  REPLACE: 'Diganti (versi baru)',
};

const STATUS_BADGE: Record<string, string> = {
  BELUM_DIAJUKAN: 'badge-gray',
  MENUNGGU_VERIFIKASI: 'badge-blue',
  TERVERIFIKASI: 'badge-green',
  PERLU_PERBAIKAN: 'badge-amber',
  DITOLAK: 'badge-red',
};

interface VerificationView {
  status: CompanyVerificationStatus;
  reviews: {
    id: string;
    documentId: string | null;
    docType: string | null;
    action: string;
    reviewerId: string | null;
    note: string | null;
    createdAt: string;
  }[];
}

interface QuotaView {
  usedBytes: number;
  documentsBytes: number;
  archiveBytes: number;
  mediaBytes: number;
  quotaBytes: number | null;
  tierName: string | null;
}

export function CompanyVerificationCard({
  canManage,
  onChanged,
}: {
  canManage: boolean;
  onChanged: () => void;
}) {
  const [verification, setVerification] = useState<VerificationView | null>(null);
  const [quota, setQuota] = useState<QuotaView | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const v = await apiJson<VerificationView>('/api/perusahaan/verifikasi');
      setVerification(v);
    } catch {
      // Biarkan kartu menampilkan "data belum tersedia" — submit tetap
      // bisa dicoba (server yang memutuskan).
    }
    try {
      const q = await apiJson<QuotaView>('/api/perusahaan/storage-quota');
      setQuota(q);
    } catch {
      // Kuota opsional — jangan gagalkan kartu.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    if (!confirm('Ajukan verifikasi perusahaan ke Master? Dokumen akan dinilai oleh Master.')) {
      return;
    }
    setSubmitting(true);
    try {
      const data = await apiJson<{ verificationStatus: string; resubmitted: boolean }>(
        '/api/perusahaan/verifikasi/submit',
        { method: 'POST' },
      );
      toast.success(
        data.resubmitted
          ? 'Verifikasi diajukan ulang ke Master.'
          : 'Verifikasi diajukan ke Master.',
      );
      await load();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengajukan verifikasi.');
    } finally {
      setSubmitting(false);
    }
  }

  const status = verification?.status ?? 'BELUM_DIAJUKAN';
  const canSubmit =
    canManage &&
    (status === 'BELUM_DIAJUKAN' || status === 'PERLU_PERBAIKAN' || status === 'DITOLAK');
  const latestDecision = verification?.reviews.find(
    (r) => r.action === 'REQUEST_REVISION' || r.action === 'REJECT',
  );
  const quotaPct =
    quota && quota.quotaBytes ? Math.min(100, Math.round((quota.usedBytes / quota.quotaBytes) * 100)) : null;

  return (
    <div className="card p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Verifikasi Perusahaan</h2>
          <p className="mt-0.5 text-sm text-muted">
            Ajukan dokumen legalitas ke Master untuk diverifikasi. Master menilai tiap dokumen —
            keputusan dan catatannya tampil di bawah.
          </p>
        </div>
        <span className={STATUS_BADGE[status] ?? 'badge-gray'}>
          {COMPANY_VERIFICATION_LABEL[status] ?? status}
        </span>
      </div>

      {latestDecision?.note && (status === 'PERLU_PERBAIKAN' || status === 'DITOLAK') && (
        <p className="rounded-input border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
          Catatan Master: {latestDecision.note}
        </p>
      )}

      {status === 'MENUNGGU_VERIFIKASI' && (
        <p className="text-sm text-muted">
          Pengajuan Anda sedang dinilai Master. Bila ada dokumen yang perlu diperbaiki, statusnya
          berubah dan catatannya tampil di sini — unggah ulang dokumen tersebut lalu ajukan kembali.
        </p>
      )}

      {canSubmit && (
        <button type="button" className="btn-primary" onClick={() => void submit()} disabled={submitting}>
          {submitting
            ? 'Mengajukan…'
            : status === 'BELUM_DIAJUKAN'
              ? 'Ajukan Verifikasi ke Master'
              : 'Ajukan Ulang Verifikasi'}
        </button>
      )}

      {verification && verification.reviews.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-ink">Riwayat Review</h3>
          <ul className="mt-2 space-y-1.5">
            {verification.reviews.slice(0, 5).map((r) => (
              <li key={r.id} className="text-[13px] text-muted">
                <span className="font-medium text-ink">
                  {REVIEW_ACTION_LABEL[r.action] ?? r.action}
                </span>
                {r.docType ? ` — ${r.docType}` : ''}
                {r.note ? ` — “${r.note}”` : ''}
                {' · '}
                {new Date(r.createdAt).toLocaleDateString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-t border-line pt-4">
        <div className="flex items-center justify-between text-[13px] text-muted">
          <span>Kuota penyimpanan {quota?.tierName ? `(paket ${quota.tierName})` : ''}</span>
          <span className="font-semibold text-ink">
            {quota
              ? quota.quotaBytes != null
                ? `${formatBytes(quota.usedBytes)} dari ${formatBytes(quota.quotaBytes)}`
                : `${formatBytes(quota.usedBytes)} (tanpa batas paket)`
              : 'data belum tersedia'}
          </span>
        </div>
        {quotaPct != null && (
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div
              className={`h-full rounded-full ${quotaPct >= 90 ? 'bg-red-500' : quotaPct >= 70 ? 'bg-amber-500' : 'bg-brand'}`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        )}
        {quota && (
          <p className="mt-2 text-[13px] text-muted">
            Dokumen perusahaan {formatBytes(quota.documentsBytes)} · E-Arsip{' '}
            {formatBytes(quota.archiveBytes)} · Media website {formatBytes(quota.mediaBytes)}.
            Upload baru ditolak bila melebihi kuota.
          </p>
        )}
      </div>
    </div>
  );
}
