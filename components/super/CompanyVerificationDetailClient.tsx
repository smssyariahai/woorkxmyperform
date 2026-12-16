'use client';

// Detail verifikasi satu perusahaan aktif — WOORK Company Management 2.1,
// Fase 8 (UI yang ditunda dari Fase 5). Memakai endpoint Fase 5 yang sudah
// ada: GET /api/super/verifikasi-perusahaan/[tenantCode] +
// POST .../[tenantCode]/review (approve / reject / request-revision;
// approve sebagian didukung lewat documentIds).
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/useConfirm';
import { Modal } from '@/components/ui/modal';
import { CheckCircle2, XCircle, AlertTriangle, ArrowLeft, FileText, Eye, Download, Mail } from 'lucide-react';
import { COMPANY_VERIFICATION_LABEL } from '@/lib/perusahaan/company-verification-constants';
import { formatBytes } from '@/lib/perusahaan/constants';
import { cn } from '@/lib/utils';

type Doc = {
  id: string;
  docType: string;
  label: string;
  originalName: string;
  mimeType: string;
  originalSize: number;
  compressedSize: number;
  status: string;
  documentVersion: number;
  checksum: string | null;
  securityStatus: string | null;
  uploadedByName: string;
  uploadedAt: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verifyNote: string | null;
  previewUrl?: string;
  downloadUrl?: string;
};

type Detail = {
  tenant: { id: string; tenantCode: string; companyName: string; tenantStatus: string };
  ownerEmail?: string | null;
  organization: {
    id: string; name: string; businessType: string | null; entityForm: string | null;
    industry: string | null; customIndustryName: string | null; verificationStatus: string;
  };
  documents: Doc[];
  verification: {
    status: string;
    reviews: { id: string; documentId: string | null; docType: string | null; action: string; reviewerId: string | null; note: string | null; createdAt: string }[];
  };
};

const DOC_STATUS_LABEL: Record<string, string> = {
  DIAJUKAN: 'Diajukan',
  TERVERIFIKASI: 'Terverifikasi',
  PERLU_PERBAIKAN: 'Perlu Perbaikan',
  DITOLAK: 'Ditolak',
};

const REVIEW_ACTION_LABEL: Record<string, string> = {
  SUBMIT: 'Mengajukan verifikasi',
  RESUBMIT: 'Mengajukan ulang',
  APPROVE: 'Menyetujui',
  REJECT: 'Menolak',
  REQUEST_REVISION: 'Meminta perbaikan',
  REPLACE: 'Mengganti dokumen',
};

function docTone(status: string): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'TERVERIFIKASI') return 'green';
  if (status === 'DIAJUKAN') return 'amber';
  if (status === 'DITOLAK') return 'red';
  return 'gray';
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Sembunyikan sebagian alamat email di tampilan (halaman Master). */
function maskEmail(email: string | null | undefined): string {
  if (!email) return '—';
  const at = email.indexOf('@');
  if (at <= 1) return email;
  return `${email[0]}***${email.slice(at)}`;
}

export function CompanyVerificationDetailClient({
  tenantCode,
  canReview,
}: {
  tenantCode: string;
  canReview: boolean;
}) {
  const { confirm, confirmDialog } = useConfirm();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [noteModal, setNoteModal] = useState<'reject' | 'request-revision' | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [previewDoc, setPreviewDoc] = useState<Doc | null>(null);
  const [resendOpen, setResendOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/super/verifikasi-perusahaan/${tenantCode}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat detail verifikasi.');
      setDetail(j.data as Detail);
      setSelected(new Set());
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat detail verifikasi.');
    } finally {
      setLoading(false);
    }
  }, [tenantCode]);

  useEffect(() => {
    load();
  }, [load]);

  const pendingDocs = detail?.documents.filter((d) => d.status === 'DIAJUKAN') ?? [];
  const isWaiting = detail?.organization.verificationStatus === 'MENUNGGU_VERIFIKASI';
  // Perusahaan yang mengunggah dokumen tapi belum klik ajukan formal
  // (BELUM_DIAJUKAN) tetap bisa dinilai Master selama ada dokumen DIAJUKAN
  // — backend mengizinkannya (lihat reviewCompanyVerification).
  const isNotSubmitted = detail?.organization.verificationStatus === 'BELUM_DIAJUKAN';
  const canAct = canReview && pendingDocs.length > 0 && (isWaiting || isNotSubmitted);

  // Keputusan Master TERAKHIR — satu keputusan ditulis createMany dalam
  // satu transaksi sehingga baris-barisnya berbagi createdAt yang sama
  // (jendela 10 detik sebagai pengaman). Dipakai tombol "Kirim ulang email".
  // Syarat tampil tombol: Master berhak menilai (canReview) + ada keputusan.
  // Sengaja TIDAK memakai canAct: canAct butuh dokumen DIAJUKAN, padahal
  // kasus yang diminta (Rahayu: semua dokumen sudah PERLU_PERBAIKAN)
  // justru tidak punya dokumen DIAJUKAN.
  const DECISION_ACTIONS = new Set(['APPROVE', 'REJECT', 'REQUEST_REVISION']);
  const decisionReviews = detail?.verification.reviews.filter((r) => DECISION_ACTIONS.has(r.action)) ?? [];
  const latestDecisionAt = decisionReviews.length > 0
    ? Math.max(...decisionReviews.map((r) => new Date(r.createdAt).getTime()))
    : 0;
  const latestDecisionAction = decisionReviews.find((r) => new Date(r.createdAt).getTime() === latestDecisionAt)?.action ?? null;
  const latestDecisionGroup = latestDecisionAt > 0
    ? decisionReviews.filter((r) => r.action === latestDecisionAction && new Date(r.createdAt).getTime() >= latestDecisionAt - 10_000)
    : [];
  const latestDecisionNote = latestDecisionGroup[0]?.note ?? null;

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === pendingDocs.length) setSelected(new Set());
    else setSelected(new Set(pendingDocs.map((d) => d.id)));
  }

  async function doReview(action: 'approve' | 'reject' | 'request-revision', noteText: string | null, documentIds?: string[]) {
    setBusy(action);
    try {
      const r = await fetch(`/api/super/verifikasi-perusahaan/${tenantCode}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: noteText, documentIds }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Keputusan gagal diproses.');
      const status = j.data?.verificationStatus as string | undefined;
      const emailStatus = j.data?.emailStatus as string | undefined;
      const emailNote =
        emailStatus === 'sent'
          ? ' Email pemberitahuan terkirim ke pemilik.'
          : emailStatus === 'not_configured'
            ? ' Keputusan tersimpan, tapi email tidak terkirim — SMTP belum dikonfigurasi.'
            : emailStatus === 'failed'
              ? ' Keputusan tersimpan, tapi email gagal terkirim.'
              : emailStatus === 'skipped'
                ? ' Keputusan tersimpan (email pemilik tidak ditemukan).'
                : '';
      toast.success(
        (action === 'approve'
          ? status === 'TERVERIFIKASI'
            ? 'Perusahaan disetujui — status kini TERVERIFIKASI.'
            : `Sebagian disetujui — ${j.data?.remainingPending ?? 0} dokumen masih menunggu.`
          : action === 'reject'
            ? 'Verifikasi ditolak.'
            : 'Permintaan perbaikan dikirim.') + emailNote,
      );
      setNoteModal(null);
      setNote('');
      await load();
    } catch (e: any) {
      if (noteModal) setNoteError(e.message || 'Keputusan gagal diproses.');
      else toast.error(e.message || 'Keputusan gagal diproses.');
    } finally {
      setBusy('');
    }
  }

  async function doResend() {
    setBusy('resend');
    try {
      const r = await fetch(`/api/super/verifikasi-perusahaan/${tenantCode}/resend-email`, {
        method: 'POST',
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal mengirim ulang email.');
      const emailStatus = j.data?.emailStatus as string | undefined;
      const target = maskEmail(j.data?.sentTo ?? detail?.ownerEmail ?? null);
      toast.success(
        emailStatus === 'sent'
          ? `Email keputusan terkirim ulang ke ${target}.`
          : emailStatus === 'not_configured'
            ? 'Email tidak terkirim — SMTP belum dikonfigurasi.'
            : emailStatus === 'failed'
              ? 'Email gagal terkirim.'
              : 'Email pemilik tidak ditemukan.',
      );
      setResendOpen(false);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengirim ulang email.');
    } finally {
      setBusy('');
    }
  }

  async function approveAll() {
    if (!(await confirm({ title: 'Setujui semua dokumen?', message: 'Seluruh dokumen yang diajukan akan disetujui dan perusahaan menjadi TERVERIFIKASI.', confirmLabel: 'Ya, setujui semua', variant: 'primary' }))) return;
    void doReview('approve', null);
  }

  function approveSelected() {
    if (selected.size === 0) {
      toast.error('Pilih dulu dokumen yang akan disetujui.');
      return;
    }
    void doReview('approve', null, [...selected]);
  }

  async function openNoteModal(action: 'reject' | 'request-revision') {
    if (selected.size === 0 && pendingDocs.length > 0) {
      // Tanpa pilihan = berlaku untuk semua dokumen DIAJUKAN (pola API).
      if (!(await confirm({ title: 'Berlaku untuk semua dokumen?', message: `Keputusan ini berlaku untuk SEMUA ${pendingDocs.length} dokumen yang diajukan.`, confirmLabel: 'Ya, lanjutkan' }))) return;
    }
    setNote('');
    setNoteError('');
    setNoteModal(action);
  }

  function submitNoteModal() {
    if (note.trim().length < 10) {
      setNoteError('Alasan wajib diisi minimal 10 karakter.');
      return;
    }
    const ids = selected.size > 0 ? [...selected] : undefined;
    void doReview(noteModal!, note.trim(), ids);
  }

  if (loading) {
    return <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat detail verifikasi…" /></Card>;
  }
  if (error || !detail) {
    return (
      <Card>
        <p className="text-sm text-danger text-center py-4">{error || 'Gagal memuat detail verifikasi.'}</p>
        <div className="text-center pb-4">
          <button onClick={() => load()} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
        </div>
      </Card>
    );
  }

  const org = detail.organization;
  const status = org.verificationStatus;

  return (
    <div className="space-y-5">
      {confirmDialog}
      <div>
        <Link href="/admin/verifikasi-perusahaan" className="text-[13px] text-brand hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="h-4 w-4" /> Kembali ke antrean
        </Link>
        <h1 className="text-[22px] font-bold text-ink mt-1">{detail.tenant.companyName}</h1>
        <p className="text-sm text-muted">
          <code className="text-[12px] bg-canvas px-1.5 py-0.5 rounded">{detail.tenant.tenantCode}</code>
          {' · '}Tenant {detail.tenant.tenantStatus}
        </p>
      </div>

      {/* Profil ringkas */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 text-[13px]">
            <div>
              <p className="text-muted text-[12px]">Nama Perusahaan</p>
              <p className="font-medium text-ink">{org.name || '—'}</p>
            </div>
            <div>
              <p className="text-muted text-[12px]">Jenis Usaha</p>
              <p className="font-medium text-ink">{org.businessType === 'UMKM' ? 'UMKM' : org.businessType === 'BADAN_USAHA' ? 'Badan Usaha' : '—'}</p>
            </div>
            <div>
              <p className="text-muted text-[12px]">Bentuk Badan</p>
              <p className="font-medium text-ink">{org.entityForm ?? '—'}</p>
            </div>
            <div>
              <p className="text-muted text-[12px]">Industri</p>
              <p className="font-medium text-ink">{org.customIndustryName ?? org.industry ?? '—'}</p>
            </div>
          </div>
          <Badge tone={status === 'TERVERIFIKASI' ? 'green' : status === 'MENUNGGU_VERIFIKASI' ? 'amber' : status === 'DITOLAK' ? 'red' : 'gray'}>
            {COMPANY_VERIFICATION_LABEL[status] ?? status}
          </Badge>
        </div>
      </Card>

      {/* Aksi Master */}
      {canAct && (
        <Card>
          <h2 className="text-[15px] font-semibold text-ink mb-2">Keputusan Master</h2>
          <p className="text-[13px] text-muted mb-3">
            {pendingDocs.length} dokumen menunggu penilaian. Centang dokumen untuk keputusan sebagian;
            tanpa centang, keputusan berlaku untuk semua dokumen yang diajukan. Pemilik perusahaan menerima notifikasi in-app.
          </p>
          {isNotSubmitted && (
            <p className="text-[13px] text-amber-700 dark:text-amber-400 mb-3">
              Perusahaan belum mengajukan verifikasi secara formal — keputusan Master tetap dicatat
              dan status perusahaan akan diperbarui sesuai hasil penilaian.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button onClick={approveAll} disabled={busy !== '' || pendingDocs.length === 0} className="btn-primary !py-2 text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50">
              <CheckCircle2 className="h-4 w-4" /> {busy === 'approve' ? 'Memproses…' : 'Setujui Semua'}
            </button>
            <button onClick={approveSelected} disabled={busy !== '' || selected.size === 0} className="btn-secondary !py-2 text-[13px] disabled:opacity-50">
              Setujui yang Dipilih ({selected.size})
            </button>
            <button onClick={() => openNoteModal('request-revision')} disabled={busy !== '' || pendingDocs.length === 0} className="btn-secondary !py-2 text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50">
              <AlertTriangle className="h-4 w-4" /> Minta Perbaikan
            </button>
            <button onClick={() => openNoteModal('reject')} disabled={busy !== '' || pendingDocs.length === 0} className="btn-danger !py-2 text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50">
              <XCircle className="h-4 w-4" /> Tolak
            </button>
          </div>
        </Card>
      )}
      {!canReview && (isWaiting || isNotSubmitted) && pendingDocs.length > 0 && (
        <p className="text-[13px] text-muted">Anda hanya bisa melihat antrean ini — keputusan verifikasi butuh PLATFORM_REGISTRATIONS_MANAGE.</p>
      )}
      {!isWaiting && !isNotSubmitted && (
        <p className="text-[13px] text-muted">
          Perusahaan ini tidak sedang menunggu verifikasi (status: {COMPANY_VERIFICATION_LABEL[status] ?? status}).
          Keputusan baru bisa diambil setelah pemilik mengajukan (ulang) verifikasi.
        </p>
      )}
      {isNotSubmitted && pendingDocs.length === 0 && (
        <p className="text-[13px] text-muted">
          Perusahaan belum mengajukan verifikasi dan belum ada dokumen yang menunggu penilaian.
        </p>
      )}

      {/* Dokumen */}
      <Card className="!p-0 overflow-x-auto">
        <div className="px-4 pt-4 pb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">Dokumen ({detail.documents.length})</h2>
          {canAct && pendingDocs.length > 0 && (
            <button onClick={toggleSelectAll} className="btn-ghost !py-1.5 text-[12.5px]">
              {selected.size === pendingDocs.length ? 'Batalkan semua pilihan' : 'Pilih semua yang diajukan'}
            </button>
          )}
        </div>
        {detail.documents.length === 0 ? (
          <p className="text-sm text-muted text-center py-8 px-4">Belum ada dokumen yang diunggah perusahaan ini.</p>
        ) : (
          <table className="w-full min-w-[1000px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="w-11 px-4 py-3 text-center font-semibold">No</th>
                {canAct && <th className="px-4 py-3 font-semibold w-10" />}
                <th className="px-4 py-3 font-semibold">Dokumen</th>
                <th className="px-4 py-3 font-semibold">File</th>
                <th className="px-4 py-3 font-semibold">Ukuran</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Diunggah</th>
                <th className="px-4 py-3 font-semibold">Dinilai</th>
                <th className="px-4 py-3 font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {detail.documents.map((d, idx) => {
                const selectable = canAct && d.status === 'DIAJUKAN';
                return (
                  <tr key={d.id} className={cn('border-b border-line last:border-0 align-top', selectable && selected.has(d.id) && 'bg-brand-50/50 dark:bg-brand-900/10')}>
                    <td data-label="No" className="px-4 py-3 text-center text-muted">{idx + 1}</td>
                    {canAct && (
                      <td data-label="Aksi" className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selected.has(d.id)}
                          disabled={!selectable}
                          onChange={() => toggleSelect(d.id)}
                          aria-label={`Pilih ${d.label}`}
                        />
                      </td>
                    )}
                    <td data-label="Dokumen" className="px-4 py-3">
                      <span className="block font-medium text-ink">{d.label}</span>
                      <span className="block text-[12px] text-muted">{d.docType} · v{d.documentVersion}</span>
                      {d.checksum && <span className="block text-[12px] text-muted font-mono">sha256 {d.checksum.slice(0, 16)}…</span>}
                    </td>
                    <td data-label="File" className="px-4 py-3 break-all">{d.originalName}</td>
                    <td data-label="Ukuran" className="px-4 py-3 whitespace-nowrap">
                      {formatBytes(d.originalSize)}
                      {d.compressedSize !== d.originalSize && (
                        <span className="block text-[12px] text-muted">→ {formatBytes(d.compressedSize)}</span>
                      )}
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge tone={docTone(d.status)}>{DOC_STATUS_LABEL[d.status] ?? d.status}</Badge>
                      {d.verifyNote && <span className="block text-[12px] text-muted mt-1">{d.verifyNote}</span>}
                    </td>
                    <td data-label="Diunggah" className="px-4 py-3">
                      <span className="block">{d.uploadedByName}</span>
                      <span className="block text-[12px] text-muted">{fmtDate(d.uploadedAt)}</span>
                    </td>
                    <td data-label="Dinilai" className="px-4 py-3">
                      {d.verifiedByName ? (
                        <>
                          <span className="block">{d.verifiedByName}</span>
                          <span className="block text-[12px] text-muted">{fmtDate(d.verifiedAt)}</span>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td data-label="Aksi" className="px-4 py-3 whitespace-nowrap">
                      <button
                        onClick={() => setPreviewDoc(d)}
                        className="btn-ghost !py-1.5 text-[12.5px] inline-flex items-center gap-1"
                      >
                        <Eye className="h-4 w-4" /> Preview
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      {/* Riwayat review */}
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-ink flex items-center gap-2">
            <FileText className="h-4 w-4" /> Riwayat Review ({detail.verification.reviews.length})
          </h2>
          {canReview && latestDecisionGroup.length > 0 && (
            <button onClick={() => setResendOpen(true)} disabled={busy !== ''} className="btn-ghost !py-1.5 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-50">
              <Mail className="h-4 w-4" /> Kirim ulang email
            </button>
          )}
        </div>
        {detail.verification.reviews.length === 0 ? (
          <p className="text-sm text-muted">Belum ada riwayat keputusan.</p>
        ) : (
          <ul className="space-y-3">
            {detail.verification.reviews.map((r) => (
              <li key={r.id} className="border-b border-line last:border-0 pb-3 text-[13px]">
                <p className="text-ink">
                  <strong>{REVIEW_ACTION_LABEL[r.action] ?? r.action}</strong>
                  {r.docType ? ` — ${r.docType}` : ' — tingkat perusahaan'}
                </p>
                {r.note && <p className="text-muted mt-0.5">{r.note}</p>}
                <p className="text-[12px] text-muted mt-0.5">{fmtDate(r.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Konfirmasi kirim ulang email keputusan terakhir */}
      <Modal
        open={resendOpen}
        onClose={() => setResendOpen(false)}
        title="Kirim ulang email keputusan"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Email keputusan terakhir akan dikirim ulang ke pemilik perusahaan. Status dokumen dan riwayat tidak berubah.
          </p>
          <div className="text-[13px] space-y-1.5">
            <p>
              <span className="text-muted">Keputusan: </span>
              <strong>{REVIEW_ACTION_LABEL[latestDecisionAction ?? ''] ?? latestDecisionAction}</strong>
              {' — '}{latestDecisionGroup.length} dokumen
            </p>
            <p>
              <span className="text-muted">Tanggal: </span>
              {latestDecisionAt > 0 ? fmtDate(new Date(latestDecisionAt).toISOString()) : '—'}
            </p>
            {latestDecisionNote && (
              <p>
                <span className="text-muted">Catatan: </span>
                {latestDecisionNote}
              </p>
            )}
            <p>
              <span className="text-muted">Email tujuan: </span>
              {maskEmail(detail?.ownerEmail)}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setResendOpen(false)} className="btn-ghost !py-2 text-[13px]">Batal</button>
            <button onClick={() => void doResend()} disabled={busy !== ''} className="btn-primary !py-2 text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50">
              <Mail className="h-4 w-4" /> {busy === 'resend' ? 'Mengirim…' : 'Kirim Email'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal alasan revisi/tolak */}
      <Modal
        open={noteModal !== null}
        onClose={() => setNoteModal(null)}
        title={noteModal === 'reject' ? 'Tolak verifikasi' : 'Minta perbaikan'}
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            {selected.size > 0
              ? `Berlaku untuk ${selected.size} dokumen yang dipilih.`
              : `Berlaku untuk semua ${pendingDocs.length} dokumen yang diajukan.`}
            {' '}Alasan wajib minimal 10 karakter — pemilik perusahaan akan melihat catatan ini.
          </p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="input w-full"
            rows={4}
            placeholder="mis. Foto KTP buram, mohon unggah ulang dengan pencahayaan yang cukup."
          />
          {noteError && <p className="text-sm text-danger">{noteError}</p>}
          <div className="flex justify-end gap-2">
            <button onClick={() => setNoteModal(null)} className="btn-ghost !py-2 text-[13px]">Batal</button>
            <button onClick={submitNoteModal} disabled={busy !== ''} className="btn-danger !py-2 text-[13px] disabled:opacity-50">
              {busy !== '' ? 'Memproses…' : noteModal === 'reject' ? 'Tolak' : 'Kirim Permintaan Perbaikan'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Preview dokumen (PDF/gambar) di modal — tanpa mengunduh. */}
      <Modal
        open={!!previewDoc}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc ? `Preview — ${previewDoc.label}` : 'Preview dokumen'}
        wide
      >
        {previewDoc && (() => {
          const url = previewDoc.previewUrl ?? `/api/super/verifikasi-perusahaan/${tenantCode}/documents/${previewDoc.id}?preview=1`;
          const download = previewDoc.downloadUrl ?? `/api/super/verifikasi-perusahaan/${tenantCode}/documents/${previewDoc.id}`;
          const ext = String(previewDoc.originalName ?? '').split('.').pop()?.toLowerCase() ?? '';
          const mime = previewDoc.mimeType ?? '';
          const isPdf = mime === 'application/pdf' || ext === 'pdf';
          const isImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
          return (
            <div className="space-y-3">
              <p className="text-[13px] text-muted">
                {previewDoc.label} · {previewDoc.originalName} ·{' '}
                <Badge tone={docTone(previewDoc.status)}>{DOC_STATUS_LABEL[previewDoc.status] ?? previewDoc.status}</Badge>
              </p>
              {isPdf ? (
                <iframe src={url} className="h-[65vh] w-full rounded border border-line bg-white" title={`Preview ${previewDoc.label}`} />
              ) : isImage ? (
                <img src={url} className="max-h-[65vh] w-full rounded border border-line object-contain bg-white" alt={previewDoc.label} />
              ) : (
                <p className="text-sm text-muted">
                  Pratinjau tidak tersedia untuk tipe file ini — silakan unduh dokumennya untuk memeriksa isinya.
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => window.open(download, '_blank')} className="btn-primary !py-2 text-[13px] inline-flex items-center gap-1.5">
                  <Download className="h-4 w-4" /> Unduh
                </button>
                <button type="button" onClick={() => setPreviewDoc(null)} className="btn-ghost !py-2 text-[13px]">Tutup</button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
