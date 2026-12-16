'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/useConfirm';
import { Power, Globe2, Trash2, Settings } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';

export function OfficesClient() {
  const { confirm, confirmDialog } = useConfirm();
  const router = useRouter();
  const [items, setItems] = useState<any[]>([]);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    const r = await fetch(`/api/super/offices?q=${encodeURIComponent(q)}`);
    const j = await r.json();
    if (j.success) setItems(j.data);
  }, [q]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // Bar filter "Tambah filter..." (ListFilter) — hanya pencarian teks,
  // semantik SAMA (q, server-side).
  function applyFilter(key: string, value: ListFilterValue) {
    if (key === 'q') setQ(value as string);
  }

  function removeFilter(key: string) {
    if (key === 'q') setQ('');
  }

  function resetFilters() {
    setQ('');
  }

  const filterKinds: ListFilterKind[] = [
    {
      key: 'q',
      label: 'Pencarian',
      type: 'search',
      placeholder: 'Cari kantor…',
      value: q,
    },
  ];

  async function toggleActive(o: any) {
    if (!(await confirm({ title: o.isActive ? 'Nonaktifkan kantor?' : 'Aktifkan kantor?', message: `Kantor "${o.name}" akan ${o.isActive ? 'dinonaktifkan — penggunanya tidak bisa masuk sampai diaktifkan lagi' : 'diaktifkan kembali'}.`, confirmLabel: o.isActive ? 'Ya, nonaktifkan' : 'Ya, aktifkan', variant: o.isActive ? 'danger' : 'primary' }))) return;
    try {
      const r = await fetch(`/api/super/offices/${o.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !o.isActive }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Kantor "${o.name}" ${o.isActive ? 'dinonaktifkan' : 'diaktifkan'}.`);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah status.');
    }
  }

  async function deleteOffice(o: any) {
    if (!(await confirm({ title: 'Hapus permanen kantor?', message: `Kantor "${o.name}" akan dihapus permanen.\n\nSemua data (pengguna, pelanggan, percakapan, broadcast, dll) akan hilang dan tidak bisa dikembalikan.`, confirmLabel: 'Ya, hapus permanen' }))) return;
    const sure = prompt(`Ketik HAPUS untuk mengonfirmasi penghapusan "${o.name}":`);
    if (sure !== 'HAPUS') { toast.info('Penghapusan dibatalkan.'); return; }
    try {
      const r = await fetch(`/api/super/offices/${o.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Kantor "${o.name}" dihapus permanen.`);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus kantor.');
    }
  }

  return (
    <div className="space-y-5">
      {confirmDialog}
      <div>
        <h1 className="text-[22px] font-bold text-ink">Kantor</h1>
      </div>

      <ListFilter
        kinds={filterKinds}
        onApply={applyFilter}
        onRemove={removeFilter}
        onReset={resetFilters}
      />

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((o) => (
          <Card key={o.id} className="!p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-btn bg-brand-900 text-white text-[16px] font-bold">
                  {o.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <Link href={`/admin/offices/${o.id}`} className="block truncate text-[15px] font-bold text-ink hover:text-brand">
                    {o.name}
                  </Link>
                  <p className="text-[12px] text-muted truncate">
                    {o.owners.map((x: any) => x.name).join(', ') || 'Tanpa admin'}
                  </p>
                </div>
              </div>
              <Badge tone={o.isActive ? 'green' : 'gray'}>{o.isActive ? 'Aktif' : 'Nonaktif'}</Badge>
            </div>
            {o.siteUrl && (
              <a
                href={o.siteUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline"
              >
                <Globe2 className="h-3.5 w-3.5" /> {o.siteUrl.replace('https://', '')}
              </a>
            )}
            {o.subscription && (
              <p className="mt-2 text-[12px] text-muted">
                Langganan{' '}
                <b className={o.subscription.status === 'ACTIVE' ? 'text-emerald-600' : 'text-amber-600'}>
                  {o.subscription.status === 'ACTIVE' ? 'Aktif' : o.subscription.status === 'PENDING_PAYMENT' ? 'Menunggu Pembayaran' : o.subscription.status}
                </b>
                {' · '}
                {o.subscription.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan'} · kuota {o.subscription.userQuota} user
                {o.subscription.endDate ? ` · s.d. ${new Date(o.subscription.endDate).toLocaleDateString('id-ID')}` : ''}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between text-[12.5px] text-muted">
              <span>{o.userCount} pengguna · {o.customerCount} pelanggan</span>
              <ActionMenu
                items={[
                  { label: 'Kelola', icon: Settings, onClick: () => router.push(`/admin/offices/${o.id}`) },
                  { label: o.isActive ? 'Nonaktifkan' : 'Aktifkan', icon: Power, onClick: () => toggleActive(o) },
                  { divider: true },
                  { label: 'Hapus permanen', icon: Trash2, danger: true, onClick: () => deleteOffice(o) },
                ]}
              />
            </div>
          </Card>
        ))}
      </div>
      {items.length === 0 && (
        <Card><p className="text-sm text-muted text-center py-8">Belum ada kantor. Buat kantor pertama di atas.</p></Card>
      )}

    </div>
  );
}
