'use client';

// Dashboard monitoring kompresi — WOORK Company Management 2.1, Fase 8.
// DATA AKTUAL dari GET /api/super/monitoring/kompresi (DocumentProcessingJob
// + CompanyDocument semua tenant AKTIF). Bila hasData=false (belum ada satu
// pun job), tampilkan "data belum tersedia" — JANGAN angka karangan.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/ui/states';
import { FileArchive, CheckCircle2, XCircle, Clock, TrendingDown, RefreshCw } from 'lucide-react';
import { formatBytes } from '@/lib/perusahaan/constants';
import { cn } from '@/lib/utils';

type Stats = {
  hasData: boolean;
  tenantsScanned: number;
  tenantsFailed: string[];
  jobsTotal: number;
  byStatus: Record<string, number>;
  completed: number;
  failed: number;
  totalOriginalBytes: number;
  totalFinalBytes: number;
  totalSavedBytes: number;
  totalSavedPct: number | null;
  byEngine: { key: string; jobs: number; completed: number; failed: number; originalBytes: number; finalBytes: number; savedBytes: number }[];
  byMethod: { key: string; jobs: number; completed: number; failed: number; originalBytes: number; finalBytes: number; savedBytes: number }[];
  perTenant: { tenantCode: string; companyName: string; jobs: number; completed: number; failed: number; savedBytes: number; documentsCompressed: number }[];
  recentJobs: { tenantCode: string; companyName: string; fileName: string; status: string; engine: string | null; profile: string | null; method: string | null; originalSize: number; finalSize: number | null; savingsPct: number | null; durationMs: number | null; errorMessage: string | null; createdAt: string }[];
  failedJobs: { tenantCode: string; companyName: string; fileName: string; status: string; engine: string | null; profile: string | null; method: string | null; originalSize: number; finalSize: number | null; savingsPct: number | null; durationMs: number | null; errorMessage: string | null; createdAt: string }[];
  documentsWithSavings: number;
};

const STATUS_LABEL: Record<string, string> = {
  QUEUED: 'Antre',
  VALIDATING: 'Validasi',
  SCANNING: 'Scan',
  COMPRESSING: 'Mengompres',
  VERIFYING: 'Verifikasi',
  COMPLETED: 'Selesai',
  FAILED: 'Gagal',
  CANCELLED: 'Dibatalkan',
};

function statusTone(status: string): 'green' | 'amber' | 'red' | 'gray' | 'blue' {
  if (status === 'COMPLETED') return 'green';
  if (status === 'FAILED') return 'red';
  if (status === 'QUEUED' || status === 'VALIDATING' || status === 'SCANNING' || status === 'COMPRESSING' || status === 'VERIFYING') return 'amber';
  return 'gray';
}

function fmtDate(v: string): string {
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function CompressionMonitoringClient() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    try {
      const r = await fetch('/api/super/monitoring/kompresi');
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Gagal memuat statistik kompresi.');
      setStats(j.data as Stats);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat statistik kompresi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return <Card className="!p-0 overflow-hidden"><TableSkeleton label="Memuat statistik kompresi…" /></Card>;
  }
  if (error || !stats) {
    return (
      <Card>
        <p className="text-sm text-danger text-center py-4">{error || 'Gagal memuat statistik kompresi.'}</p>
        <div className="text-center pb-4">
          <button onClick={() => load()} className="btn-secondary !py-2 text-[13px]">Coba Lagi</button>
        </div>
      </Card>
    );
  }

  const cards = [
    { label: 'Total Job Kompresi', value: String(stats.jobsTotal), icon: FileArchive, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30' },
    { label: 'Selesai', value: String(stats.completed), icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
    { label: 'Gagal', value: String(stats.failed), icon: XCircle, tone: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30' },
    { label: 'Masih Proses', value: String(stats.jobsTotal - stats.completed - stats.failed), icon: Clock, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
    { label: 'Total Hemat', value: stats.hasData ? formatBytes(stats.totalSavedBytes) : '—', icon: TrendingDown, tone: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30' },
    { label: 'Dokumen Terkompresi', value: String(stats.documentsWithSavings), icon: FileArchive, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">Monitoring Kompresi</h1>
        </div>
        <button onClick={() => { toast.info('Memuat ulang statistik…'); load(); }} className="btn-secondary inline-flex items-center gap-1.5 !py-2 text-[13px]">
          <RefreshCw className="h-4 w-4" /> Muat Ulang
        </button>
      </div>

      {!stats.hasData ? (
        <Card>
          <p className="text-sm text-muted text-center py-8">
            Data belum tersedia — belum ada satu pun job kompresi di tenant aktif.
            Angka akan muncul otomatis setelah ada dokumen yang dikompres (upload gambar via kompresi client Fase 3 atau PDF via engine Fase 4).
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            {cards.map((c) => (
              <Card key={c.label} className="!p-5">
                <div className="flex items-center gap-3">
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-btn', c.tone)}>
                    <c.icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[22px] font-bold text-ink leading-none">{c.value}</p>
                    <p className="text-[12px] text-muted mt-1 leading-tight">{c.label}</p>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <Card>
            <p className="text-sm text-ink">
              Total ukuran awal <strong>{formatBytes(stats.totalOriginalBytes)}</strong> → ukuran akhir{' '}
              <strong>{formatBytes(stats.totalFinalBytes)}</strong> · hemat{' '}
              <strong>{formatBytes(stats.totalSavedBytes)}{stats.totalSavedPct !== null ? ` (${stats.totalSavedPct}%)` : ''}</strong>
            </p>
            <p className="text-[12.5px] text-muted mt-1">
              {stats.tenantsScanned} tenant terbaca
              {stats.tenantsFailed.length > 0 ? ` · ${stats.tenantsFailed.length} tenant gagal dibaca: ${stats.tenantsFailed.join(', ')}` : ''}
              {' · '}Status job: {Object.entries(stats.byStatus).map(([s, n]) => `${STATUS_LABEL[s] ?? s} ${n}`).join(' · ')}
            </p>
          </Card>

          {/* Per engine + per metode */}
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <h2 className="text-[15px] font-semibold text-ink mb-3">Per Engine</h2>
              {stats.byEngine.length === 0 ? (
                <p className="text-sm text-muted">Belum ada data per engine.</p>
              ) : (
                <table className="w-full text-left text-[13px] table-cards">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                      <th className="py-2 font-semibold">Engine</th>
                      <th className="py-2 font-semibold text-right">Job</th>
                      <th className="py-2 font-semibold text-right">Selesai</th>
                      <th className="py-2 font-semibold text-right">Gagal</th>
                      <th className="py-2 font-semibold text-right">Hemat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byEngine.map((b, idx) => (
                      <tr key={b.key} className="border-b border-line last:border-0">
                        <td data-label="No" className="py-2 pr-3 text-center text-muted">{idx + 1}</td>
                        <td data-label="Engine" className="py-2 font-mono text-[12px]">{b.key}</td>
                        <td data-label="Job" className="py-2 text-right">{b.jobs}</td>
                        <td data-label="Selesai" className="py-2 text-right">{b.completed}</td>
                        <td data-label="Gagal" className="py-2 text-right">{b.failed}</td>
                        <td data-label="Hemat" className="py-2 text-right">{formatBytes(b.savedBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card>
              <h2 className="text-[15px] font-semibold text-ink mb-3">Per Metode</h2>
              {stats.byMethod.length === 0 ? (
                <p className="text-sm text-muted">Belum ada data per metode.</p>
              ) : (
                <table className="w-full text-left text-[13px] table-cards">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                      <th className="py-2 font-semibold">Metode</th>
                      <th className="py-2 font-semibold text-right">Job</th>
                      <th className="py-2 font-semibold text-right">Selesai</th>
                      <th className="py-2 font-semibold text-right">Gagal</th>
                      <th className="py-2 font-semibold text-right">Hemat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byMethod.map((b, idx) => (
                      <tr key={b.key} className="border-b border-line last:border-0">
                        <td data-label="No" className="py-2 pr-3 text-center text-muted">{idx + 1}</td>
                        <td data-label="Metode" className="py-2 font-mono text-[12px]">{b.key}</td>
                        <td data-label="Job" className="py-2 text-right">{b.jobs}</td>
                        <td data-label="Selesai" className="py-2 text-right">{b.completed}</td>
                        <td data-label="Gagal" className="py-2 text-right">{b.failed}</td>
                        <td data-label="Hemat" className="py-2 text-right">{formatBytes(b.savedBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          {/* Per tenant */}
          <Card>
            <h2 className="text-[15px] font-semibold text-ink mb-3">Per Tenant</h2>
            {stats.perTenant.filter((t) => t.jobs > 0).length === 0 ? (
              <p className="text-sm text-muted">Belum ada tenant dengan job kompresi.</p>
            ) : (
              <table className="w-full text-left text-[13px] table-cards">
                <thead>
                  <tr className="border-b border-line text-muted">
                    <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                    <th className="py-2 font-semibold">Perusahaan</th>
                    <th className="py-2 font-semibold text-right">Job</th>
                    <th className="py-2 font-semibold text-right">Selesai</th>
                    <th className="py-2 font-semibold text-right">Gagal</th>
                    <th className="py-2 font-semibold text-right">Hemat</th>
                    <th className="py-2 font-semibold text-right">Dokumen Terkompresi</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.perTenant.filter((t) => t.jobs > 0).map((t, idx) => (
                    <tr key={t.tenantCode} className="border-b border-line last:border-0">
                      <td data-label="No" className="py-2 pr-3 text-center text-muted">{idx + 1}</td>
                      <td data-label="Perusahaan" className="py-2">
                        <span className="block font-medium text-ink">{t.companyName}</span>
                        <code className="text-[12px] text-muted">{t.tenantCode}</code>
                      </td>
                      <td data-label="Job" className="py-2 text-right">{t.jobs}</td>
                      <td data-label="Selesai" className="py-2 text-right">{t.completed}</td>
                      <td data-label="Gagal" className="py-2 text-right">{t.failed}</td>
                      <td data-label="Hemat" className="py-2 text-right">{formatBytes(t.savedBytes)}</td>
                      <td data-label="Dokumen Terkompresi" className="py-2 text-right">{t.documentsCompressed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {/* Job gagal */}
          <Card>
            <h2 className="text-[15px] font-semibold text-ink mb-3">Job Gagal ({stats.failedJobs.length})</h2>
            {stats.failedJobs.length === 0 ? (
              <p className="text-sm text-muted">Tidak ada job yang gagal.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[800px] text-left text-[13px] table-cards">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                      <th className="py-2 pr-3 font-semibold">File</th>
                      <th className="py-2 pr-3 font-semibold">Tenant</th>
                      <th className="py-2 pr-3 font-semibold">Engine</th>
                      <th className="py-2 pr-3 font-semibold">Kesalahan</th>
                      <th className="py-2 font-semibold">Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.failedJobs.map((j, i) => (
                      <tr key={`${j.tenantCode}-${j.createdAt}-${i}`} className="border-b border-line last:border-0 align-top">
                        <td data-label="No" className="py-2 pr-3 text-center text-muted">{i + 1}</td>
                        <td data-label="File" className="py-2 pr-3 break-all">{j.fileName}</td>
                        <td data-label="Tenant" className="py-2 pr-3">{j.companyName}<span className="block text-[12px] text-muted">{j.tenantCode}</span></td>
                        <td data-label="Engine" className="py-2 pr-3 font-mono text-[12px]">{j.engine ?? '—'}</td>
                        <td data-label="Kesalahan" className="py-2 pr-3 text-danger">{j.errorMessage ?? '—'}</td>
                        <td data-label="Waktu" className="py-2 whitespace-nowrap text-muted">{fmtDate(j.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Job terbaru */}
          <Card>
            <h2 className="text-[15px] font-semibold text-ink mb-3">Job Terbaru</h2>
            {stats.recentJobs.length === 0 ? (
              <p className="text-sm text-muted">Belum ada job.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-[13px] table-cards">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="w-11 py-2 pr-3 text-center font-semibold">No</th>
                      <th className="py-2 pr-3 font-semibold">File</th>
                      <th className="py-2 pr-3 font-semibold">Tenant</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Engine / Metode</th>
                      <th className="py-2 pr-3 font-semibold text-right">Awal → Akhir</th>
                      <th className="py-2 pr-3 font-semibold text-right">Hemat</th>
                      <th className="py-2 font-semibold">Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.recentJobs.map((j, i) => (
                      <tr key={`${j.tenantCode}-${j.createdAt}-${i}`} className="border-b border-line last:border-0 align-top">
                        <td data-label="No" className="py-2 pr-3 text-center text-muted">{i + 1}</td>
                        <td data-label="File" className="py-2 pr-3 break-all">{j.fileName}</td>
                        <td data-label="Tenant" className="py-2 pr-3">{j.companyName}<span className="block text-[12px] text-muted">{j.tenantCode}</span></td>
                        <td data-label="Status" className="py-2 pr-3"><Badge tone={statusTone(j.status)}>{STATUS_LABEL[j.status] ?? j.status}</Badge></td>
                        <td data-label="Engine / Metode" className="py-2 pr-3 font-mono text-[12px]">{[j.engine, j.method].filter(Boolean).join(' / ') || '—'}</td>
                        <td data-label="Awal → Akhir" className="py-2 pr-3 text-right whitespace-nowrap">
                          {formatBytes(j.originalSize)}{j.finalSize !== null ? ` → ${formatBytes(j.finalSize)}` : ''}
                        </td>
                        <td data-label="Hemat" className="py-2 pr-3 text-right">{j.savingsPct !== null ? `${j.savingsPct}%` : '—'}</td>
                        <td data-label="Waktu" className="py-2 whitespace-nowrap text-muted">{fmtDate(j.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
      {stats.tenantsFailed.length > 0 && (
        <p className="text-[12.5px] text-danger">
          {stats.tenantsFailed.length} database tenant gagal dibaca dan tidak masuk hitungan: {stats.tenantsFailed.join(', ')}.
        </p>
      )}
    </div>
  );
}
