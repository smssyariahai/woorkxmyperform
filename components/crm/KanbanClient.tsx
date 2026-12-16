'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Avatar, Badge, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { cn } from '@/lib/utils';
import { ArrowLeft, Plus, Pencil, Trash2, Handshake } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ConfirmDialog } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/utils';
import { DEAL_STATUS_LABELS } from '@/lib/crm/pipeline';
import { LeadModal } from './LeadModal';
import { DealModal, type DealFormValue } from './DealModal';

interface Lead {
  id: string;
  value: number | null;
  score: string | null;
  updatedAt: string;
  customer: { id: string; name: string; company: string | null; phone: string | null };
  owner: { id: string; name: string } | null;
}

interface Stage {
  id: string;
  name: string;
  color: string;
  leads: Lead[];
}

interface Deal {
  id: string;
  title: string;
  value: number | null;
  status: string;
  stageId: string;
  ownerId: string | null;
  customerId: string;
  expectedCloseAt: string | null;
  stage: { id: string; name: string };
  customer: { id: string; name: string; company: string | null };
  owner: { id: string; name: string } | null;
}

function money(v: number | null) {
  if (!v) return null;
  return 'Rp ' + v.toLocaleString('id-ID');
}

export function KanbanClient() {
  const [stages, setStages] = useState<Stage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [leadOpen, setLeadOpen] = useState(false);
  const [dealOpen, setDealOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<DealFormValue | null>(null);
  const [deletingDeal, setDeletingDeal] = useState<Deal | null>(null);
  const [dealBusy, setDealBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/leads');
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setStages(j.data);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat kanban.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadDeals = useCallback(async () => {
    try {
      const r = await fetch('/api/deals');
      const j = await r.json();
      if (j.success) setDeals(j.data.deals);
    } catch {
      // Daftar deal gagal dimuat tidak menghalangi kanban lead.
    }
  }, []);

  useEffect(() => {
    loadDeals();
  }, [loadDeals]);

  async function doDeleteDeal() {
    if (!deletingDeal) return;
    setDealBusy(true);
    try {
      const r = await fetch(`/api/deals/${deletingDeal.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Deal dihapus.');
      setDeletingDeal(null);
      loadDeals();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus deal.');
    } finally {
      setDealBusy(false);
    }
  }

  async function moveLead(leadId: string, stageId: string) {
    // optimistic update
    const prev = stages;
    setStages((ss) => {
      let moved: Lead | null = null;
      const next = ss.map((s) => {
        const found = s.leads.find((l) => l.id === leadId);
        if (found) moved = found;
        return { ...s, leads: s.leads.filter((l) => l.id !== leadId) };
      });
      if (!moved) return ss;
      return next.map((s) => (s.id === stageId ? { ...s, leads: [moved!, ...s.leads] } : s));
    });
    try {
      const r = await fetch(`/api/leads/${leadId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageId }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Tahap calon pelanggan diperbarui.');
    } catch (e: any) {
      setStages(prev);
      toast.error(e.message || 'Gagal memindahkan calon pelanggan.');
    }
  }

  return (
    <div className="">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <Link href="/crm" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-brand mb-1">
            <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke CRM
          </Link>
          <h1 className="text-[22px] font-bold text-ink">Papan Calon Pelanggan</h1>
          <p className="mt-1 text-[13px] text-muted">Seret kartu ke tahap lain, atau pakai pilihan “Pindah ke tahap” di tiap kartu — bisa disentuh dan dipakai dengan keyboard.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => { setEditingDeal(null); setDealOpen(true); }}>
            <Handshake className="h-4 w-4" /> Buat Peluang
          </button>
          <Button onClick={() => setLeadOpen(true)}>
            <Plus className="h-4 w-4" /> Tambah Calon Pelanggan
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex gap-4 overflow-x-auto">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="w-[280px] shrink-0 space-y-3">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="card"><ErrorState message={error} onRetry={load} /></div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4 items-start">
          {stages.map((s) => (
            <div
              key={s.id}
              className={cn(
                'w-[280px] shrink-0 rounded-card bg-slate-100/80 dark:bg-slate-800/50 border border-line/60 p-3 min-h-[300px] transition-colors',
                dragId && 'border-dashed'
              )}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragId) moveLead(dragId, s.id);
                setDragId(null);
              }}
            >
              <div className="flex items-center gap-2 px-1 pb-3">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                <CardTitle className="!text-[13px]">{s.name}</CardTitle>
                <Badge tone="gray" className="ml-auto">{s.leads.length}</Badge>
              </div>
              <div className="space-y-2.5">
                {s.leads.map((l) => (
                  <div
                    key={l.id}
                    draggable
                    onDragStart={() => setDragId(l.id)}
                    onDragEnd={() => setDragId(null)}
                    className={cn(
                      'card !p-3.5 cursor-grab active:cursor-grabbing hover:shadow-pop transition-shadow',
                      dragId === l.id && 'opacity-50'
                    )}
                  >
                    <Link href={`/crm/customers/${l.customer.id}`} className="flex items-center gap-2.5">
                      <Avatar name={l.customer.name} size={32} />
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px] font-semibold text-ink hover:text-brand">
                          {l.customer.name}
                        </span>
                        {l.customer.company && (
                          <span className="block truncate text-[12px] text-muted">{l.customer.company}</span>
                        )}
                      </span>
                    </Link>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                      {money(l.value) && <Badge tone="green">{money(l.value)}</Badge>}
                      {l.owner && <span>· {l.owner.name}</span>}
                    </div>
                    {/* Alternatif sentuh/keyboard untuk drag (Fase 5):
                        pindah tahap lewat pilihan, tanpa menyeret. */}
                    <label className="mt-3 block">
                      <span className="mb-1 block text-[12px] font-medium text-muted">
                        Pindah ke tahap
                      </span>
                      <select
                        className="input !py-2"
                        value={s.id}
                        aria-label={`Pindah ${l.customer.name} ke tahap lain`}
                        onChange={(e) => {
                          if (e.target.value !== s.id) moveLead(l.id, e.target.value);
                        }}
                      >
                        {stages.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ))}
                {s.leads.length === 0 && (
                  <p className="text-center text-[12.5px] text-muted py-6 border border-dashed border-line rounded-xl">
                    Belum ada calon pelanggan di tahap ini
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && !error && (
        <div className="mt-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="text-[16px] font-bold text-ink">Peluang Penjualan</h2>
            <button className="btn-secondary" onClick={() => { setEditingDeal(null); setDealOpen(true); }}>
              <Plus className="h-4 w-4" /> Buat Peluang
            </button>
          </div>
          {deals.length === 0 ? (
            <div className="card">
              <EmptyState
                title="Belum ada peluang penjualan"
                description="Peluang penjualan adalah calon transaksi bernilai dari pelanggan. Buat yang pertama dari tombol Buat Peluang."
              />
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-11 !px-3 !text-center !normal-case">No</th>
                    <th>Deal</th>
                    <th>Pelanggan</th>
                    <th>Nilai</th>
                    <th>Tahap</th>
                    <th>Status</th>
                    <th>Closing</th>
                    <th>Pemilik</th>
                    <th className="!text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {deals.map((d, idx) => (
                    <tr key={d.id}>
                      <td className="!px-3 text-center text-muted">{idx + 1}</td>
                      <td className="font-semibold text-ink">{d.title}</td>
                      <td>
                        <Link href={`/crm/customers/${d.customer.id}`} className="text-brand hover:underline">
                          {d.customer.name}
                        </Link>
                      </td>
                      <td className="text-[13px] text-muted">{money(d.value) ?? '-'}</td>
                      <td><Badge tone="blue">{d.stage.name}</Badge></td>
                      <td>
                        <Badge tone={d.status === 'WON' ? 'green' : d.status === 'LOST' ? 'gray' : 'amber'}>
                          {DEAL_STATUS_LABELS[d.status] ?? d.status}
                        </Badge>
                      </td>
                      <td className="text-[13px] text-muted">
                        {d.expectedCloseAt ? formatDateTime(d.expectedCloseAt) : '-'}
                      </td>
                      <td className="text-[13px] text-muted">{d.owner?.name ?? '-'}</td>
                      <td>
                        <div className="flex justify-end">
                          <ActionMenu
                            items={[
                              {
                                label: 'Ubah',
                                icon: Pencil,
                                onClick: () => {
                                  setEditingDeal({
                                    id: d.id,
                                    title: d.title,
                                    value: d.value,
                                    stageId: d.stageId,
                                    status: d.status,
                                    expectedCloseAt: d.expectedCloseAt,
                                    ownerId: d.ownerId,
                                    customerId: d.customerId,
                                  });
                                  setDealOpen(true);
                                },
                              },
                              { divider: true },
                              { label: 'Hapus', icon: Trash2, danger: true, onClick: () => setDeletingDeal(d) },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <LeadModal open={leadOpen} onClose={() => setLeadOpen(false)} onSaved={load} />
      <DealModal
        open={dealOpen}
        onClose={() => setDealOpen(false)}
        onSaved={loadDeals}
        editing={editingDeal}
      />
      <ConfirmDialog
        open={!!deletingDeal}
        onClose={() => setDeletingDeal(null)}
        onConfirm={doDeleteDeal}
        loading={dealBusy}
        title="Hapus deal"
        message={`Yakin ingin menghapus deal ${deletingDeal?.title}?`}
        confirmLabel="Ya, hapus"
      />

      {!loading && !error && stages.every((s) => s.leads.length === 0) && (
        <div className="card mt-2">
          <EmptyState
            title="Belum ada calon pelanggan"
            description="Papan masih kosong. Tambahkan calon pelanggan dari pelanggan yang sudah ada, atau ubah tahap pelanggan di CRM — kartunya dibuat otomatis mengikuti tahapnya."
            action={
              <Button onClick={() => setLeadOpen(true)}>
                <Plus className="h-4 w-4" /> Tambah Calon Pelanggan
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}
