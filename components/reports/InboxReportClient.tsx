'use client';

// Laporan Inbox Fase 4: volume, respons pertama, penyelesaian,
// backlog, per agen/kanal/label, CSAT. API /api/inbox/report.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Skeleton, ErrorState } from '@/components/ui/states';
import {
  RangeFilter, SummaryCards, NumberedTable, Definitions,
  defaultRange, formatDurationId,
} from './ReportShared';

const CHANNEL_LABEL: Record<string, string> = {
  WHATSAPP: 'WhatsApp', FACEBOOK: 'Facebook', INSTAGRAM: 'Instagram', WEBSITE: 'Website',
};
const STATUS_LABEL: Record<string, string> = { NEW: 'Baru', IN_PROGRESS: 'Proses' };
const PRIORITY_LABEL: Record<string, string> = {
  LOW: 'Rendah', NORMAL: 'Normal', HIGH: 'Tinggi', URGENT: 'Mendesak',
};

export function InboxReportClient() {
  const init = defaultRange();
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const [tz, setTz] = useState('Asia/Jakarta');
  const [channel, setChannel] = useState('');
  const [agentId, setAgentId] = useState('');
  const [tagId, setTagId] = useState('');
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [tags, setTags] = useState<Array<{ id: string; name: string }>>([]);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const sp = new URLSearchParams({ from, to, tz });
      if (channel) sp.set('channel', channel);
      if (agentId) sp.set('agentId', agentId);
      if (tagId) sp.set('tagId', tagId);
      const r = await fetch(`/api/inbox/report?${sp}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setData(j.data);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat laporan Inbox.');
    } finally {
      setLoading(false);
    }
  }, [from, to, tz, channel, agentId, tagId]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetch('/api/assignable-members?for=inbox').then((r) => r.json())
      .then((j) => { if (j.success) setAgents(j.data); }).catch(() => {});
    fetch('/api/tags?for=inbox').then((r) => r.json())
      .then((j) => { if (j.success) setTags(j.data); }).catch(() => {});
  }, []);

  const s = data?.summary;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold text-ink">Laporan Inbox</h1>
        <Link href="/inbox" className="btn-secondary">Kembali ke Inbox</Link>
      </div>

      <RangeFilter from={from} to={to} tz={tz} onFrom={setFrom} onTo={setTo} onTz={setTz} onApply={load}>
        <label className="text-[12.5px] text-muted">
          Kanal
          <select className="input mt-1 !py-2" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">Semua kanal</option>
            {Object.entries(CHANNEL_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className="text-[12.5px] text-muted">
          Agen
          <select className="input mt-1 !py-2" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Semua agen</option>
            <option value="woo">Woo / tanpa agen</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </label>
        <label className="text-[12.5px] text-muted">
          Label
          <select className="input mt-1 !py-2" value={tagId} onChange={(e) => setTagId(e.target.value)}>
            <option value="">Semua label</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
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
              { label: 'Percakapan dibuat', value: String(s.conversationsCreated) },
              { label: 'Pesan masuk / keluar', value: `${s.messagesIn} / ${s.messagesOut}` },
              {
                label: 'Rata-rata respons pertama',
                value: formatDurationId(s.firstResponse.avgSeconds),
                hint: `${s.firstResponse.sampleCount} terukur, ${s.firstResponseUnavailable} belum dibalas`,
              },
              {
                label: 'Rata-rata penyelesaian',
                value: formatDurationId(s.resolution.avgSeconds),
                hint: `${s.resolvedInRange} selesai dalam rentang, ${s.resolutionUnavailable} tanpa catatan waktu`,
              },
              { label: 'Backlog saat ini', value: String(s.backlogTotal) },
              {
                label: 'Skor CSAT',
                value: data.csat.avgScore === null ? 'Tidak tersedia' : `${data.csat.avgScore} / 5`,
                hint: `${data.csat.answered} dijawab dari ${data.csat.sent} terkirim`,
              },
              { label: 'Median respons pertama', value: formatDurationId(s.firstResponse.medianSeconds) },
              { label: 'Median penyelesaian', value: formatDurationId(s.resolution.medianSeconds) },
            ]}
          />
          {data.truncated ? (
            <p className="text-[12.5px] text-amber-700">
              Data melebihi batas agregat — persempit rentang/filter agar angka lengkap.
            </p>
          ) : null}
          <div className="grid gap-5 xl:grid-cols-2">
            <NumberedTable
              title="Backlog per status"
              head={['Status', 'Percakapan']}
              rows={data.backlogByStatus.map((r: any) => [STATUS_LABEL[r.status] ?? r.status, r.total])}
              emptyText="Tidak ada backlog."
            />
            <NumberedTable
              title="Backlog per prioritas"
              head={['Prioritas', 'Percakapan']}
              rows={data.backlogByPriority.map((r: any) => [PRIORITY_LABEL[r.priority] ?? r.priority, r.total])}
              emptyText="Tidak ada backlog."
            />
          </div>
          <NumberedTable
            title="Per kanal"
            head={['Kanal', 'Percakapan', 'Pesan masuk', 'Pesan keluar', 'Rata-rata respons pertama']}
            rows={data.byChannel.map((r: any) => [
              CHANNEL_LABEL[r.channel] ?? r.channel, r.conversations, r.messagesIn, r.messagesOut,
              formatDurationId(r.firstResponseAvgSeconds),
            ])}
            emptyText="Tidak ada percakapan dalam rentang ini."
          />
          <NumberedTable
            title="Per agen"
            head={['Agen', 'Percakapan', 'Selesai dalam rentang', 'Rata-rata respons pertama']}
            rows={data.byAgent.map((r: any) => [
              r.agentName, r.conversations, r.resolved, formatDurationId(r.firstResponseAvgSeconds),
            ])}
            emptyText="Tidak ada percakapan dalam rentang ini."
          />
          <NumberedTable
            title="Per label"
            head={['Label', 'Percakapan']}
            rows={data.byLabel.map((r: any) => [r.label, r.conversations])}
            emptyText="Tidak ada label pada percakapan dalam rentang ini."
          />
          <NumberedTable
            title="CSAT per agen"
            head={['Agen', 'Dijawab', 'Rata-rata skor']}
            rows={data.csat.byAgent.map((r: any) => [r.agentName, r.answered, r.avgScore ?? 'Tidak tersedia'])}
            emptyText="Belum ada survei CSAT yang dijawab dalam rentang ini."
          />
          <NumberedTable
            title="Distribusi skor CSAT"
            head={['Skor', 'Jumlah']}
            rows={data.csat.distribution.map((r: any) => [`${r.score} / 5`, r.total])}
            emptyText="Belum ada skor CSAT."
          />
          <Definitions
            items={[
              data.definitions.inboxFirstResponse,
              data.definitions.inboxResolution,
              data.definitions.inboxBacklog,
              data.definitions.csat,
            ]}
          />
        </>
      ) : null}
    </div>
  );
}
