'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { Receipt } from 'lucide-react';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { formatIDR } from '@/lib/modular';

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = {
  PAID: 'green',
  PENDING: 'amber',
  OVERDUE: 'red',
  CANCELLED: 'gray',
};

const STATUS_LABEL: Record<string, string> = {
  PAID: 'Lunas',
  PENDING: 'Menunggu Pembayaran',
  OVERDUE: 'Jatuh Tempo',
  CANCELLED: 'Dibatalkan',
};

export function InvoicesClient() {
  const [items, setItems] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (status) params.set('status', status);
    const r = await fetch(`/api/super/invoices?${params.toString()}`);
    const j = await r.json();
    if (j.success) setItems(j.data);
    else toast.error(j.message || 'Gagal memuat invoice.');
  }, [q, status]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // Bar filter "Tambah filter..." (ListFilter) — semantik SAMA (q + status,
  // server-side, tanpa pagination).
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
    else if (key === 'status') setStatus(value as string);
  }

  function removeFilter(key: string) {
    if (key === 'q') setQ('');
    else if (key === 'status') setStatus('');
  }

  function resetFilters() {
    setQ('');
    setStatus('');
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari nomor / nama kantor…',
      value: q,
    },
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { value: '', label: 'Semua status' },
        { value: 'PENDING', label: 'Menunggu Pembayaran' },
        { value: 'PAID', label: 'Lunas' },
        { value: 'CANCELLED', label: 'Dibatalkan' },
      ],
      value: status,
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-bold text-ink">Invoice</h1>
      </div>

      <ListFilter
        kinds={filterKinds}
        onApply={applyFilter}
        onRemove={removeFilter}
        onReset={resetFilters}
      />

      <Card className="!p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px] table-cards">
            <thead>
              <tr className="border-b border-line bg-canvas text-left text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold">No</th>
                <th className="px-4 py-3 font-semibold">Invoice</th>
                <th className="px-4 py-3 font-semibold">Kantor</th>
                <th className="px-4 py-3 font-semibold">Periode</th>
                <th className="px-4 py-3 font-semibold text-right">Total</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {items.map((inv, idx) => (
                <tr key={inv.id} className="border-b border-line last:border-0 hover:bg-canvas/60">
                  <td data-label="No" className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                  <td data-label="Invoice" className="px-4 py-3 font-medium text-ink whitespace-nowrap">
                    <Link href={`/admin/invoices/${inv.id}`} className="hover:text-brand">{inv.number}</Link>
                    <span className="block text-[12px] text-muted font-normal">
                      {new Date(inv.createdAt).toLocaleDateString('id-ID')} · {inv.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'}
                    </span>
                  </td>
                  <td data-label="Kantor" className="px-4 py-3">{inv.organizationName}</td>
                  <td data-label="Periode" className="px-4 py-3 whitespace-nowrap text-muted">
                    {new Date(inv.periodStart).toLocaleDateString('id-ID')} – {new Date(inv.periodEnd).toLocaleDateString('id-ID')}
                  </td>
                  <td data-label="Total" className="px-4 py-3 text-right font-semibold text-ink whitespace-nowrap">{formatIDR(inv.total)}</td>
                  <td data-label="Status" className="px-4 py-3">
                    <Badge tone={inv.isOverdue ? 'red' : STATUS_TONE[inv.status] ?? 'gray'}>
                      {inv.isOverdue ? 'Jatuh Tempo' : STATUS_LABEL[inv.status] ?? inv.status}
                    </Badge>
                  </td>
                  <td data-label="Aksi" className="px-4 py-3 text-right">
                    <Link href={`/admin/invoices/${inv.id}`} className="btn-ghost !py-1.5 !px-3 text-[12px]">Detail</Link>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted">
                    <Receipt className="h-6 w-6 mx-auto mb-2 opacity-50" />
                    Belum ada invoice.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
