'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { cn, timeAgo } from '@/lib/utils';
import { channelMeta } from './channel-meta';
import { Avatar, Badge } from '@/components/ui/primitives';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { ChatThread } from './ChatThread';
import { CustomerPanel } from './CustomerPanel';
import { MessageSquare, Trash2, CheckSquare, X, RefreshCw, Volume2, VolumeX, Bookmark, Pencil } from 'lucide-react';
import { isSnoozed, PRIORITY_LABEL } from '@/lib/inbox/conversation-meta';
import { toast } from 'sonner';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Modal } from '@/components/ui/modal';

export interface ConversationItem {
  id: string;
  channelType: string;
  status: string;
  priority: string;
  snoozedUntil: string | null;
  assignedTo: string;
  tags: { id: string; name: string; color: string }[];
  assignee: { id: string; name: string } | null;
  assignedTeam?: { id: string; name: string } | null;
  lastMessageAt: string | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    photoUrl: string | null;
    stage: string;
    unreadCount: number;
    business: string | null;
    interest: string | null;
    budget: string | null;
    score: string | null;
    nextFollowUp: string | null;
  };
  lastMessage: {
    body: string;
    senderType: string;
    createdAt: string;
    messageType?: string | null;
    attachmentName?: string | null;
  } | null;
}

interface SavedViewItem {
  id: string;
  name: string;
  definition: {
    filter?: string;
    status?: string;
    channel?: string;
    priority?: string;
    tagId?: string;
    assignee?: string;
    q?: string;
  };
}

const FILTERS = [
  { key: 'all', label: 'Semua' },
  { key: 'unread', label: 'Belum dibaca' },
  { key: 'new', label: 'Baru' },
  { key: 'in_progress', label: 'Proses' },
  { key: 'resolved', label: 'Selesai' },
  { key: 'snoozed', label: 'Ditunda' },
];

const STATUS_BADGE: Record<string, { label: string; tone: 'blue' | 'amber' | 'green' | 'gray' }> = {
  NEW: { label: 'Baru', tone: 'blue' },
  IN_PROGRESS: { label: 'Proses', tone: 'amber' },
  RESOLVED: { label: 'Selesai', tone: 'green' },
};

// Prioritas Normal (default) tidak dibadge agar daftar tetap rapi.
const PRIORITY_BADGE: Record<string, { tone: 'amber' | 'red' | 'gray' }> = {
  LOW: { tone: 'gray' },
  HIGH: { tone: 'amber' },
  URGENT: { tone: 'red' },
};

export function InboxClient() {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [priority, setPriority] = useState('');
  const [tagId, setTagId] = useState('');
  // Filter Fase 2: kanal + agen; SavedView pribadi; pagination cursor.
  const [channel, setChannel] = useState('');
  const [assignee, setAssignee] = useState('');
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [views, setViews] = useState<SavedViewItem[]>([]);
  const [activeViewId, setActiveViewId] = useState('');
  const [viewModal, setViewModal] = useState<{ mode: 'save' | 'rename'; name: string } | null>(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [nextCursor, setNextCursor] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [tagCatalog, setTagCatalog] = useState<{ id: string; name: string }[]>([]);
  const [muted, setMuted] = useState(false);
  const [totalUnread, setTotalUnread] = useState(0);
  const mutedRef = useRef(false);
  const selectedIdRef = useRef<string | null>(searchParams.get('c'));
  const audioRef = useRef<AudioContext | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('c'));
  const [mobileView, setMobileView] = useState<'list' | 'thread'>(searchParams.get('c') ? 'thread' : 'list');
  const [rtEvent, setRtEvent] = useState<{ type: string; conversationId: string; message?: any } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [refreshingPhotos, setRefreshingPhotos] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const listParams = useCallback(() => {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (q.trim()) params.set('q', q.trim());
    if (priority) params.set('priority', priority);
    if (tagId) params.set('tag', tagId);
    if (channel) params.set('channel', channel);
    if (assignee) params.set('assignee', assignee);
    return params;
  }, [filter, q, priority, tagId, channel, assignee]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const r = await fetch(`/api/conversations?${listParams()}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (silent) {
        // Polling/realtime: segarkan halaman pertama tanpa membuang
        // halaman lama yang sudah dimuat via "Muat lebih banyak".
        setItems((prev) => {
          const firstIds = new Set((j.data as ConversationItem[]).map((c) => c.id));
          const older = prev.filter((c) => !firstIds.has(c.id));
          return [...j.data, ...older];
        });
      } else {
        setItems(j.data);
        setNextCursor(r.headers.get('X-Next-Cursor') || '');
      }
      const headerUnread = Number(r.headers.get('X-Total-Unread'));
      if (Number.isFinite(headerUnread)) setTotalUnread(headerUnread);
    } catch (e: any) {
      if (!silent) setError(e.message || 'Gagal memuat percakapan.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [listParams]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = listParams();
      params.set('cursor', nextCursor);
      const r = await fetch(`/api/conversations?${params}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setItems((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...(j.data as ConversationItem[]).filter((c) => !seen.has(c.id))];
      });
      setNextCursor(r.headers.get('X-Next-Cursor') || '');
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat percakapan berikutnya.');
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Mute notifikasi bunyi tersimpan di browser ini.
  useEffect(() => {
    try {
      const m = localStorage.getItem('woork-inbox-muted') === '1';
      setMuted(m);
      mutedRef.current = m;
    } catch {}
  }, []);

  function toggleMute() {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      try {
        localStorage.setItem('woork-inbox-muted', next ? '1' : '0');
      } catch {}
      return next;
    });
  }

  // Katalog label untuk filter label percakapan.
  useEffect(() => {
    let alive = true;
    fetch('/api/tags?for=inbox')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setTagCatalog(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Daftar agen (filter agen) + tampilan tersimpan pribadi (Fase 2).
  useEffect(() => {
    let alive = true;
    fetch('/api/assignable-members?for=inbox')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setMembers(j.data);
      })
      .catch(() => {});
    fetch('/api/saved-views?module=INBOX')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setViews(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function currentDefinition(): SavedViewItem['definition'] {
    return {
      ...(filter !== 'all' ? { filter } : {}),
      ...(channel ? { channel } : {}),
      ...(priority ? { priority } : {}),
      ...(tagId ? { tagId } : {}),
      ...(assignee ? { assignee } : {}),
      ...(q.trim() ? { q: q.trim() } : {}),
    };
  }

  function applyView(view: SavedViewItem) {
    const d = view.definition ?? {};
    setFilter(d.filter || 'all');
    setChannel(d.channel || '');
    setPriority(d.priority || '');
    setTagId(d.tagId || '');
    setAssignee(d.assignee || '');
    setQ(d.q || '');
    setActiveViewId(view.id);
  }

  async function submitViewModal() {
    if (!viewModal || viewBusy) return;
    const name = viewModal.name.trim();
    if (!name) return;
    setViewBusy(true);
    try {
      const isRename = viewModal.mode === 'rename';
      const r = await fetch(isRename ? `/api/saved-views/${activeViewId}` : '/api/saved-views', {
        method: isRename ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isRename ? { name } : { module: 'INBOX', name, definition: currentDefinition() },
        ),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (isRename) {
        setViews((prev) => prev.map((v) => (v.id === j.data.id ? j.data : v)));
        toast.success('Nama tampilan diubah.');
      } else {
        setViews((prev) => [...prev, j.data].sort((a, b) => a.name.localeCompare(b.name, 'id')));
        setActiveViewId(j.data.id);
        toast.success('Tampilan tersimpan.');
      }
      setViewModal(null);
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan tampilan.');
    } finally {
      setViewBusy(false);
    }
  }

  async function deleteActiveView() {
    const view = views.find((v) => v.id === activeViewId);
    if (!view || viewBusy) return;
    if (!confirm(`Hapus tampilan "${view.name}"?`)) return;
    setViewBusy(true);
    try {
      const r = await fetch(`/api/saved-views/${view.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setViews((prev) => prev.filter((v) => v.id !== view.id));
      setActiveViewId('');
      toast.success('Tampilan dihapus.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus tampilan.');
    } finally {
      setViewBusy(false);
    }
  }

  // Bunyi notifikasi singkat via Web Audio (tanpa file eksternal).
  const playDing = useCallback(() => {
    if (mutedRef.current) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      if (!audioRef.current) audioRef.current = new Ctx();
      const ctx = audioRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const t0 = ctx.currentTime;
      [880, 1318.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0 + i * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.12 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.12 + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0 + i * 0.12);
        osc.stop(t0 + i * 0.12 + 0.25);
      });
    } catch {}
  }, []);

  // Tarik foto profil WA pelanggan yang belum ada / sudah lewat 7 hari.
  const refreshPhotos = useCallback(async () => {
    if (refreshingPhotos) return;
    setRefreshingPhotos(true);
    try {
      const r = await fetch('/api/conversations/refresh-photos', { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      const d = j.data;
      if (d.checked === 0) toast.success('Semua foto profil sudah terbaru.');
      else if (d.updated === 0) toast.success(`${d.unavailable} pelanggan tidak punya foto yang bisa diambil (privasi).`);
      else toast.success(`${d.updated} foto diperbarui${d.unavailable ? `, ${d.unavailable} tidak ada foto (privasi)` : ''}.`);
      load(true);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memperbarui foto profil.');
    } finally {
      setRefreshingPhotos(false);
    }
  }, [refreshingPhotos, load]);

  // polling ringan sebagai cadangan bila SSE terputus
  useEffect(() => {
    timer.current = setInterval(() => load(true), 15000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [load]);

  // real-time via SSE — pesan baru langsung muncul tanpa refresh
  useEffect(() => {
    const es = new EventSource('/api/realtime');
    const onMessage = (e: MessageEvent) => {
      try {
        const d = JSON.parse(e.data);
        setRtEvent({ type: 'message:new', conversationId: d.conversationId, message: d.message });
        // Bunyi hanya untuk pesan PELANGGAN di percakapan yang tidak
        // sedang dibuka — bukan pesan sendiri/tim/Woo/sistem, dan
        // catatan internal tidak pernah jadi message:new.
        if (d.message?.senderType === 'CUSTOMER' && d.conversationId !== selectedIdRef.current) {
          playDing();
        }
        load(true); // segarkan daftar (urutan + unread)
      } catch {}
    };
    const onConv = () => load(true);
    es.addEventListener('message:new', onMessage as EventListener);
    es.addEventListener('conversation:update', onConv);
    // EventSource otomatis reconnect bila koneksi putus
    return () => es.close();
  }, [load, playDing]);

  function select(id: string) {
    setSelectedId(id);
    setMobileView('thread');
    // Detail thread menandai dibaca di server; badge daftar langsung akurat.
    const opened = items.find((i) => i.id === id);
    if (opened?.customer.unreadCount) {
      setTotalUnread((prev) => Math.max(0, prev - opened.customer.unreadCount));
    }
    setItems((prev) =>
      prev.map((i) =>
        i.id === id ? { ...i, customer: { ...i.customer, unreadCount: 0 } } : i,
      ),
    );
  }

  function toggleCheck(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (checked.size === items.length && items.length > 0) {
      setChecked(new Set());
    } else {
      setChecked(new Set(items.map((i) => i.id)));
    }
  }

  function exitSelectMode() {
    setSelectMode(false);
    setChecked(new Set());
  }

  async function deleteOne(id: string, name: string) {
    if (!confirm(`Hapus percakapan dengan ${name}? Semua pesan di dalamnya ikut terhapus.`)) return;
    setDeleting(true);
    try {
      const r = await fetch(`/api/conversations/${id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (selectedId === id) setSelectedId(null);
      setChecked((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      load(true);
    } catch (e: any) {
      alert(e.message || 'Gagal menghapus percakapan.');
    } finally {
      setDeleting(false);
    }
  }

  async function deleteSelected() {
    if (checked.size === 0) return;
    if (!confirm(`Hapus ${checked.size} percakapan yang dipilih? Semua pesan di dalamnya ikut terhapus.`)) return;
    setDeleting(true);
    try {
      const r = await fetch('/api/conversations/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...checked] }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (selectedId && checked.has(selectedId)) setSelectedId(null);
      exitSelectMode();
      load(true);
    } catch (e: any) {
      alert(e.message || 'Gagal menghapus percakapan.');
    } finally {
      setDeleting(false);
    }
  }

  const selected = items.find((i) => i.id === selectedId) ?? null;

  // Filter via ListFilter ("Tambah filter…") — status percakapan + pencarian.
  // Nilai '' = 'all' (semua) agar chip tidak tampil saat tidak ada filter.
  const filterKinds: ListFilterKind[] = [
    {
      key: 'filter',
      label: 'Status',
      type: 'select',
      value: filter === 'all' ? '' : filter,
      options: FILTERS.map((f) => ({ value: f.key === 'all' ? '' : f.key, label: f.label })),
    },
    { key: 'q', label: 'Pencarian', type: 'search', value: q, placeholder: 'Cari nama atau pesan' },
    {
      key: 'priority',
      label: 'Prioritas',
      type: 'select',
      value: priority,
      options: [
        { value: 'URGENT', label: 'Mendesak' },
        { value: 'HIGH', label: 'Tinggi' },
        { value: 'NORMAL', label: 'Normal' },
        { value: 'LOW', label: 'Rendah' },
      ],
    },
    {
      key: 'tag',
      label: 'Label',
      type: 'select',
      value: tagId,
      options: tagCatalog.map((t) => ({ value: t.id, label: t.name })),
    },
    {
      key: 'channel',
      label: 'Kanal',
      type: 'select',
      value: channel,
      options: [
        { value: 'WHATSAPP', label: 'WhatsApp' },
        { value: 'FACEBOOK', label: 'Facebook' },
        { value: 'INSTAGRAM', label: 'Instagram' },
        { value: 'WEBSITE', label: 'Website' },
      ],
    },
    {
      key: 'assignee',
      label: 'Agen',
      type: 'select',
      value: assignee,
      options: [
        { value: 'woo', label: 'Woo AI-Agent' },
        { value: 'team', label: 'Tim' },
        ...members.map((m) => ({ value: m.id, label: m.name })),
      ],
    },
  ];

  function applyFilter(key: string, value: ListFilterValue) {
    setActiveViewId('');
    if (key === 'filter') setFilter(typeof value === 'string' && value ? value : 'all');
    if (key === 'q') setQ(typeof value === 'string' ? value : '');
    if (key === 'priority') setPriority(typeof value === 'string' ? value : '');
    if (key === 'tag') setTagId(typeof value === 'string' ? value : '');
    if (key === 'channel') setChannel(typeof value === 'string' ? value : '');
    if (key === 'assignee') setAssignee(typeof value === 'string' ? value : '');
  }

  function removeFilter(key: string) {
    setActiveViewId('');
    if (key === 'filter') setFilter('all');
    if (key === 'q') setQ('');
    if (key === 'priority') setPriority('');
    if (key === 'tag') setTagId('');
    if (key === 'channel') setChannel('');
    if (key === 'assignee') setAssignee('');
  }

  function resetFilters() {
    setActiveViewId('');
    setFilter('all');
    setQ('');
    setPriority('');
    setTagId('');
    setChannel('');
    setAssignee('');
  }


  return (
    <div className="flex h-[calc(100dvh-4rem)]">
      {/* Kolom daftar percakapan */}
      <div
        className={cn(
          'w-full sm:w-[320px] lg:w-[340px] shrink-0 flex-col border-r border-line bg-white dark:bg-slate-900',
          mobileView === 'list' ? 'flex' : 'hidden sm:flex'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 pt-3 pb-2">
          <span className="inline-flex items-center gap-2 text-[15px] font-bold text-ink">
            Inbox
            {totalUnread > 0 && (
              <span className="badge-red !px-1.5" title="Pesan belum dibaca">
                {totalUnread > 99 ? '99+' : totalUnread}
              </span>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <button
              onClick={toggleMute}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={muted ? 'Nyalakan bunyi notifikasi pesan baru' : 'Bisukan bunyi notifikasi pesan baru'}
              aria-label={muted ? 'Nyalakan bunyi notifikasi' : 'Bisukan bunyi notifikasi'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              onClick={refreshPhotos}
              disabled={refreshingPhotos}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-medium text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
              title="Perbarui foto profil WA pelanggan yang belum ada"
            >
              <RefreshCw className={cn('h-4 w-4', refreshingPhotos && 'animate-spin')} /> Foto
            </button>
            {!selectMode ? (
              <button
                onClick={() => setSelectMode(true)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-medium text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title="Pilih percakapan"
              >
                <CheckSquare className="h-4 w-4" /> Pilih
              </button>
            ) : (
              <button
                onClick={exitSelectMode}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-medium text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="h-4 w-4" /> Batal
              </button>
            )}
            <Link
              href="/inbox/laporan"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-medium text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Laporan
            </Link>
            <span className="hidden min-[420px]:inline-flex" title="Woo AI-Agent adalah asisten AI WOORK untuk percakapan pelanggan.">
              <Badge tone="green">Woo AI-Agent</Badge>
            </span>
          </span>
        </div>
        {selectMode && (
          <div className="flex items-center gap-3 px-4 pb-2">
            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-ink cursor-pointer select-none">
              <input
                type="checkbox"
                className="h-4 w-4 rounded accent-brand"
                checked={items.length > 0 && checked.size === items.length}
                onChange={toggleSelectAll}
              />
              Pilih semua
            </label>
            <span className="text-[12px] text-muted">{checked.size} dipilih</span>
            <button
              onClick={deleteSelected}
              disabled={checked.size === 0 || deleting}
              className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-danger px-3.5 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-40 transition-opacity"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? 'Menghapus…' : 'Hapus'}
            </button>
          </div>
        )}
        <div className="px-4 pb-3">
          <ListFilter kinds={filterKinds} onApply={applyFilter} onRemove={removeFilter} onReset={resetFilters} />
        </div>
        {/* Tampilan tersimpan pribadi (Fase 2): terapkan, simpan filter
            saat ini, ubah nama/hapus via menu ⋮. */}
        <div className="flex items-center gap-2 px-4 pb-3">
          <Bookmark className="h-4 w-4 shrink-0 text-muted" />
          <select
            value={activeViewId}
            onChange={(e) => {
              const view = views.find((v) => v.id === e.target.value);
              if (view) applyView(view);
              else setActiveViewId('');
            }}
            className="input min-w-0 flex-1 font-medium"
            aria-label="Tampilan tersimpan"
          >
            <option value="">Tampilan tersimpan…</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setViewModal({ mode: 'save', name: '' })}
            className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[12.5px] font-medium text-muted hover:text-brand hover:border-brand/40 transition-colors"
            title="Simpan filter saat ini sebagai tampilan"
          >
            Simpan
          </button>
          {activeViewId && (
            <ActionMenu
              label="Menu tampilan tersimpan"
              items={[
                {
                  label: 'Ubah nama',
                  icon: Pencil,
                  disabled: viewBusy,
                  onClick: () =>
                    setViewModal({
                      mode: 'rename',
                      name: views.find((v) => v.id === activeViewId)?.name ?? '',
                    }),
                },
                {
                  label: 'Hapus tampilan',
                  icon: Trash2,
                  danger: true,
                  disabled: viewBusy,
                  onClick: deleteActiveView,
                },
              ]}
            />
          )}
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {loading && (
            <div className="space-y-2 px-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex gap-3 p-3">
                  <Skeleton className="h-10 w-10 !rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-2/3" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {error && <ErrorState message={error} onRetry={() => load()} />}
          {!loading && !error && items.length === 0 && (
            <EmptyState
              icon={<MessageSquare className="h-7 w-7" />}
              title="Belum ada percakapan"
              description="Percakapan baru dari pelanggan akan muncul di sini."
            />
          )}
          {!loading &&
            !error &&
            items.map((c) => {
              const meta = channelMeta(c.channelType);
              const isWoo = c.assignedTo === 'WOO';
              return (
                <div
                  key={c.id}
                  className={cn(
                    'group flex items-center gap-1 rounded-xl transition-colors',
                    c.id === selectedId
                      ? 'bg-brand-50 dark:bg-brand-900/25'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  )}
                >
                  {selectMode && (
                    <input
                      type="checkbox"
                      className="ml-2 h-4 w-4 shrink-0 rounded accent-brand"
                      checked={checked.has(c.id)}
                      onChange={() => toggleCheck(c.id)}
                      aria-label={`Pilih ${c.customer.name}`}
                    />
                  )}
                  <button
                    onClick={() => select(c.id)}
                    aria-current={c.id === selectedId}
                    className="min-w-0 flex-1 flex gap-3 p-3 text-left"
                  >
                    <span className="relative shrink-0">
                      <Avatar name={c.customer.name} size={42} src={c.customer.photoUrl} />
                      <span
                        className="absolute -bottom-0.5 -right-0.5 flex h-4.5 min-w-[18px] items-center justify-center rounded px-0.5 text-[12px] font-bold text-white"
                        style={{ background: meta.color, height: 18 }}
                        title={meta.label}
                      >
                        {meta.short}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13.5px] font-semibold text-ink">{c.customer.name}</span>
                        <span className="shrink-0 text-[12px] text-muted">{timeAgo(c.lastMessageAt)}</span>
                      </span>
                      <span
                        className={cn(
                          'mt-0.5 block truncate text-[12.5px]',
                          c.customer.unreadCount > 0 ? 'font-semibold text-ink' : 'text-muted'
                        )}
                      >
                        {c.lastMessage?.body ||
                          (c.lastMessage?.messageType === 'IMAGE'
                            ? 'Foto'
                            : c.lastMessage?.messageType === 'DOCUMENT'
                              ? c.lastMessage.attachmentName || 'Dokumen'
                              : c.lastMessage
                                ? 'Pesan'
                                : 'Belum ada pesan')}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone={STATUS_BADGE[c.status]?.tone ?? 'gray'}>
                          {STATUS_BADGE[c.status]?.label ?? c.status}
                        </Badge>
                        {PRIORITY_BADGE[c.priority] && (
                          <Badge tone={PRIORITY_BADGE[c.priority].tone}>
                            {PRIORITY_LABEL[c.priority] ?? c.priority}
                          </Badge>
                        )}
                        {isSnoozed(c.snoozedUntil) && <Badge tone="amber">Ditunda</Badge>}
                        {(c.tags ?? []).slice(0, 2).map((t) => (
                          <span
                            key={t.id}
                            className="inline-flex items-center gap-1 rounded-full bg-brand-50 dark:bg-brand-900/25 px-2 py-0.5 text-[12px] font-semibold text-brand"
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ background: t.color }}
                            />
                            {t.name}
                          </span>
                        ))}
                        {(c.tags ?? []).length > 2 && (
                          <span className="text-[12px] text-muted">+{c.tags.length - 2}</span>
                        )}
                        <span className="text-[12px] text-muted">
                          {isWoo ? '· Woo AI-Agent' : c.assignee ? `· ${c.assignee.name}${c.assignedTeam ? ` (${c.assignedTeam.name})` : ''}` : c.assignedTeam ? `· Antrean tim ${c.assignedTeam.name}` : '· Tim (belum ada agen)'}
                        </span>
                        {c.customer.unreadCount > 0 && (
                          <span className="badge-red !px-1.5">{c.customer.unreadCount}</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <ActionMenu
                    label={`Menu aksi percakapan dengan ${c.customer.name}`}
                    className="mr-1 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                    items={[
                      {
                        label: 'Hapus percakapan',
                        icon: Trash2,
                        danger: true,
                        disabled: deleting,
                        onClick: () => deleteOne(c.id, c.customer.name),
                      },
                    ]}
                  />
                </div>
              );
            })}
          {!loading && !error && nextCursor && (
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="mt-2 w-full rounded-xl border border-line px-3 py-2.5 text-[13px] font-semibold text-muted hover:text-brand hover:border-brand/40 transition-colors disabled:opacity-50"
            >
              {loadingMore ? 'Memuat…' : 'Muat lebih banyak'}
            </button>
          )}
        </div>
      </div>

      <Modal
        open={!!viewModal}
        onClose={() => setViewModal(null)}
        title={viewModal?.mode === 'rename' ? 'Ubah nama tampilan' : 'Simpan tampilan'}
      >
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink">Nama tampilan</span>
            <input
              value={viewModal?.name ?? ''}
              onChange={(e) =>
                setViewModal((prev) => (prev ? { ...prev, name: e.target.value } : prev))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitViewModal();
              }}
              className="input w-full"
              placeholder="Contoh: WA Mendesak"
              maxLength={60}
              autoFocus
            />
          </label>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setViewModal(null)} disabled={viewBusy}>
              Batal
            </button>
            <button
              className="btn-primary"
              onClick={submitViewModal}
              disabled={viewBusy || !viewModal?.name.trim()}
            >
              {viewBusy ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Kolom chat */}
      <div
        className={cn(
          'min-w-0 flex-1 flex-col bg-canvas',
          mobileView === 'thread' ? 'flex' : 'hidden sm:flex'
        )}
      >
        {selected ? (
          <ChatThread
            key={`thread-${selected.id}`}
            conversationId={selected.id}
            realtimeEvent={rtEvent?.conversationId === selected.id ? rtEvent : null}
            onBack={() => setMobileView('list')}
            onChanged={() => load(true)}
          />
        ) : (
          <div className="hidden sm:flex flex-1 items-center justify-center">
            <EmptyState
              title="Pilih percakapan"
              description="Pilih percakapan dari daftar di sebelah kiri untuk mulai membalas."
            />
          </div>
        )}
      </div>

      {/* Panel kanan */}
      {selected && (
        <div
          className={cn(
            'w-[300px] shrink-0 flex-col border-l border-line bg-white dark:bg-slate-900 overflow-y-auto',
            'hidden xl:flex'
          )}
        >
          <CustomerPanel key={`panel-${selected.id}`} conversationId={selected.id} />
        </div>
      )}
    </div>
  );
}