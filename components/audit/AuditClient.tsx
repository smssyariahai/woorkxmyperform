'use client';

import { useCallback, useEffect, useState } from 'react';
import { Avatar, Badge } from '@/components/ui/primitives';
import { Pagination } from '@/components/ui/search';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { Skeleton, ErrorState, NoResults } from '@/components/ui/states';
import { formatDateTime } from '@/lib/utils';
import { ShieldCheck } from 'lucide-react';

interface Log {
  id: string;
  action: string;
  module: string;
  description: string | null;
  ipAddress: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string } | null;
}

const MODULES = ['AUTH', 'CRM', 'INBOX', 'BROADCAST', 'BOT', 'TEAM', 'CHANNELS', 'SETTINGS', 'SECURITY', 'WORKSPACE'];

export function AuditClient() {
  const [items, setItems] = useState<Log[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [module, setModule] = useState('');
  const [action, setAction] = useState('');
  const [date, setDate] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '15' });
      if (module) params.set('module', module);
      if (action.trim()) params.set('action', action.trim().toUpperCase());
      if (date) params.set('date', date);
      const r = await fetch(`/api/audit?${params}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setItems(j.data.items);
      setTotalPages(j.data.totalPages);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat audit log.');
    } finally {
      setLoading(false);
    }
  }, [page, module, action, date]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [module, action, date]);

  const hasFilter = module !== '' || action.trim() !== '' || date !== '';

  // Bar filter "Tambah filter..." (ListFilter): nilai + semantik SAMA seperti
  // kontrol lama (module / action / date, via GET /api/audit); hanya
  // tampilannya yang diganti. Aksi tetap dikirim UPPERCASE (juga ditegaskan
  // di load()). Tidak ada jenis Pencarian bebas — SearchInput memang tidak
  // dipakai di halaman ini.
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'module') setModule(value as string);
    else if (key === 'action') setAction((value as string).toUpperCase());
    else if (key === 'date') setDate(value as string);
    setPage(1);
  }

  function removeFilter(key: string) {
    applyFilter(key, '');
  }

  function resetFilters() {
    setModule('');
    setAction('');
    setDate('');
    setPage(1);
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'module',
      label: 'Modul',
      type: 'select',
      options: MODULES.map((m) => ({ value: m, label: m })),
      value: module,
    },
    {
      key: 'action',
      label: 'Aksi',
      type: 'search',
      placeholder: 'Filter aksi (mis. LOGIN)',
      value: action,
    },
    {
      key: 'date',
      label: 'Tanggal',
      type: 'date',
      value: date,
    },
  ];

  const rowStart = (page - 1) * 15;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Audit Log</h1>
      </div>

      <div className="card !p-4">
        <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetFilters} />
      </div>

      {loading ? (
        <div className="table-wrap p-4 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : error ? (
        <div className="card"><ErrorState message={error} onRetry={load} /></div>
      ) : items.length === 0 ? (
        <div className="card">
          <NoResults onClear={hasFilter ? () => { setModule(''); setAction(''); setDate(''); } : undefined} />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th className="w-11 text-center">No</th>
                <th>Waktu</th>
                <th>User</th>
                <th>Aksi</th>
                <th>Modul</th>
                <th>Deskripsi</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {items.map((l, idx) => (
                <tr key={l.id}>
                  <td data-label="No" className="text-center text-muted">{rowStart + idx + 1}</td>
                  <td data-label="Waktu" className="text-[12.5px] text-muted whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                  <td data-label="User">
                    {l.user ? (
                      <span className="flex items-center gap-2">
                        <Avatar name={l.user.name} size={28} />
                        <span className="text-[13px] font-medium text-ink">{l.user.name}</span>
                      </span>
                    ) : (
                      <span className="text-[13px] text-muted">Sistem</span>
                    )}
                  </td>
                  <td data-label="Aksi">
                    <Badge tone="blue">{l.action.replace(/_/g, ' ')}</Badge>
                  </td>
                  <td data-label="Modul" className="text-[13px] text-muted">{l.module}</td>
                  <td data-label="Deskripsi" className="text-[13px] text-ink max-w-[380px]">{l.description ?? '-'}</td>
                  <td data-label="IP" className="text-[12.5px] text-muted">{l.ipAddress ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onPage={setPage} />
        </div>
      )}
    </div>
  );
}
