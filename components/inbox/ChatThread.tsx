'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/primitives';
import { Skeleton, ErrorState } from '@/components/ui/states';
import { channelMeta } from './channel-meta';
import { TemplatePicker } from './TemplatePicker';
import { TemplateManager } from './TemplateManager';
import { TagPicker } from '@/components/crm/TagPicker';
import {
  isSnoozed,
  PRIORITY_LABEL,
  STATUS_LABEL,
  type ConversationPriority,
  type ConversationStatus,
} from '@/lib/inbox/conversation-meta';
import {
  AlarmClock,
  AlarmClockOff,
  ArrowLeft,
  Send,
  Settings2,
  Sparkles,
  AlertTriangle,
  RotateCcw,
  Bot,
  StickyNote,
  Paperclip,
  FileText,
  X,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';

interface Message {
  id: string;
  senderType: string;
  sender: { name: string } | null;
  body: string;
  createdAt: string;
  messageType?: string | null;
  metadata?: string | null;
  waSent?: boolean;
  waError?: string | null;
  fbSent?: boolean;
  fbError?: string | null;
  igSent?: boolean;
  igError?: string | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  attachmentSize?: number | null;
  attachmentUrl?: string | null;
}

interface InternalNote {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string } | null;
}

const FAILED_LABEL: Record<string, string> = {
  whatsapp_failed: 'Tidak terkirim ke WhatsApp',
  facebook_failed: 'Tidak terkirim ke Facebook Messenger',
  instagram_failed: 'Tidak terkirim ke Instagram',
};

/** Status gagal kirim jujur per kanal (Fase 2: FB/IG ikut, bukan WA saja). */
function failedLabel(m: Message, channelType: string): string | null {
  try {
    const meta = m.metadata ? JSON.parse(m.metadata) : null;
    if (meta?.sentVia && FAILED_LABEL[meta.sentVia]) return FAILED_LABEL[meta.sentVia];
  } catch {}
  if (channelType === 'WHATSAPP' && m.waSent === false) return FAILED_LABEL.whatsapp_failed;
  if (channelType === 'FACEBOOK' && m.fbSent === false) return FAILED_LABEL.facebook_failed;
  if (channelType === 'INSTAGRAM' && m.igSent === false) return FAILED_LABEL.instagram_failed;
  return null;
}

function parseMeta(m: Message): any {
  try {
    return m.metadata ? JSON.parse(m.metadata) : null;
  } catch {
    return null;
  }
}

function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface Detail {
  id: string;
  assignedTo: string;
  status: string;
  priority: string;
  snoozedUntil: string | null;
  botEnabled: boolean;
  assignee: { id: string; name: string } | null;
  assignedTeam: { id: string; name: string } | null;
  channelType: string;
  customer: { name: string; stage: string };
}

interface Member {
  id: string;
  name: string;
  role: string | null;
}

type TimelineItem =
  | { kind: 'message'; at: number; message: Message }
  | { kind: 'note'; at: number; note: InternalNote };

export function ChatThread({
  conversationId,
  realtimeEvent,
  onBack,
  onChanged,
}: {
  conversationId: string;
  realtimeEvent: { type: string; conversationId: string; message?: Message } | null;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [notes, setNotes] = useState<InternalNote[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [tagNames, setTagNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  // Mode composer Fase 1 Inbox: 'reply' terkirim ke pelanggan,
  // 'note' catatan internal yang TIDAK PERNAH terkirim ke pelanggan.
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  // Lampiran WA keluar (Fase 2): file terpilih di composer, caption = draft.
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadNotes = useCallback(async () => {
    try {
      const r = await fetch(`/api/conversations/${conversationId}/notes`);
      const j = await r.json();
      if (j.success && Array.isArray(j.data)) setNotes(j.data);
    } catch {}
  }, [conversationId]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const r = await fetch(`/api/conversations/${conversationId}`);
        const j = await r.json();
        if (!j.success) throw new Error(j.message);
        setDetail({
          id: j.data.id,
          assignedTo: j.data.assignedTo,
          status: j.data.status,
          priority: j.data.priority ?? 'NORMAL',
          snoozedUntil: j.data.snoozedUntil ?? null,
          botEnabled: j.data.botEnabled ?? true,
          assignee: j.data.assignee,
          assignedTeam: j.data.assignedTeam ?? null,
          channelType: j.data.channelType,
          customer: j.data.customer,
        });
        setTagNames((j.data.tags ?? []).map((t: { name: string }) => t.name));
        setMessages(Array.isArray(j.data.messages) ? j.data.messages : []);
      } catch (e: any) {
        if (!silent) setError(e.message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [conversationId]
  );

  useEffect(() => {
    load();
    loadNotes();
  }, [load, loadNotes]);

  // Daftar agen yang bisa di-assign (anggota aktif kantor).
  useEffect(() => {
    let alive = true;
    fetch('/api/assignable-members?for=inbox')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setMembers(j.data);
      })
      .catch(() => {});
    fetch('/api/inbox/teams')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setTeams(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [
      ...messages.map((m) => ({ kind: 'message' as const, at: Date.parse(m.createdAt) || 0, message: m })),
      ...notes.map((n) => ({ kind: 'note' as const, at: Date.parse(n.createdAt) || 0, note: n })),
    ];
    return items.sort((a, b) => a.at - b.at);
  }, [messages, notes]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [timeline.length]);

  // pesan baru via SSE langsung ditambahkan ke room chat (anti-duplikat)
  useEffect(() => {
    if (!realtimeEvent || realtimeEvent.type !== 'message:new' || !realtimeEvent.message) return;
    const msg = realtimeEvent.message;
    setMessages((m) => (m.some((x) => x.id === msg.id) ? m : [...m, msg]));
  }, [realtimeEvent]);

  const [botBusy, setBotBusy] = useState(false);
  async function toggleBot() {
    if (botBusy || !detail) return;
    setBotBusy(true);
    try {
      const r = await fetch(`/api/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botEnabled: !detail.botEnabled }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setDetail({ ...detail, botEnabled: j.data.botEnabled });
      toast.success(`Bot ${j.data.botEnabled ? 'diaktifkan' : 'dinonaktifkan'} untuk percakapan ini.`);
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah bot.');
    } finally {
      setBotBusy(false);
    }
  }

  const sendingRef = useRef(false);

  /** Toast jujur bila pengiriman ke kanal asli gagal (WA/FB/IG). */
  function warnIfFailed(data: Message) {
    const channelType = detail?.channelType ?? '';
    if (channelType === 'WHATSAPP' && data.waSent === false) {
      toast.warning(data.waError || 'Pesan tersimpan, tetapi GAGAL terkirim ke WhatsApp. Coba kirim ulang.');
    } else if (channelType === 'FACEBOOK' && data.fbSent === false) {
      toast.warning(data.fbError || 'Pesan tersimpan, tetapi GAGAL terkirim ke Facebook Messenger. Coba kirim ulang.');
    } else if (channelType === 'INSTAGRAM' && data.igSent === false) {
      toast.warning(data.igError || 'Pesan tersimpan, tetapi GAGAL terkirim ke Instagram. Coba kirim ulang.');
    }
  }

  async function send(asWoo = false) {
    const body = draft.trim();
    if (sendingRef.current) return;
    // Mode catatan internal: jalur terpisah total dari kirim pesan —
    // POST /notes hanya menulis model Note, tidak pernah ke pelanggan.
    if (mode === 'note') {
      if (!body) return;
      return saveNote(body);
    }
    if (!body && !attachFile) return;
    sendingRef.current = true;
    setSending(true);
    try {
      let j: any;
      if (attachFile) {
        // Lampiran WhatsApp: multipart, draft menjadi caption.
        const form = new FormData();
        form.set('file', attachFile);
        if (body) form.set('caption', body);
        const r = await fetch(`/api/conversations/${conversationId}/messages/attachment`, {
          method: 'POST',
          body: form,
        });
        j = await r.json();
      } else {
        const r = await fetch(`/api/conversations/${conversationId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body, asWoo }),
        });
        j = await r.json();
      }
      if (!j.success) throw new Error(j.message);
      // anti-duplikat: event SSE message:new bisa tiba sebelum respons ini
      setMessages((m) => (m.some((x) => x.id === j.data.id) ? m : [...m, j.data]));
      setDraft('');
      setAttachFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onChanged();
      warnIfFailed(j.data);
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengirim pesan.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function saveNote(body: string) {
    sendingRef.current = true;
    setSending(true);
    try {
      const r = await fetch(`/api/conversations/${conversationId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setNotes((n) => (n.some((x) => x.id === j.data.id) ? n : [...n, j.data]));
      setDraft('');
      toast.success('Catatan internal tersimpan. Tidak terkirim ke pelanggan.');
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan catatan internal.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  /** Kirim ulang pesan yang gagal terkirim (WA/FB/IG + lampiran WA). */
  async function retrySend(m: Message) {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const r = await fetch(`/api/conversations/${conversationId}/messages/${m.id}/retry`, { method: 'POST' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setMessages((msgs) =>
        msgs.map((x) => (x.id === m.id ? { ...x, ...j.data, attachmentUrl: x.attachmentUrl } : x)),
      );
      const label = failedLabel(j.data, detail?.channelType ?? '');
      if (label) {
        toast.warning(j.data.waError || j.data.fbError || j.data.igError || `Masih ${label.toLowerCase()}.`);
      } else {
        toast.success('Pesan berhasil dikirim.');
      }
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengirim ulang.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function patchConversation(data: Record<string, unknown>, successMsg: string) {
    if (!detail) return;
    try {
      const r = await fetch(`/api/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(successMsg);
      await load(true);
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah percakapan.');
    }
  }

  function setStatus(status: ConversationStatus) {
    patchConversation({ status }, `Status diubah menjadi ${STATUS_LABEL[status]}.`);
  }

  function setPriority(priority: ConversationPriority) {
    patchConversation({ priority }, `Prioritas diubah menjadi ${PRIORITY_LABEL[priority]}.`);
  }

  function snooze(until: Date | null, label: string) {
    patchConversation(
      { snoozedUntil: until ? until.toISOString() : null },
      until ? `Percakapan ditunda ${label}.` : 'Tunda dibatalkan, percakapan aktif lagi.',
    );
  }

  async function assignTo(value: string) {
    if (!detail || takingOver) return;
    setTakingOver(true);
    try {
      const r = await fetch(`/api/conversations/${conversationId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          value === 'WOO'
            ? { to: 'woo' }
            : value.startsWith('team:')
              ? { teamId: value.slice(5) }
              : { assigneeId: value },
        ),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(
        value === 'WOO'
          ? 'Dikembalikan ke Woo.'
          : j.data.assignee
            ? `Ditugaskan ke ${j.data.assignee.name}.`
            : 'Masuk antrean tim — belum ada agen tersedia.',
      );
      await load(true);
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah assignment.');
    } finally {
      setTakingOver(false);
    }
  }

  async function toggleAssign() {
    if (!detail || takingOver) return;
    setTakingOver(true);
    try {
      const to = detail.assignedTo === 'WOO' ? 'team' : 'woo';
      const r = await fetch(`/api/conversations/${conversationId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(to === 'team' ? 'Anda mengambil alih percakapan.' : 'Dikembalikan ke Woo.');
      await load(true);
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah assignment.');
    } finally {
      setTakingOver(false);
    }
  }

  const tagSaveRef = useRef(0);
  async function saveTags(names: string[]) {
    setTagNames(names);
    const seq = ++tagSaveRef.current;
    try {
      const r = await fetch(`/api/conversations/${conversationId}/tags`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: names }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      if (seq === tagSaveRef.current) {
        setTagNames(j.data.tags.map((t: { name: string }) => t.name));
        onChanged();
      }
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan label percakapan.');
      load(true);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 flex-col p-6 space-y-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-20 w-2/3" />
        <Skeleton className="h-16 w-1/2 self-end" />
        <Skeleton className="h-20 w-2/3" />
      </div>
    );
  }
  if (error || !detail) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <ErrorState message={error} onRetry={() => load()} />
      </div>
    );
  }

  const meta = channelMeta(detail.channelType);
  const isWoo = detail.assignedTo === 'WOO';
  const snoozed = isSnoozed(detail.snoozedUntil);
  const tomorrow8 = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(8, 0, 0, 0);
    return d;
  };

  return (
    <>
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-line bg-white dark:bg-slate-900 px-4 py-3 shrink-0">
        <button className="btn-ghost !px-2 sm:hidden" onClick={onBack} aria-label="Kembali ke daftar">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="min-w-0 truncate text-[15px] font-bold text-ink">{detail.customer.name}</h2>
            {isWoo && (
              <span
                className="shrink-0"
                title="Woo AI-Agent adalah asisten AI WOORK yang ditugaskan menangani percakapan ini."
              >
                <Badge tone="green" className="shrink-0 whitespace-nowrap">
                  Woo AI-Agent
                </Badge>
              </span>
            )}
            {snoozed && (
              <Badge tone="amber" className="shrink-0 whitespace-nowrap">
                Ditunda s.d.{' '}
                {new Date(detail.snoozedUntil!).toLocaleString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                }).replace(':', '.')}
              </Badge>
            )}
          </div>
          <p className="text-[12px] text-muted">
            {meta.label}, tahap {detail.customer.stage}
            {detail.assignee ? ` · ditangani ${detail.assignee.name}` : detail.assignedTeam ? ` · antrean tim ${detail.assignedTeam.name} (belum ada agen)` : ''}
          </p>
        </div>
        <button
          onClick={toggleBot}
          disabled={botBusy}
          title={detail.botEnabled ? 'Nonaktifkan bot di percakapan ini' : 'Aktifkan bot di percakapan ini'}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-btn border px-3 py-2 text-[13px] font-semibold transition-colors',
            detail.botEnabled
              ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20'
              : 'border-line text-muted hover:border-brand/40'
          )}
        >
          <Bot className="h-4 w-4" />
          <span className="hidden sm:inline">Bot {detail.botEnabled ? 'ON' : 'OFF'}</span>
        </button>
        <button
          className={isWoo ? 'btn-secondary !py-2 text-[13px]' : 'btn-primary !py-2 text-[13px]'}
          onClick={toggleAssign}
          disabled={takingOver}
        >
          {takingOver ? 'Memproses…' : isWoo ? 'Ambil alih' : 'Kembalikan ke Woo'}
        </button>
      </div>

      {/* Toolbar percakapan: status, prioritas, agen, label, tunda */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-white dark:bg-slate-900 px-4 py-2 shrink-0">
        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted">
          Status
          <select
            value={detail.status}
            onChange={(e) => setStatus(e.target.value as ConversationStatus)}
            className="input !w-auto !py-1.5 text-[13px] font-medium"
            title="Ubah status percakapan"
          >
            <option value="NEW">Baru</option>
            <option value="IN_PROGRESS">Proses</option>
            <option value="RESOLVED">Selesai</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted">
          Prioritas
          <select
            value={detail.priority}
            onChange={(e) => setPriority(e.target.value as ConversationPriority)}
            className="input !w-auto !py-1.5 text-[13px] font-medium"
            title="Ubah prioritas percakapan"
          >
            <option value="LOW">Rendah</option>
            <option value="NORMAL">Normal</option>
            <option value="HIGH">Tinggi</option>
            <option value="URGENT">Mendesak</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted">
          Agen
          <select
            value={detail.assignee?.id ?? (detail.assignedTo === 'TEAM' ? 'TEAM' : 'WOO')}
            onChange={(e) => assignTo(e.target.value)}
            disabled={takingOver}
            className="input !w-auto !py-1.5 text-[13px] font-medium"
            title="Tugaskan percakapan ke agen"
          >
            <option value="WOO">Woo AI-Agent</option>
            {detail.assignedTo === 'TEAM' && !detail.assignee && (
              <option value="TEAM" disabled>
                {detail.assignedTeam ? `Antrean tim ${detail.assignedTeam.name}` : 'Tim (belum ada agen)'}
              </option>
            )}
            {teams.map((t) => (
              <option key={t.id} value={`team:${t.id}`}>
                Tim: {t.name}
              </option>
            ))}
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.role ? ` (${m.role})` : ''}
              </option>
            ))}
            {detail.assignee && !members.some((m) => m.id === detail.assignee!.id) && (
              <option value={detail.assignee.id}>{detail.assignee.name}</option>
            )}
          </select>
        </label>
        <div className="min-w-[180px] flex-1">
          <TagPicker
            value={tagNames}
            onChange={saveTags}
            surface="inbox"
            placeholder="Label percakapan…"
          />
        </div>
        <ActionMenu
          label="Menu tunda percakapan"
          items={[
            {
              label: 'Tunda 1 jam',
              icon: AlarmClock,
              onClick: () => snooze(new Date(Date.now() + 3600_000), '1 jam'),
            },
            {
              label: 'Tunda sampai besok 08.00',
              icon: AlarmClock,
              onClick: () => snooze(tomorrow8(), 'sampai besok 08.00'),
            },
            {
              label: 'Tunda 1 minggu',
              icon: AlarmClock,
              onClick: () => snooze(new Date(Date.now() + 7 * 24 * 3600_000), '1 minggu'),
            },
            {
              label: 'Batalkan tunda',
              icon: AlarmClockOff,
              hidden: !snoozed,
              onClick: () => snooze(null, ''),
            },
          ]}
        />
      </div>

      {/* Pesan + catatan internal (kronologis, catatan beda jelas) */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-5 space-y-3" aria-live="polite">
        {timeline.map((item) => {
          if (item.kind === 'note') {
            const n = item.note;
            return (
              <div key={`note-${n.id}`} className="flex justify-center">
                <div className="w-full max-w-[85%] rounded-2xl border border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-900/20 px-4 py-2.5 shadow-sm">
                  <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    <StickyNote className="h-3.5 w-3.5" />
                    Catatan internal — hanya tim
                  </p>
                  <p className="mt-1 text-[13.5px] text-ink whitespace-pre-wrap break-words">{n.body}</p>
                  <p className="mt-1 text-[12px] text-muted text-right">
                    {n.author?.name ?? 'Tim'},{' '}
                    {new Date(n.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.')}
                  </p>
                </div>
              </div>
            );
          }
          const m = item.message;
          if (m.senderType === 'SYSTEM') {
            return (
              <div key={m.id} className="flex justify-center">
                <span className="badge-green !py-1 !px-3.5 !text-[12px]">{m.body}</span>
              </div>
            );
          }
          const mine = m.senderType === 'AGENT' || m.senderType === 'WOO';
          return (
            <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[78%] sm:max-w-[68%] rounded-2xl px-4 py-2.5 shadow-sm',
                  mine
                    ? 'bg-brand-50 dark:bg-brand-900/30 rounded-br-md'
                    : 'bg-white dark:bg-slate-800 rounded-bl-md border border-line/60'
                )}
              >
                {(() => {
                  const meta = parseMeta(m);
                  // Lampiran Fase 2 (URL terotorisasi dari server).
                  if (m.messageType === 'IMAGE' && m.attachmentUrl) {
                    return (
                      <a href={m.attachmentUrl} target="_blank" rel="noopener noreferrer">
                        <img
                          src={m.attachmentUrl}
                          alt={m.attachmentName || 'Gambar'}
                          className="max-w-full rounded-xl mb-1.5 cursor-zoom-in"
                          style={{ maxHeight: 280 }}
                          loading="lazy"
                        />
                      </a>
                    );
                  }
                  if (m.messageType === 'DOCUMENT' && m.attachmentUrl) {
                    return (
                      <a
                        href={m.attachmentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mb-1.5 flex items-center gap-2.5 rounded-xl border border-line/70 bg-white/70 dark:bg-slate-900/40 px-3 py-2.5 hover:border-brand/40 transition-colors"
                      >
                        <FileText className="h-6 w-6 shrink-0 text-brand" />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-semibold text-ink">
                            {m.attachmentName || 'Dokumen'}
                          </span>
                          <span className="block text-[12px] text-muted">
                            {formatSize(m.attachmentSize)}
                          </span>
                        </span>
                      </a>
                    );
                  }
                  if (meta?.attachmentError) {
                    return (
                      <p className="mb-1.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 px-2.5 py-1.5 text-[12px] font-medium text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {meta.attachmentName ? `${meta.attachmentName}: ` : ''}
                        {meta.attachmentError}
                      </p>
                    );
                  }
                  // Gambar campaign lama (metadata.imageUrl).
                  if (m.messageType === 'IMAGE' && meta?.imageUrl) {
                    return (
                      <a href={meta.imageUrl} target="_blank" rel="noopener noreferrer">
                        <img
                          src={meta.imageUrl}
                          alt="Gambar"
                          className="max-w-full rounded-xl mb-1.5 cursor-zoom-in"
                          style={{ maxHeight: 280 }}
                          loading="lazy"
                        />
                      </a>
                    );
                  }
                  return null;
                })()}
                {parseMeta(m)?.autoReply && (
                  <p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">
                    Balasan otomatis {parseMeta(m).autoReply === 'welcome' ? 'sambutan' : 'di luar jam kerja'}
                  </p>
                )}
                {m.body ? (
                  <p className="text-[13.5px] text-ink whitespace-pre-wrap break-words">{m.body}</p>
                ) : null}
                <p className="mt-1 text-[12px] text-muted text-right">
                  {mine ? ((m.senderType === 'WOO' ? 'Woo AI-Agent' : m.sender?.name) ?? 'Tim') + ', ' : ''}
                  {new Date(m.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.')}
                </p>
                {mine && failedLabel(m, detail.channelType) && (
                  <div className="mt-1.5 flex items-center justify-end gap-2">
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-danger">
                      <AlertTriangle className="h-3 w-3" /> {failedLabel(m, detail.channelType)}
                    </span>
                    <ActionMenu
                      label="Menu aksi pesan"
                      items={[
                        {
                          label: 'Kirim ulang',
                          icon: RotateCcw,
                          disabled: sending,
                          onClick: () => retrySend(m),
                        },
                      ]}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Composer: mode Balas / Catatan internal */}
      <div
        className={cn(
          'border-t border-line px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 sm:px-4',
          mode === 'note' ? 'bg-amber-50 dark:bg-amber-900/15' : 'bg-white dark:bg-slate-900',
        )}
      >
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-line bg-white dark:bg-slate-900 p-0.5" role="tablist" aria-label="Mode composer">
            <button
              role="tab"
              aria-selected={mode === 'reply'}
              onClick={() => setMode('reply')}
              className={cn(
                'min-h-11 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors',
                mode === 'reply' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
              )}
            >
              Balas
            </button>
            <button
              role="tab"
              aria-selected={mode === 'note'}
              onClick={() => { setMode('note'); setAttachFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
              className={cn(
                'inline-flex items-center gap-1.5 min-h-11 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors',
                mode === 'note'
                  ? 'bg-amber-400 text-amber-950'
                  : 'text-muted hover:text-ink',
              )}
            >
              <StickyNote className="h-3.5 w-3.5" />
              Catatan internal
            </button>
          </div>
          {mode === 'note' && (
            <span className="text-[12px] font-medium text-amber-700 dark:text-amber-300">
              Hanya tim yang melihat — tidak terkirim ke pelanggan.
            </span>
          )}
          {mode === 'reply' && (
            <>
              <TemplatePicker
                customerName={detail.customer.name}
                onPick={(body) => setDraft((d) => (d ? d.replace(/\s+$/, '') + '\n' : '') + body)}
              />
              <button
                onClick={() => setManageOpen(true)}
                className="rounded-full border border-line px-3.5 py-1.5 text-[12.5px] font-medium text-muted hover:text-brand hover:border-brand/40 transition-colors inline-flex items-center gap-1.5"
                title="Kelola template balasan"
              >
                <Settings2 className="h-3.5 w-3.5" /> Kelola template
              </button>
              {isWoo && (
                <button
                  onClick={() => send(true)}
                  disabled={!draft.trim() || sending}
                  className="rounded-full border border-dashed border-muted/50 px-3.5 py-1.5 text-[12.5px] font-medium text-muted hover:text-brand hover:border-brand/40 transition-colors inline-flex items-center gap-1.5"
                  title="Kirim sebagai Woo (AI)"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Balas sebagai Woo
                </button>
              )}
            </>
          )}
        </div>
        {mode === 'reply' && attachFile && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2">
            <FileText className="h-5 w-5 shrink-0 text-brand" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-ink">{attachFile.name}</span>
              <span className="block text-[12px] text-muted">{formatSize(attachFile.size)} · caption dari teks di bawah</span>
            </span>
            <button
              onClick={() => {
                setAttachFile(null);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className="rounded-full p-1 text-muted hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Batalkan lampiran"
              disabled={sending}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="flex gap-2 items-end">
          {mode === 'reply' && detail.channelType === 'WHATSAPP' && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  if (f && f.size > 10 * 1024 * 1024) {
                    toast.error('Ukuran file maksimal 10 MB.');
                    e.target.value = '';
                    return;
                  }
                  setAttachFile(f);
                }}
                aria-label="Pilih lampiran"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                className="btn-ghost shrink-0 !px-2.5"
                title="Lampirkan gambar/dokumen (maks 10 MB)"
                aria-label="Lampirkan file"
              >
                <Paperclip className="h-5 w-5" />
              </button>
            </>
          )}
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(false);
              }
            }}
            placeholder={
              mode === 'note'
                ? 'Tulis catatan internal untuk tim…'
                : isWoo
                  ? 'Woo yang membalas. Pilih "Ambil alih" untuk membalas sendiri.'
                  : 'Tulis pesan…'
            }
            className={cn(
              'input flex-1 resize-none',
              mode === 'note' && 'border-amber-300 bg-amber-50 dark:bg-amber-900/20 focus:border-amber-400',
            )}
            rows={1}
            aria-label={mode === 'note' ? 'Tulis catatan internal' : 'Tulis pesan'}
            disabled={sending}
          />
          <button
            onClick={() => send(false)}
            disabled={(!draft.trim() && !attachFile) || sending}
            className={cn('shrink-0', mode === 'note' ? 'btn-secondary !border-amber-300' : 'btn-primary')}
            aria-label={mode === 'note' ? 'Simpan catatan internal' : 'Kirim pesan'}
          >
            {sending ? '…' : mode === 'note' ? <StickyNote className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline">{mode === 'note' ? 'Simpan catatan' : 'Kirim'}</span>
          </button>
        </div>
      </div>

      <TemplateManager open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
