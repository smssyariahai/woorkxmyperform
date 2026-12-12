'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Avatar, Badge, Card, CardTitle } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton, ErrorState, EmptyState } from '@/components/ui/states';
import { Modal } from '@/components/ui/modal';
import { maskPhone, timeAgo, formatDateTime } from '@/lib/utils';
import {
  ArrowLeft, StickyNote, CalendarClock, UserCheck, Flag,
  MessageSquare, Phone, FileText, Plus, Pencil, Trash2, Tag as TagIcon,
  CheckCircle2, XCircle, Handshake, UserPlus, Star, Paperclip, Download,
  MessageCircle, Activity as ActivityIcon, CalendarClock as FuIcon,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ConfirmDialog } from '@/components/ui/modal';
import { CUSTOMER_STAGES, CUSTOMER_STAGE_KALAH, DEAL_STATUS_LABELS } from '@/lib/crm/pipeline';
import { TagPicker } from './TagPicker';
import { LeadModal } from './LeadModal';
import { DealModal, type DealFormValue } from './DealModal';

interface Detail {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  companyId?: string | null;
  customValues?: Array<{ key: string; label: string; type: string; isActive: boolean; value: unknown }>;
  industry: string | null;
  source: string | null;
  business: string | null;
  interest: string | null;
  budget: string | null;
  stage: string;
  score: string | null;
  ownerId: string | null;
  nextFollowUp: string | null;
  owner: { id: string; name: string } | null;
  isFavorite?: boolean;
  tags: Array<{ id: string; name: string }>;
  conversations: Array<{
    id: string;
    channelType: string;
    messages: Array<{ id: string; senderType: string; sender: { name: string } | null; body: string; createdAt: string }>;
  }>;
  notes: Array<{ id: string; body: string; createdAt: string; author: { name: string } }>;
  lead: {
    id: string;
    value: number | null;
    stage: { name: string };
    owner: { id: string; name: string } | null;
  } | null;
  deals: Array<{
    id: string;
    title: string;
    value: number | null;
    status: string;
    stageId: string;
    ownerId: string | null;
    customerId: string;
    expectedCloseAt: string | null;
    stage: { id: string; name: string };
    owner: { id: string; name: string } | null;
  }>;
  followUps: Array<{ id: string; scheduledAt: string; status: string; notes: string | null; assignedTo: { name: string } | null }>;
  activities: Array<{ id: string; title: string; description: string | null; createdAt: string; actor: { name: string } | null }>;
}

// Satu pipeline (lib/crm/pipeline.ts) — bukan hardcode lokal lagi.
const STAGES: string[] = [...CUSTOMER_STAGES];

function money(v: number | null) {
  if (!v) return null;
  return 'Rp ' + v.toLocaleString('id-ID');
}

export function CustomerDetailClient({ id }: { id: string }) {
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [fuOpen, setFuOpen] = useState(false);
  const [fuDate, setFuDate] = useState('');
  const [fuNotes, setFuNotes] = useState('');
  const [fuBusy, setFuBusy] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [dealOpen, setDealOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<DealFormValue | null>(null);
  const [deletingDeal, setDeletingDeal] = useState<Detail['deals'][number] | null>(null);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [ownerId, setOwnerId] = useState('');
  const [members, setMembers] = useState<Array<{ id: string; name: string; role: string | null }>>([]);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [tagBusy, setTagBusy] = useState(false);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [fuActionBusy, setFuActionBusy] = useState(false);
  // Timeline menyatu + lampiran + favorit (Fase 2 CRM).
  const [timeline, setTimeline] = useState<Array<{
    id: string; kind: string; at: string; title: string; body: string | null;
    actorName: string | null; internal?: boolean; status?: string | null; href: string | null;
  }>>([]);
  const [timelineTotal, setTimelineTotal] = useState(0);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [attachments, setAttachments] = useState<Array<{
    id: string; fileName: string; mime: string; size: number;
    uploadedByName: string | null; createdAt: string; downloadUrl: string;
  }>>([]);
  const [attBusy, setAttBusy] = useState(false);
  const [deletingAtt, setDeletingAtt] = useState<{ id: string; fileName: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch(`/api/customers/${id}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setData(j.data);
      const [tl, at] = await Promise.all([
        fetch(`/api/customers/${id}/timeline?limit=30`).then((x) => x.json()).catch(() => null),
        fetch(`/api/customers/${id}/attachments`).then((x) => x.json()).catch(() => null),
      ]);
      if (tl?.success) {
        setTimeline(tl.data.items);
        setTimelineTotal(tl.data.total);
      }
      if (at?.success) setAttachments(at.data);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat detail.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!ownerOpen) return;
    let alive = true;
    fetch('/api/assignable-members?for=crm')
      .then((r) => r.json())
      .then((j) => {
        if (alive && j.success) setMembers(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ownerOpen]);

  async function addNote() {
    if (!noteBody.trim() || noteBusy) return;
    setNoteBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: noteBody.trim() }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Catatan ditambahkan.');
      setNoteBody('');
      setNoteOpen(false);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menambah catatan.');
    } finally {
      setNoteBusy(false);
    }
  }

  async function addFollowUp() {
    if (!fuDate || fuBusy) return;
    setFuBusy(true);
    try {
      const r = rescheduleId
        ? await fetch(`/api/followups/${rescheduleId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'reschedule',
              scheduledAt: fuDate,
              notes: fuNotes || null,
            }),
          })
        : await fetch('/api/followups', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customerId: id, scheduledAt: fuDate, notes: fuNotes || null }),
          });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(rescheduleId ? 'Follow up dijadwal ulang.' : 'Follow up dijadwalkan.');
      setFuDate('');
      setFuNotes('');
      setRescheduleId(null);
      setFuOpen(false);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menjadwalkan.');
    } finally {
      setFuBusy(false);
    }
  }

  async function followUpAction(fuId: string, action: 'complete' | 'cancel') {
    if (fuActionBusy) return;
    setFuActionBusy(true);
    try {
      const r = await fetch(`/api/followups/${fuId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(action === 'complete' ? 'Follow up selesai.' : 'Follow up dibatalkan.');
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah follow up.');
    } finally {
      setFuActionBusy(false);
    }
  }

  async function saveOwner() {
    if (ownerBusy) return;
    setOwnerBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: ownerId || null }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Pemilik pelanggan diperbarui.');
      setOwnerOpen(false);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah pemilik.');
    } finally {
      setOwnerBusy(false);
    }
  }

  async function saveTags() {
    if (tagBusy) return;
    setTagBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: tagDraft }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Label pelanggan diperbarui.');
      setTagOpen(false);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan label.');
    } finally {
      setTagBusy(false);
    }
  }

  async function doDeleteDeal() {
    if (!deletingDeal) return;
    setFuActionBusy(true);
    try {
      const r = await fetch(`/api/deals/${deletingDeal.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Deal dihapus.');
      setDeletingDeal(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus deal.');
    } finally {
      setFuActionBusy(false);
    }
  }

  async function changeStage(stage: string) {
    setStageBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success(`Tahap diubah ke ${stage}.`);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah tahap.');
    } finally {
      setStageBusy(false);
    }
  }

  async function loadMoreTimeline() {
    if (timelineBusy) return;
    setTimelineBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}/timeline?limit=30&offset=${timeline.length}`);
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      setTimeline((prev) => [...prev, ...j.data.items]);
      setTimelineTotal(j.data.total);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat timeline.');
    } finally {
      setTimelineBusy(false);
    }
  }

  async function toggleFavorite() {
    if (!data) return;
    const next = !data.isFavorite;
    setData({ ...data, isFavorite: next });
    try {
      const r = await fetch(`/api/customers/${id}/favorite`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: next }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
    } catch (e: any) {
      setData((d) => (d ? { ...d, isFavorite: !next } : d));
      toast.error(e.message || 'Gagal mengubah favorit.');
    }
  }

  async function uploadAttachment(file: File) {
    if (attBusy) return;
    setAttBusy(true);
    try {
      const form = new FormData();
      form.set('file', file);
      const r = await fetch(`/api/customers/${id}/attachments`, { method: 'POST', body: form });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Lampiran ditambahkan.');
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengunggah lampiran.');
    } finally {
      setAttBusy(false);
    }
  }

  async function doDeleteAttachment() {
    if (!deletingAtt || attBusy) return;
    setAttBusy(true);
    try {
      const r = await fetch(`/api/customers/${id}/attachments/${deletingAtt.id}`, { method: 'DELETE' });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Lampiran dihapus.');
      setDeletingAtt(null);
      load();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menghapus lampiran.');
    } finally {
      setAttBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="grid lg:grid-cols-[280px_minmax(0,1fr)_300px] gap-4 min-w-0">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="">
        <div className="card"><ErrorState message={error} onRetry={load} /></div>
      </div>
    );
  }

  const info: Array<[string, string]> = [
    ['Nama', data.name],
    ['Telepon', data.phone ?? '-'],
    ['Email', data.email ?? '-'],
    ['Perusahaan', data.company ?? '-'],
    ['Industri', data.industry ?? '-'],
    ['Sumber', data.source ?? '-'],
    ['Pemilik', data.owner?.name ?? '-'],
    ['Tahap', data.stage],
    // Field custom Fase 3 (termasuk nonaktif yang masih punya nilai).
    ...(data.customValues ?? [])
      .filter((v) => v.value !== null && v.value !== undefined)
      .map((v): [string, string] => [
        v.label + (v.isActive ? '' : ' (nonaktif)'),
        typeof v.value === 'boolean' ? (v.value ? 'Ya' : 'Tidak') : String(v.value),
      ]),
  ];

  return (
    <div className="">
      <Link href="/crm" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-brand mb-4">
        <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke CRM
      </Link>

      <div className="grid lg:grid-cols-[280px_minmax(0,1fr)_300px] gap-4 items-start min-w-0">
        {/* Kiri: profil */}
        <Card className="space-y-4">
          <div className="flex flex-col items-center text-center">
            <Avatar name={data.name} size={72} />
            <h2 className="mt-3 flex items-center gap-1.5 text-[17px] font-bold text-ink">
              {data.name}
              <button
                type="button"
                onClick={toggleFavorite}
                aria-label={data.isFavorite ? 'Lepas favorit' : 'Tandai favorit'}
                aria-pressed={!!data.isFavorite}
                className="rounded p-0.5 text-muted hover:text-amber-500"
              >
                <Star className={`h-5 w-5 ${data.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
              </button>
            </h2>
            <p className="text-[13px] text-muted">{maskPhone(data.phone)}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              <Badge tone="blue">{data.stage}</Badge>
              {data.score && <Badge tone={data.score === 'Tinggi' ? 'green' : 'amber'}>{data.score}</Badge>}
              {data.tags.map((t) => (
                <Badge key={t.id} tone="gray">{t.name}</Badge>
              ))}
            </div>
          </div>
          <dl className="grid grid-cols-[92px_1fr] gap-y-2 text-[12.5px] border-t border-line pt-4">
            {info.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="font-medium text-ink break-words">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        {/* Tengah: timeline menyatu + lampiran (Fase 2 CRM) */}
        <div className="space-y-4 min-w-0">
          <Card>
            <CardTitle className="mb-4">Timeline</CardTitle>
            {timeline.length === 0 && (
              <p className="text-[13px] text-muted py-4 text-center">Belum ada aktivitas.</p>
            )}
            <div className="space-y-1">
              {timeline.map((t) => {
                const Icon =
                  t.kind === 'message' ? MessageCircle
                  : t.kind === 'note' ? StickyNote
                  : t.kind === 'followup' ? FuIcon
                  : t.kind === 'lead' ? UserPlus
                  : t.kind === 'deal' ? Handshake
                  : ActivityIcon;
                const kindLabel =
                  t.kind === 'message' ? 'Pesan'
                  : t.kind === 'note' ? (t.internal ? 'Catatan internal' : 'Catatan')
                  : t.kind === 'followup' ? 'Follow up'
                  : t.kind === 'lead' ? 'Lead'
                  : t.kind === 'deal' ? 'Deal'
                  : 'Aktivitas';
                return (
                  <div key={t.id} className="flex gap-3 py-2.5 border-b border-line/60 last:border-0">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand dark:bg-brand-900/30">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink">
                        {t.href ? (
                          <Link href={t.href} className="hover:text-brand hover:underline">{t.title}</Link>
                        ) : (
                          t.title
                        )}
                        <Badge tone={t.internal ? 'amber' : 'gray'} className="ml-2">{kindLabel}</Badge>
                      </p>
                      {t.body && (
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-[12.5px] text-muted">{t.body}</p>
                      )}
                      <p className="mt-0.5 text-[11px] text-muted">
                        {[t.actorName, formatDateTime(t.at), timeAgo(t.at)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            {timeline.length < timelineTotal && (
              <button
                type="button"
                className="btn-secondary mt-3 w-full !text-[12.5px]"
                onClick={loadMoreTimeline}
                disabled={timelineBusy}
              >
                {timelineBusy ? 'Memuat…' : `Muat lebih banyak (${timeline.length} dari ${timelineTotal})`}
              </button>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <CardTitle>Lampiran</CardTitle>
              <label className="inline-flex cursor-pointer items-center gap-1 text-[12.5px] font-medium text-brand hover:underline">
                <Paperclip className="h-3.5 w-3.5" /> {attBusy ? 'Mengunggah…' : 'Unggah'}
                <input
                  type="file"
                  className="hidden"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx"
                  disabled={attBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) uploadAttachment(f);
                  }}
                />
              </label>
            </div>
            {attachments.length === 0 && (
              <p className="text-[13px] text-muted py-2">Belum ada lampiran. Maks 10 MB (JPG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX).</p>
            )}
            <div className="space-y-2">
              {attachments.map((a) => (
                <div key={a.id} className="flex items-center gap-3 rounded-xl border border-line/70 p-3">
                  <FileText className="h-5 w-5 shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{a.fileName}</p>
                    <p className="text-[11.5px] text-muted">
                      {(a.size / 1024).toLocaleString('id-ID', { maximumFractionDigits: 0 })} KB
                      {a.uploadedByName ? ` · ${a.uploadedByName}` : ''} · {timeAgo(a.createdAt)}
                    </p>
                  </div>
                  <a
                    href={a.downloadUrl}
                    className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-brand hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" /> Unduh
                  </a>
                  <ActionMenu
                    items={[
                      {
                        label: 'Hapus lampiran',
                        icon: Trash2,
                        danger: true,
                        onClick: () => setDeletingAtt({ id: a.id, fileName: a.fileName }),
                      },
                    ]}
                  />
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Kanan: aksi & metadata */}
        <div className="space-y-4">
          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <CardTitle className="!text-[13px]">Aksi Cepat</CardTitle>
              <ActionMenu
                items={[
                  { label: 'Catatan', icon: StickyNote, onClick: () => setNoteOpen(true) },
                  {
                    label: 'Follow Up',
                    icon: CalendarClock,
                    onClick: () => {
                      setRescheduleId(null);
                      setFuOpen(true);
                    },
                  },
                  ...(data.lead
                    ? []
                    : [{ label: 'Buat Lead', icon: UserPlus, onClick: () => setLeadOpen(true) }]),
                  {
                    label: 'Buat Deal',
                    icon: Handshake,
                    onClick: () => {
                      setEditingDeal(null);
                      setDealOpen(true);
                    },
                  },
                  {
                    label: 'Pemilik',
                    icon: UserCheck,
                    onClick: () => {
                      setOwnerId(data.ownerId ?? '');
                      setOwnerOpen(true);
                    },
                  },
                  {
                    label: 'Label',
                    icon: TagIcon,
                    onClick: () => {
                      setTagDraft(data.tags.map((t) => t.name));
                      setTagOpen(true);
                    },
                  },
                ]}
              />
            </div>
            <div>
              <select
                className="input !py-2 !text-[12.5px] w-full"
                value={data.stage}
                disabled={stageBusy}
                onChange={(e) => changeStage(e.target.value)}
                aria-label="Ubah tahap"
              >
                {STAGES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
                {data.stage === CUSTOMER_STAGE_KALAH && (
                  <option value={CUSTOMER_STAGE_KALAH}>{CUSTOMER_STAGE_KALAH}</option>
                )}
              </select>
              <p className="mt-2 text-[12px] text-muted">
                Pemilik: <span className="font-medium text-ink">{data.owner?.name ?? 'Belum ada'}</span>
              </p>
            </div>
          </Card>

          <Card>
            <CardTitle className="!text-[13px] mb-3">Insight Woo</CardTitle>
            <dl className="grid grid-cols-[80px_1fr] gap-y-2 text-[12.5px]">
              <dt className="text-muted">Usaha</dt><dd className="font-medium text-ink">{data.business ?? '-'}</dd>
              <dt className="text-muted">Minat</dt><dd className="font-medium text-ink">{data.interest ?? '-'}</dd>
              <dt className="text-muted">Anggaran</dt><dd className="font-medium text-ink">{data.budget ?? '-'}</dd>
              <dt className="text-muted">Lead</dt>
              <dd className="font-medium text-ink">
                {data.lead
                  ? `${data.lead.stage.name}${money(data.lead.value) ? ` · ${money(data.lead.value)}` : ''}${data.lead.owner ? ` · ${data.lead.owner.name}` : ''}`
                  : 'Belum ada'}
              </dd>
            </dl>
          </Card>

          <Card>
            <CardTitle className="!text-[13px] mb-3">Follow Up</CardTitle>
            {data.followUps.length === 0 && (
              <p className="text-[12.5px] text-muted">Belum ada follow up terjadwal.</p>
            )}
            {data.nextFollowUp && (
              <p className="text-[12px] text-muted mb-2.5">
                Berikutnya: <span className="font-medium text-ink">{formatDateTime(data.nextFollowUp)}</span>
              </p>
            )}
            <div className="space-y-2.5">
              {data.followUps.map((f) => (
                <div key={f.id} className="rounded-xl border border-line/70 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[13px] font-semibold text-ink">{formatDateTime(f.scheduledAt)}</p>
                    <ActionMenu
                      items={
                        f.status === 'PENDING'
                          ? [
                              {
                                label: 'Tandai Selesai',
                                icon: CheckCircle2,
                                onClick: () => followUpAction(f.id, 'complete'),
                              },
                              {
                                label: 'Jadwal Ulang',
                                icon: CalendarClock,
                                onClick: () => {
                                  setRescheduleId(f.id);
                                  setFuNotes(f.notes ?? '');
                                  setFuOpen(true);
                                },
                              },
                              { divider: true },
                              {
                                label: 'Batalkan',
                                icon: XCircle,
                                danger: true,
                                onClick: () => followUpAction(f.id, 'cancel'),
                              },
                            ]
                          : [
                              {
                                label: 'Jadwal Ulang',
                                icon: CalendarClock,
                                onClick: () => {
                                  setRescheduleId(f.id);
                                  setFuNotes(f.notes ?? '');
                                  setFuOpen(true);
                                },
                              },
                            ]
                      }
                    />
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <Badge tone={f.status === 'PENDING' ? 'amber' : f.status === 'DONE' ? 'green' : 'gray'}>
                      {f.status === 'PENDING' ? 'Menunggu' : f.status === 'DONE' ? 'Selesai' : 'Batal'}
                    </Badge>
                    {f.assignedTo && <span className="text-[11.5px] text-muted">{f.assignedTo.name}</span>}
                  </div>
                  {f.notes && <p className="mt-1 text-[12px] text-muted">{f.notes}</p>}
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <CardTitle className="!text-[13px]">Deal</CardTitle>
              <button
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline"
                onClick={() => {
                  setEditingDeal(null);
                  setDealOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Buat Deal
              </button>
            </div>
            {data.deals.length === 0 && (
              <p className="text-[12.5px] text-muted">Belum ada deal untuk pelanggan ini.</p>
            )}
            <div className="space-y-2.5">
              {data.deals.map((d) => (
                <div key={d.id} className="rounded-xl border border-line/70 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[13px] font-semibold text-ink">{d.title}</p>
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
                        {
                          label: 'Hapus',
                          icon: Trash2,
                          danger: true,
                          onClick: () => setDeletingDeal(d),
                        },
                      ]}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">{d.stage.name}</Badge>
                    <Badge tone={d.status === 'WON' ? 'green' : d.status === 'LOST' ? 'gray' : 'amber'}>
                      {DEAL_STATUS_LABELS[d.status] ?? d.status}
                    </Badge>
                    {money(d.value) && <Badge tone="green">{money(d.value)}</Badge>}
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-muted">
                    {[
                      d.expectedCloseAt ? `Closing ${formatDateTime(d.expectedCloseAt)}` : null,
                      d.owner ? `Pemilik ${d.owner.name}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '-'}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Modal open={noteOpen} onClose={() => setNoteOpen(false)} title="Tambah Catatan">
        <Field label="Catatan">
          <textarea
            className="input min-h-[120px]"
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Tulis catatan tentang pelanggan ini…"
          />
        </Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => setNoteOpen(false)}>Batal</button>
          <Button onClick={addNote} loading={noteBusy}>Simpan Catatan</Button>
        </div>
      </Modal>

      <Modal
        open={fuOpen}
        onClose={() => {
          setFuOpen(false);
          setRescheduleId(null);
        }}
        title={rescheduleId ? 'Jadwal Ulang Follow Up' : 'Jadwalkan Follow Up'}
      >
        <div className="space-y-4">
          <Field label="Jadwal">
            <Input type="datetime-local" value={fuDate} onChange={(e) => setFuDate(e.target.value)} />
          </Field>
          <Field label="Catatan" optional>
            <textarea
              className="input min-h-[90px]"
              value={fuNotes}
              onChange={(e) => setFuNotes(e.target.value)}
              placeholder="Contoh: tanyakan keputusan paket Pro"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button
              className="btn-secondary"
              onClick={() => {
                setFuOpen(false);
                setRescheduleId(null);
              }}
            >
              Batal
            </button>
            <Button onClick={addFollowUp} loading={fuBusy}>
              {rescheduleId ? 'Jadwal Ulang' : 'Jadwalkan'}
            </Button>
          </div>
        </div>
      </Modal>
      <LeadModal
        open={leadOpen}
        onClose={() => setLeadOpen(false)}
        onSaved={load}
        fixedCustomer={{ id: data.id, name: data.name, company: data.company, phone: data.phone }}
      />
      <DealModal
        open={dealOpen}
        onClose={() => setDealOpen(false)}
        onSaved={load}
        fixedCustomer={{ id: data.id, name: data.name, company: data.company, phone: data.phone }}
        editing={editingDeal}
      />
      <ConfirmDialog
        open={!!deletingAtt}
        onClose={() => setDeletingAtt(null)}
        onConfirm={doDeleteAttachment}
        loading={attBusy}
        title="Hapus lampiran"
        message={`Yakin ingin menghapus lampiran ${deletingAtt?.fileName}?`}
        confirmLabel="Ya, hapus"
      />
      <ConfirmDialog
        open={!!deletingDeal}
        onClose={() => setDeletingDeal(null)}
        onConfirm={doDeleteDeal}
        loading={fuActionBusy}
        title="Hapus deal"
        message={`Yakin ingin menghapus deal ${deletingDeal?.title}?`}
        confirmLabel="Ya, hapus"
      />

      <Modal open={ownerOpen} onClose={() => setOwnerOpen(false)} title="Pemilik Pelanggan">
        <div className="space-y-4">
          <Field label="Pemilik">
            <select className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">— Tanpa pemilik —</option>
              {data.owner && !members.some((m) => m.id === data.owner!.id) && (
                <option value={data.owner.id}>{data.owner.name} (tidak aktif)</option>
              )}
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.role ? ` (${m.role})` : ''}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setOwnerOpen(false)}>
              Batal
            </button>
            <Button onClick={saveOwner} loading={ownerBusy}>
              Simpan Pemilik
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={tagOpen} onClose={() => setTagOpen(false)} title="Label Pelanggan">
        <div className="space-y-4">
          <Field label="Label" optional>
            <TagPicker surface="crm" value={tagDraft} onChange={setTagDraft} />
          </Field>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setTagOpen(false)}>
              Batal
            </button>
            <Button onClick={saveTags} loading={tagBusy}>
              Simpan Label
            </Button>
          </div>
        </div>
      </Modal>

    </div>
  );
}
