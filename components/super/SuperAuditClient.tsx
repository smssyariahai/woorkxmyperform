'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, CardTitle } from '@/components/ui/primitives';
import { Pagination } from '@/components/ui/search';
import { Skeleton } from '@/components/ui/states';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { formatDateTime } from '@/lib/utils';
import { ShieldCheck } from 'lucide-react';

interface Log {
  id: string;
  action: string;
  module: string;
  description: string | null;
  ipAddress: string | null;
  createdAt: string;
  /** Fase 9 (F1): 'legacy' = aktivitas kantor, 'platform' = aktivitas Master/platform. */
  source?: 'legacy' | 'platform';
  user: { name: string; email: string } | null;
  organization: { name: string };
}

export function SuperAuditClient() {
  const [items, setItems] = useState<Log[]>([]);
  const [offices, setOffices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [officeId, setOfficeId] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '20' });
      if (q.trim()) params.set('q', q.trim());
      if (officeId) params.set('organizationId', officeId);
      const r = await fetch(`/api/super/audit?${params}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setItems(j.data.items);
      setTotalPages(j.data.totalPages);
      setOffices(j.data.offices);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [page, q, officeId]);

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [load]);

  // Bar filter "Tambah filter..." (ListFilter) — semantik SAMA (q +
  // organizationId, server-side). PERHATIAN: ganti kantor me-reset halaman,
  // tapi ganti teks search TIDAK me-reset halaman — dipertahankan.
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
    else if (key === 'office') { setOfficeId(value as string); setPage(1); }
  }

  function removeFilter(key: string) {
    if (key === 'q') setQ('');
    else if (key === 'office') { setOfficeId(''); setPage(1); }
  }

  function resetFilters() {
    setQ('');
    setOfficeId('');
    setPage(1);
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari aksi / deskripsi…',
      value: q,
    },
    {
      key: 'office',
      label: 'Kantor',
      type: 'select',
      options: [
        { value: '', label: 'Semua kantor' },
        ...offices.map((o) => ({ value: String(o.id), label: o.name })),
      ],
      value: officeId,
    },
  ];

  const rowStart = (page - 1) * 20;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-brand" /> Audit Global
        </h1>
      </div>

      <ListFilter
        kinds={filterKinds}
        onApply={applyFilter}
        onRemove={removeFilter}
        onReset={resetFilters}
      />

      {loading ? (
        <Skeleton className="h-64" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted text-center py-10">Tidak ada aktivitas tercatat.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table table-cards">
            <thead>
              <tr><th className="w-11 text-center">No</th><th>Waktu</th><th>Kantor</th><th>Pelaku</th><th>Aksi</th><th>Sumber</th><th>Deskripsi</th></tr>
            </thead>
            <tbody>
              {items.map((l, idx) => (
                <tr key={l.id}>
                  <td data-label="No" className="text-center text-muted">{rowStart + idx + 1}</td>
                  <td data-label="Waktu" className="whitespace-nowrap text-muted">{formatDateTime(l.createdAt)}</td>
                  <td data-label="Kantor" className="font-medium">{l.organization.name}</td>
                  <td data-label="Pelaku" className="text-muted">{l.user ? `${l.user.name}` : 'Sistem'}</td>
                  <td data-label="Aksi"><Badge tone="blue">{l.action}</Badge></td>
                  <td data-label="Sumber">{l.source === 'platform' ? <Badge tone="amber">Platform</Badge> : <Badge tone="gray">Kantor</Badge>}</td>
                  <td data-label="Deskripsi" className="text-muted max-w-md">{l.description ?? '—'}</td>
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
