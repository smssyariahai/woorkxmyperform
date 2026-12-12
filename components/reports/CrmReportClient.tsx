'use client';

// Laporan CRM Fase 4: nilai pipeline, per stage, konversi antar-stage,
// per owner, follow-up terlambat/jatuh tempo, menang/kalah.
// API /api/crm/report.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Skeleton, ErrorState } from '@/components/ui/states';
import {
  RangeFilter, SummaryCards, NumberedTable, Definitions, defaultRange, rp,
} from './ReportShared';
import { LEAD_STAGE_NAMES } from '@/lib/crm/pipeline';

export function CrmReportClient() {
  const init = defaultRange();
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const [tz, setTz] = useState('Asia/Jakarta');
  const [ownerId, setOwnerId] = useState('');
  const [stage, setStage] = useState('');
  const [owners, setOwners] = useState<Array<{ id: string; name: string }>>([]);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const sp = new URLSearchParams({ from, to, tz });
      if (ownerId) sp.set('ownerId', ownerId);
      if (stage) sp.set('stage', stage);
      const r = await fetch(`/api/crm/report?${sp}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setData(j.data);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat laporan CRM.');
    } finally {
      setLoading(false);
    }
  }, [from, to, tz, ownerId, stage]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetch('/api/assignable-members?for=crm').then((r) => r.json())
      .then((j) => { if (j.success) setOwners(j.data); }).catch(() => {});
  }, []);

  const s = data?.summary;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold text-ink">Laporan CRM</h1>
        <div className="flex gap-2">
          <Link href="/crm/otomasi" className="btn-secondary">Otomasi CRM</Link>
          <Link href="/crm" className="btn-secondary">Kembali ke CRM</Link>
        </div>
      </div>

      <RangeFilter from={from} to={to} tz={tz} onFrom={setFrom} onTo={setTo} onTz={setTz} onApply={load}>
        <label className="text-[12.5px] text-muted">
          Pemilik
          <select className="input mt-1 !py-2" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Semua pemilik</option>
            <option value="none">Tanpa pemilik</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
        <label className="text-[12.5px] text-muted">
          Stage lead
          <select className="input mt-1 !py-2" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">Semua stage</option>
            {LEAD_STAGE_NAMES.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
      </RangeFilter>

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : data && s ? (
        <>
          <SummaryCards
            cards={[
              {
                label: 'Nilai pipeline (deal berjalan)',
                value: rp(s.pipelineValue),
                hint: `${s.openDeals} deal, ${s.openDealsWithoutValue} tanpa nilai`,
              },
              { label: 'Total lead', value: String(s.totalLeads), hint: `${s.leadsCreatedInRange} baru dalam rentang` },
              { label: 'Menang / kalah dalam rentang', value: `${s.wonInRange} / ${s.lostInRange}` },
              {
                label: 'Follow-up terlambat',
                value: String(s.followUpOverdue),
                hint: `${s.followUpDue7Days} jatuh tempo 7 hari ke depan`,
              },
            ]}
          />
          {s.stageEventsInRange === 0 ? (
            <p className="text-[12.5px] text-muted">
              Konversi antar-stage belum tersedia untuk rentang ini: belum ada riwayat perubahan stage tercatat.
            </p>
          ) : null}
          <NumberedTable
            title="Lead per stage"
            head={['Stage', 'Lead', 'Nilai lead', 'Tanpa nilai']}
            rows={data.leadStages.map((r: any) => [r.stage, r.leads, rp(r.value), r.withoutValue])}
            emptyText="Stage lead belum dikonfigurasi."
          />
          <NumberedTable
            title="Deal berjalan per stage"
            head={['Stage', 'Deal', 'Nilai', 'Tanpa nilai']}
            rows={data.dealStages.map((r: any) => [r.stage, r.openDeals, rp(r.value), r.withoutValue])}
            emptyText="Stage deal belum dikonfigurasi."
          />
          <NumberedTable
            title="Konversi antar-stage (dalam rentang)"
            head={['Dari', 'Ke', 'Masuk stage asal', 'Lanjut', 'Konversi']}
            rows={data.conversion.map((r: any) => [
              r.fromStage, r.toStage, r.enteredFrom, r.movedToNext,
              r.ratePercent === null ? 'Tidak tersedia' : `${r.ratePercent}%`,
            ])}
            emptyText="Tidak ada data konversi."
          />
          <NumberedTable
            title="Per pemilik"
            head={['Pemilik', 'Lead', 'Deal berjalan', 'Nilai pipeline', 'Deal menang', 'Follow-up terlambat']}
            rows={data.byOwner.map((r: any) => [
              r.ownerName, r.leads, r.openDeals, rp(r.pipelineValue), r.wonDeals, r.followUpOverdue,
            ])}
            emptyText="Belum ada lead/deal."
          />
          <NumberedTable
            title="Follow-up terlambat teratas"
            head={['Pelanggan', 'Terjadwal', 'Penanggung jawab']}
            rows={data.followUps.topOverdue.map((r: any) => [
              r.customerName,
              new Date(r.scheduledAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
              r.assignedToName ?? '-',
            ])}
            emptyText="Tidak ada follow-up terlambat."
          />
          <Definitions items={[data.definitions.crmPipelineValue, data.definitions.crmConversion]} />
        </>
      ) : null}
    </div>
  );
}
