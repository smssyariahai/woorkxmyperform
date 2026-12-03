// Halaman Tiket — Administrator Pusat. Semua tiket semua kantor, tampil
// tabel profesional: kartu ringkasan, filter (kantor / status / kategori /
// prioritas / pencarian), kolom detail, dan aksi cepat lewat menu titik tiga.
// Dijaga layout app/(dashboard)/admin/layout.tsx (Administrator Pusat /
// pemegang permission platform). Semua teks Bahasa Indonesia.
'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Play,
  Search,
  Ticket as TicketIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Card } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { TicketDetail } from '@/components/tiket/TicketDetail';
import { formatTanggalJam } from '@/lib/pengumuman/client';
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUSES,
  TICKET_STATUS_LABEL,
  getAdminTicket,
  listAdminTickets,
  replyAdminTicket,
  updateAdminTicket,
  type AdminTicketSummary,
  type MemberItem,
  type TicketItem,
  type TicketPriority,
  type TicketStatus,
} from '@/lib/tiket/client';

const STATUS_TONE: Record<string, 'green' | 'amber' | 'blue' | 'gray'> = {
  TERBUKA: 'blue',
  DIPROSES: 'amber',
  MENUNGGU_BALASAN: 'amber',
  SELESAI: 'green',
  DITUTUP: 'gray',
};

const PRIORITY_TONE: Record<string, 'red' | 'amber' | 'gray'> = {
  mendesak: 'red',
  tinggi: 'amber',
  rendah: 'gray',
  normal: 'gray',
};

export default function AdminTiketPage() {
  const [items, setItems] = useState<TicketItem[]>([]);
  const [organizations, setOrganizations] = useState<Array<{ id: string; name: string }>>([]);
  const [summary, setSummary] = useState<AdminTicketSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [orgFilter, setOrgFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [selected, setSelected] = useState<TicketItem | null>(null);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyId, setBusyId] = useState('');

  // Pencarian di-debounce 300 ms supaya tidak menembak API tiap ketikan.
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const fetchList = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const r = await listAdminTickets({
          organizationId: orgFilter || undefined,
          status: statusFilter || undefined,
          category: categoryFilter || undefined,
          priority: priorityFilter || undefined,
          q: q || undefined,
          limit: 100,
        });
        setItems(r.tickets);
        setOrganizations(r.organizations);
        setSummary(r.summary ?? null);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Gagal memuat tiket.';
        if (silent) toast.error(msg);
        else setError(msg);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [orgFilter, statusFilter, categoryFilter, priorityFilter, q]
  );

  useEffect(() => {
    fetchList();
  }, [fetchList]);

  const hasActiveFilters = Boolean(q || orgFilter || statusFilter || categoryFilter || priorityFilter);

  function resetFilters() {
    setQInput('');
    setQ('');
    setOrgFilter('');
    setStatusFilter('');
    setCategoryFilter('');
    setPriorityFilter('');
  }

  async function openDetail(id: string) {
    setDetailLoading(true);
    try {
      const r = await getAdminTicket(id);
      setSelected(r.ticket);
      setMembers(r.members ?? []);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal memuat tiket.');
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleReply(content: string) {
    if (!selected) return;
    const r = await replyAdminTicket(selected.id, content);
    setSelected(r.ticket);
    setItems((prev) => prev.map((t) => (t.id === r.ticket.id ? r.ticket : t)));
    toast.success('Balasan terkirim.');
  }

  async function handleUpdate(input: { status?: TicketStatus; priority?: TicketPriority; assignedToId?: string | null }) {
    if (!selected) return;
    const t = await updateAdminTicket(selected.id, input);
    const detail = await getAdminTicket(selected.id);
    setSelected(detail.ticket);
    setMembers(detail.members ?? []);
    setItems((prev) =>
      prev.map((x) =>
        x.id === t.id
          ? { ...x, status: t.status, priority: t.priority, assignedToId: t.assignedToId, assignedToName: t.assignedToName }
          : x
      )
    );
    toast.success('Tiket diperbarui.');
  }

  /** Aksi cepat dari menu titik tiga di tabel (tanpa membuka detail). */
  async function quickUpdate(id: string, status: TicketStatus) {
    setBusyId(id);
    try {
      const t = await updateAdminTicket(id, { status });
      setItems((prev) =>
        prev.map((x) => (x.id === t.id ? { ...x, status: t.status, priority: t.priority } : x))
      );
      toast.success(`Tiket ditandai ${TICKET_STATUS_LABEL[status]}.`);
      fetchList(true);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal memperbarui tiket.');
    } finally {
      setBusyId('');
    }
  }

  const openCount = summary?.terbuka ?? items.filter((t) => t.status === 'TERBUKA' || t.status === 'DIPROSES' || t.status === 'MENUNGGU_BALASAN').length;

  const statCards = [
    { label: 'Total Tiket', value: summary?.total ?? '…', icon: TicketIcon, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30' },
    { label: 'Masih Terbuka', value: summary?.terbuka ?? '…', icon: Clock, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
    { label: 'Mendesak', value: summary?.mendesak ?? '…', icon: AlertTriangle, tone: 'bg-red-50 text-red-600 dark:bg-red-900/30' },
    { label: 'Selesai', value: summary?.selesai ?? '…', icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
  ];

  if (selected) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Tiket — Administrator Pusat</h1>
          <p className="text-xs text-slate-500">
            {selected.organizationName ?? ''} • Detail tiket & balasan.
          </p>
        </div>
        {detailLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <TicketDetail
            ticket={selected}
            canManage
            members={members}
            onBack={() => {
              setSelected(null);
              fetchList();
            }}
            onReply={handleReply}
            onUpdate={handleUpdate}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-slate-800">Tiket — Administrator Pusat</h1>
        <p className="text-xs text-slate-500">
          Semua tiket semua kantor. {openCount > 0 ? `${openCount} tiket masih terbuka.` : 'Tidak ada tiket yang masih terbuka.'}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((c) => (
          <Card key={c.label} className="!p-5">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 items-center justify-center rounded-btn ${c.tone}`}>
                <c.icon className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[22px] font-bold text-ink leading-none">{c.value}</p>
                <p className="text-[12px] text-muted mt-1">{c.label}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-sm shrink-0">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              className="pl-9 !text-[13px]"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Cari judul atau deskripsi tiket…"
            />
          </div>
          <select className="input !w-auto shrink-0 !text-[13px]" value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)}>
            <option value="">Semua kantor</option>
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <select className="input !w-auto shrink-0 !text-[13px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">Semua status</option>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {TICKET_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <select className="input !w-auto shrink-0 !text-[13px]" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">Semua kategori</option>
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="input !w-auto shrink-0 !text-[13px]" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">Semua prioritas</option>
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TICKET_PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
          <button onClick={resetFilters} disabled={!hasActiveFilters && !loading} className="btn-ghost !py-2 text-[13px] disabled:opacity-50">
            Reset Filter
          </button>
        </div>
        <p className="mt-3 text-[12.5px] text-muted">
          Menampilkan {items.length}
          {summary ? ` dari ${summary.total} tiket` : ' tiket'}
          {items.length >= 100 ? ' (100 terbaru)' : ''}
          {loading ? ' — memuat…' : ''}
        </p>
      </Card>

      {loading ? (
        <Card>
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        </Card>
      ) : error ? (
        <ErrorState message={error} onRetry={() => fetchList()} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<TicketIcon className="h-7 w-7" />}
            title="Belum ada tiket"
            description={hasActiveFilters ? 'Tidak ada tiket yang cocok dengan filter ini.' : 'Belum ada tiket yang masuk dari kantor mana pun.'}
          />
          {hasActiveFilters && (
            <div className="text-center pb-4">
              <button onClick={resetFilters} className="btn-secondary !py-2 text-[13px]">Reset Filter</button>
            </div>
          )}
        </Card>
      ) : (
        <Card className="!p-0 overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">No</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Tiket</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Kantor</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Pelapor</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Kategori</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Prioritas</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Status</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Ditugaskan ke</th>
                <th className="px-4 py-3 font-semibold text-center sticky top-0 bg-white dark:bg-slate-900 z-10">Balasan</th>
                <th className="px-4 py-3 font-semibold sticky top-0 bg-white dark:bg-slate-900 z-10">Dibuat</th>
                <th className="px-4 py-3 font-semibold text-right sticky top-0 right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t, idx) => {
                const isClosed = t.status === 'SELESAI' || t.status === 'DITUTUP';
                return (
                  <tr key={t.id} className="border-b border-line last:border-0 align-top hover:bg-canvas/60">
                    <td className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                    <td className="px-4 py-3">
                      <button onClick={() => openDetail(t.id)} className="block max-w-[320px] text-left" title="Lihat detail tiket">
                        <span className="block font-semibold text-ink hover:text-brand truncate">{t.title}</span>
                        {t.description && (
                          <span className="block text-[12px] text-muted truncate">{t.description}</span>
                        )}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-medium text-ink whitespace-nowrap">{t.organizationName ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className="block font-medium text-ink whitespace-nowrap">{t.createdByName}</span>
                      {t.createdByEmail && (
                        <span className="block text-[12px] text-muted break-all">{t.createdByEmail}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge tone="gray">{t.category}</Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge tone={PRIORITY_TONE[t.priority] ?? 'gray'}>
                        {TICKET_PRIORITY_LABEL[t.priority as TicketPriority] ?? t.priority}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge tone={STATUS_TONE[t.status] ?? 'gray'}>
                        {TICKET_STATUS_LABEL[t.status as TicketStatus] ?? t.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {t.assignedToName ? (
                        <span className="font-medium text-ink">{t.assignedToName}</span>
                      ) : (
                        <span className="text-muted">Belum ditugaskan</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="font-semibold text-ink">{t.replyCount}</span>
                      <span className="text-muted"> balasan</span>
                    </td>
                    <td className="px-4 py-3 text-muted whitespace-nowrap">{formatTanggalJam(t.createdAt)}</td>
                    <td className="px-4 py-3 sticky right-0 bg-white dark:bg-slate-900">
                      <div className="flex justify-end">
                        <ActionMenu
                          disabled={busyId === t.id}
                          items={[
                            { label: 'Lihat Detail', icon: Eye, onClick: () => openDetail(t.id) },
                            { divider: true },
                            {
                              label: 'Tandai Diproses',
                              icon: Play,
                              hidden: t.status !== 'TERBUKA',
                              onClick: () => quickUpdate(t.id, 'DIPROSES'),
                            },
                            {
                              label: 'Tandai Selesai',
                              icon: Check,
                              hidden: isClosed,
                              onClick: () => quickUpdate(t.id, 'SELESAI'),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
