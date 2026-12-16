// Riwayat absensi — tabel + filter tanggal/status (+ user/departemen bila
// MANAGE) + pagination + modal detail (termasuk riwayat koreksi record).
'use client';

import { useCallback, useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight, History } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { PhotoLightbox } from './PhotoLightbox';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import {
  apiJson,
  formatTimeId,
  formatDateKey,
  formatMinutes,
  formatHHMM,
  recordStatusLabel,
  recordStatusBadge,
  shiftDateKey,
  todayKeyJakarta,
  METHOD_LABELS,
  type AttendanceRecord,
  type RecordsResponse,
  type Correction,
} from '@/lib/attendance/client';

const STATUS_OPTIONS = [
  { value: '', label: 'Semua status' },
  { value: 'PRESENT', label: 'Hadir' },
  { value: 'LATE', label: 'Terlambat' },
  { value: 'EARLY_LEAVE', label: 'Pulang Awal' },
  { value: 'INCOMPLETE', label: 'Belum absen pulang' },
];

/** Thumbnail selfie (klik = buka lightbox dalam aplikasi). */
function PhotoThumb({
  url,
  label,
  onOpen,
}: {
  url: string | null;
  label: string;
  onOpen: (src: string, label: string) => void;
}) {
  if (!url) return <span className="text-muted">—</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(url, label);
      }}
      title={`${label} (klik untuk memperbesar)`}
      aria-label={`${label} (klik untuk memperbesar)`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={label} className="h-9 w-9 rounded-btn border border-line object-cover" />
    </button>
  );
}

export function RecordsTable({ canManage }: { canManage: boolean }) {
  const today = todayKeyJakarta();
  const [from, setFrom] = useState(shiftDateKey(today, -30));
  const [to, setTo] = useState(today);
  const [statusFilter, setStatusFilter] = useState('');
  const [userId, setUserId] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<RecordsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AttendanceRecord | null>(null);
  const [detailCorrections, setDetailCorrections] = useState<Correction[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; label: string } | null>(null);
  const openLightbox = useCallback((src: string, label: string) => setLightbox({ src, label }), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        from,
        to,
        page: String(page),
        limit: '20',
      });
      if (statusFilter) params.set('status', statusFilter);
      if (canManage && userId.trim()) params.set('userId', userId.trim());
      const res = await apiJson<RecordsResponse>(`/api/absensi/records?${params.toString()}`);
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat riwayat absensi.');
    } finally {
      setLoading(false);
    }
  }, [from, to, page, statusFilter, userId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openDetail(rec: AttendanceRecord) {
    setDetail(rec);
    setDetailCorrections([]);
    setDetailLoading(true);
    try {
      // Endpoint koreksi tidak punya filter recordId — ambil halaman pertama
      // (maks 100) lalu saring di klien berdasarkan record ini.
      const res = await apiJson<{ corrections: Correction[] }>(
        '/api/absensi/corrections?limit=100'
      ).catch(() => ({ corrections: [] as Correction[] }));
      setDetailCorrections((res.corrections ?? []).filter((c) => c.recordId === rec.id));
    } finally {
      setDetailLoading(false);
    }
  }

  const summary = data?.summary;
  const rowStart = (page - 1) * 20;

  // Filter via ListFilter ("Tambah filter…") — rentang tanggal + status + user ID.
  const defaultFrom = shiftDateKey(today, -30);
  const defaultTo = today;
  const filterKinds: ListFilterKind[] = [
    { key: 'period', label: 'Periode', type: 'date-range', value: { from, to } },
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      value: statusFilter,
      options: STATUS_OPTIONS,
    },
    ...(canManage
      ? [{ key: 'userId', label: 'User ID', type: 'search' as const, value: userId, placeholder: 'ID pengguna…' }]
      : []),
  ];

  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'period' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      setFrom(value.from);
      setTo(value.to);
    }
    if (key === 'status') setStatusFilter(typeof value === 'string' ? value : '');
    if (key === 'userId') setUserId(typeof value === 'string' ? value : '');
    setPage(1);
  }

  function removeFilter(key: string) {
    if (key === 'period') {
      setFrom(defaultFrom);
      setTo(defaultTo);
    }
    if (key === 'status') setStatusFilter('');
    if (key === 'userId') setUserId('');
    setPage(1);
  }

  function resetFilters() {
    setFrom(defaultFrom);
    setTo(defaultTo);
    setStatusFilter('');
    setUserId('');
    setPage(1);
  }

  return (
    <section className="rounded-btn border border-line bg-white p-4 dark:bg-slate-900">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <History className="h-4 w-4 text-brand" /> Riwayat Absensi
      </h2>

      {/* Filter */}
      <div className="mt-3">
        <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetFilters} />
      </div>

      {/* Ringkasan */}
      {summary && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          {[
            { label: 'Total', value: summary.total },
            { label: 'Hadir', value: summary.present },
            { label: 'Terlambat', value: summary.late },
            { label: 'Pulang Awal', value: summary.earlyLeave },
            { label: 'Belum absen pulang', value: summary.incomplete },
            { label: 'Alpha', value: summary.alpha ?? '—' },
            { label: 'Cuti (hari)', value: summary.leaveDays },
            { label: 'Lembur', value: formatMinutes(summary.totalOvertimeMinutes) },
          ].map((s) => (
            <div key={s.label} className="rounded-btn bg-slate-50 p-2.5 text-center dark:bg-slate-800/60">
              <p className="text-[12px] text-muted">{s.label}</p>
              <p className="mt-0.5 text-[15px] font-bold text-ink">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="mt-4 space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-11 animate-pulse rounded-btn bg-slate-100 dark:bg-slate-800" />
          ))}
        </div>
      ) : error ? (
        <p className="mt-4 rounded-btn bg-slate-50 px-4 py-6 text-center text-[13px] text-warn dark:bg-slate-800/60">
          {error}
        </p>
      ) : !data || data.records.length === 0 ? (
        <p className="mt-4 rounded-btn bg-slate-50 px-4 py-6 text-center text-[13px] text-muted dark:bg-slate-800/60">
          Belum ada record absensi pada rentang ini.
        </p>
      ) : (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px] table-cards">
              <thead>
                <tr className="border-b border-line text-[12px] text-muted">
                  <th className="w-11 py-2 pr-2 text-center font-medium">No</th>
                  <th className="py-2 pr-2 font-medium">Tanggal</th>
                  {canManage && <th className="py-2 pr-2 font-medium">Karyawan</th>}
                  <th className="py-2 pr-2 font-medium">Masuk</th>
                  <th className="py-2 pr-2 font-medium">Pulang</th>
                  <th className="py-2 pr-2 font-medium">Foto</th>
                  <th className="py-2 pr-2 font-medium">Jam Kerja</th>
                  <th className="py-2 pr-2 font-medium">Status</th>
                  <th className="py-2 pr-2 font-medium">Terlambat</th>
                  <th className="py-2 pr-2 font-medium">Lembur</th>
                  <th className="py-2 pr-2 font-medium">Lokasi</th>
                </tr>
              </thead>
              <tbody>
                {data.records.map((r, idx) => (
                  <tr
                    key={r.id}
                    onClick={() => void openDetail(r)}
                    className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <td data-label="No" className="py-2 pr-2 text-center text-muted">{rowStart + idx + 1}</td>
                    <td data-label="Tanggal" className="py-2 pr-2 font-medium text-ink">{formatDateKey(r.date)}</td>
                    {canManage && (
                      <td data-label="Karyawan" className="py-2 pr-2 text-ink">
                        {r.userName ?? r.userEmail ?? '—'}
                        {r.position ? <span className="block text-[12px] text-muted">{r.position}</span> : null}
                      </td>
                    )}
                    <td data-label="Masuk" className="py-2 pr-2 text-ink">{r.checkInAt ? formatTimeId(r.checkInAt) : '—'}</td>
                    <td data-label="Pulang" className="py-2 pr-2 text-ink">{r.checkOutAt ? formatTimeId(r.checkOutAt) : '—'}</td>
                    <td data-label="Foto" className="py-2 pr-2">
                      <span className="flex items-center gap-1">
                        <PhotoThumb url={r.checkInPhotoUrl} label="Foto check in" onOpen={openLightbox} />
                        <PhotoThumb url={r.checkOutPhotoUrl} label="Foto check out" onOpen={openLightbox} />
                      </span>
                    </td>
                    <td data-label="Jam Kerja" className="py-2 pr-2 text-ink">{r.workMinutes > 0 ? formatMinutes(r.workMinutes) : '—'}</td>
                    <td data-label="Status" className="py-2 pr-2">
                      <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', recordStatusBadge(r.status))}>
                        {recordStatusLabel(r.status)}
                      </span>
                    </td>
                    <td data-label="Terlambat" className="py-2 pr-2 text-ink">{r.lateMinutes > 0 ? formatMinutes(r.lateMinutes) : '—'}</td>
                    <td data-label="Lembur" className="py-2 pr-2 text-ink">{r.overtimeMinutes > 0 ? formatMinutes(r.overtimeMinutes) : '—'}</td>
                    <td data-label="Lokasi" className="py-2 pr-2 text-muted">
                      {r.locationName ?? '—'}
                      {r.isRemote ? ' (Remote)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
            <span>
              Menampilkan {data.records.length} dari {data.total} record
            </span>
            <span className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-btn border border-line p-1.5 disabled:opacity-40"
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-1">Halaman {page}</span>
              <button
                type="button"
                disabled={data.records.length < data.limit}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-btn border border-line p-1.5 disabled:opacity-40"
                aria-label="Halaman berikutnya"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </span>
          </div>
        </>
      )}

      {/* Modal detail */}
      {detail && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          onClick={() => setDetail(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 dark:bg-slate-900 sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">
                  Absensi {formatDateKey(detail.date)}
                </h3>
                <p className="text-[12px] text-muted">
                  {detail.userName ?? detail.userEmail ?? ''}
                  {detail.position ? ` · ${detail.position}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-btn p-1.5 text-muted hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Status</dt>
                <dd className="mt-0.5">
                  <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', recordStatusBadge(detail.status))}>
                    {recordStatusLabel(detail.status)}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Shift</dt>
                <dd className="mt-0.5 text-ink">
                  {detail.shiftName ?? '—'}
                  {detail.shiftStartTime ? ` (${formatHHMM(detail.shiftStartTime)}–${formatHHMM(detail.shiftEndTime)})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Jam Masuk</dt>
                <dd className="mt-0.5 text-ink">
                  {detail.checkInAt ? formatTimeId(detail.checkInAt) : '—'}
                  {detail.checkInMethod ? ` · ${METHOD_LABELS[detail.checkInMethod] ?? detail.checkInMethod}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Jam Pulang</dt>
                <dd className="mt-0.5 text-ink">
                  {detail.checkOutAt ? formatTimeId(detail.checkOutAt) : '—'}
                  {detail.checkOutMethod ? ` · ${METHOD_LABELS[detail.checkOutMethod] ?? detail.checkOutMethod}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Jam Kerja</dt>
                <dd className="mt-0.5 text-ink">{formatMinutes(detail.workMinutes)}</dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Istirahat</dt>
                <dd className="mt-0.5 text-ink">{formatMinutes(detail.breakMinutes)}</dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Terlambat / Pulang Awal</dt>
                <dd className="mt-0.5 text-ink">
                  {detail.lateMinutes > 0 ? formatMinutes(detail.lateMinutes) : '—'}
                  {' / '}
                  {detail.earlyMinutes > 0 ? formatMinutes(detail.earlyMinutes) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Lembur</dt>
                <dd className="mt-0.5 text-ink">{formatMinutes(detail.overtimeMinutes)}</dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Lokasi</dt>
                <dd className="mt-0.5 text-ink">
                  {detail.locationName ?? '—'}
                  {detail.isRemote ? ' (Remote)' : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] uppercase tracking-wide text-muted">Jadwal</dt>
                <dd className="mt-0.5 text-ink">{detail.scheduleName ?? '—'}</dd>
              </div>
            </dl>
            {(detail.checkInNote || detail.checkOutNote) && (
              <div className="mt-4 text-[13px]">
                {detail.checkInNote && <p className="text-muted">Catatan masuk: <span className="text-ink">{detail.checkInNote}</span></p>}
                {detail.checkOutNote && <p className="mt-1 text-muted">Catatan pulang: <span className="text-ink">{detail.checkOutNote}</span></p>}
              </div>
            )}
            {(detail.checkInPhotoUrl || detail.checkOutPhotoUrl) && (
              <div className="mt-4">
                <p className="text-[12px] font-semibold text-ink">Foto Selfie</p>
                <div className="mt-2 flex gap-3">
                  {detail.checkInPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => setLightbox({ src: detail.checkInPhotoUrl!, label: 'Foto selfie check in' })}
                      className="block"
                      title="Foto selfie check in (klik untuk memperbesar)"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={detail.checkInPhotoUrl} alt="Foto selfie check in" className="h-28 w-28 rounded-btn border border-line object-cover" />
                      <span className="mt-1 block text-center text-[12px] text-muted">Check in</span>
                    </button>
                  )}
                  {detail.checkOutPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => setLightbox({ src: detail.checkOutPhotoUrl!, label: 'Foto selfie check out' })}
                      className="block"
                      title="Foto selfie check out (klik untuk memperbesar)"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={detail.checkOutPhotoUrl} alt="Foto selfie check out" className="h-28 w-28 rounded-btn border border-line object-cover" />
                      <span className="mt-1 block text-center text-[12px] text-muted">Check out</span>
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="mt-4 border-t border-line pt-3">
              <p className="text-[12px] font-semibold text-ink">Riwayat Koreksi</p>
              {detailLoading ? (
                <p className="mt-2 text-[12px] text-muted">Memuat…</p>
              ) : detailCorrections.length === 0 ? (
                <p className="mt-2 text-[12px] text-muted">Tidak ada pengajuan koreksi untuk record ini.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detailCorrections.map((c) => (
                    <li key={c.id} className="rounded-btn bg-slate-50 p-2.5 text-[12px] dark:bg-slate-800/60">
                      <span className="font-medium text-ink">{c.type}</span>
                      {' — '}
                      <span className="text-muted">{c.reason}</span>
                      <span className={cn('ml-2 rounded-full px-2 py-0.5 text-[12px] font-semibold', c.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : c.status === 'REJECTED' ? 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300')}>
                        {c.status === 'APPROVED' ? 'Disetujui' : c.status === 'REJECTED' ? 'Ditolak' : 'Menunggu'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox foto selfie (di atas modal detail). */}
      {lightbox && (
        <PhotoLightbox src={lightbox.src} label={lightbox.label} onClose={() => setLightbox(null)} />
      )}
    </section>
  );
}
