'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { formatIDR } from '@/lib/modular';
import { apiJson } from '@/lib/calendar/client';
import {
  Undo2, Clock, CalendarClock, CheckCircle2, Trash2,
  Search, ChevronDown, Eye, ArrowUpRight, Users, Hourglass,
  AlertTriangle, PauseCircle, Settings2, Pencil,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Modal } from '@/components/ui/modal';

// ---------------------------------------------------------------------------
// Modul Pemantauan Langganan Master (Fase 5 §7.7) — redesign 2026-12-01:
// kartu ringkasan, filter ringkas, tabel profesional + menu ⋮ per baris,
// detail dengan tombol aksi yang terlihat, pengaturan otomasi yang bisa dilipat.
//
// Kontrak API (desain §6 — dibuat Tugas A, file otomasi + route API):
//   GET  /api/super/subscriptions/monitoring
//        → { items: [{ tenantId, tenantCode, companyName, lifecycleStatus,
//            packageSummary { userTierName, storageTierName, moduleNames,
//            monthlyPrice }, dueAt, paymentStatus { status, label,
//            unpaidInvoice? }, graceDaysRemaining,
//            aiDeposit { available: false, reason },
//            lastAutoAction { action, detail, createdAt } | null }], settings }
//   GET  /api/super/subscriptions/monitoring/[tenantId]
//        → { subscription, history (log status, 50), autoActions (50),
//            invoices (10 terbaru), settings }
//   GET  /api/super/subscriptions/settings → settings
//   PATCH /api/super/subscriptions/settings
//        ← { graceDays 1–30, invoiceLeadDays 1–30,
//            reminderDaysBeforeGraceEnd int[] (0–14, maks 5),
//            retentionReminderDaysBefore 1–30, automationEnabled bool }
//   POST /api/super/subscriptions/[tenantId]/cancel-suspension { reason ≥10 }
//   POST /api/super/subscriptions/[tenantId]/extend-grace { days 1–30, reason ≥10 }
//   POST /api/super/subscriptions/[tenantId]/change-end-date { endDate ISO, reason ≥10 }
//   POST /api/super/subscriptions/[tenantId]/mark-paid
//        { invoiceId?, amount, paidAt?, reason ≥10 }
// Semua aksi manual wajib alasan ≥10 karakter (validasi client, pola Fase 4).
// ---------------------------------------------------------------------------

type BadgeTone = 'green' | 'amber' | 'blue' | 'red' | 'gray';

const LIFECYCLES = ['TRIAL', 'AKTIF', 'MENUNGGAK', 'DITANGGUHKAN', 'NONAKTIF', 'DIHAPUS'] as const;

function lifecycleBadge(status: string): { tone: BadgeTone; label: string } {
  // Catatan: sistem Badge hanya punya 5 tone (tanpa oranye) — DITANGGUHKAN
  // memakai merah seperti DIHAPUS; keduanya dibedakan lewat label.
  switch (status) {
    case 'TRIAL':
      return { tone: 'blue', label: 'Trial' };
    case 'AKTIF':
      return { tone: 'green', label: 'Aktif' };
    case 'MENUNGGAK':
      return { tone: 'amber', label: 'Menunggak' };
    case 'DITANGGUHKAN':
      return { tone: 'red', label: 'Ditangguhkan' };
    case 'NONAKTIF':
      return { tone: 'gray', label: 'Nonaktif' };
    case 'DIHAPUS':
      return { tone: 'red', label: 'Dihapus' };
    default:
      return { tone: 'gray', label: status };
  }
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function toDateInput(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

const AUTO_ACTION_LABELS: Record<string, string> = {
  RENEWAL_NOTICE: 'Pemberitahuan perpanjangan',
  RENEWAL_INVOICE_ISSUED: 'Invoice perpanjangan diterbitkan',
  INVOICE_EXPIRED: 'Invoice kedaluwarsa',
  MARKED_OVERDUE: 'Ditandai Menunggak',
  GRACE_REMINDER: 'Pengingat tenggang',
  AUTO_SUSPENDED: 'Penangguhan otomatis',
  RETENTION_REMINDER: 'Pengingat retensi',
  PAYMENT_APPLIED: 'Pembayaran diterapkan',
  MANUAL_REACTIVATE: 'Batalkan penangguhan (manual)',
  MANUAL_GRACE_EXTENDED: 'Tenggang diperpanjang (manual)',
  MANUAL_END_DATE_CHANGED: 'Tanggal berakhir diubah (manual)',
  MANUAL_PAYMENT_CONFIRMED: 'Pembayaran dikonfirmasi (manual)',
};

function autoActionLabel(action: string): string {
  return AUTO_ACTION_LABELS[action] ?? action;
}

const INVOICE_STATUS_TONE: Record<string, BadgeTone> = {
  'Belum Dibayar': 'amber',
  Lunas: 'green',
  Kedaluwarsa: 'gray',
  'Dibatalkan-Diganti': 'gray',
};

function invoiceTotal(inv: any): number {
  if (typeof inv?.transferTotal === 'number') return inv.transferTotal;
  return (inv?.baseAmount ?? 0) + (inv?.ppnAmount ?? 0) + (inv?.uniqueCode ?? 0);
}

type DetailPanel = 'cancel-suspension' | 'extend-grace' | 'change-end-date' | 'mark-paid' | null;

export default function SubscriptionMonitoringClient() {
  const router = useRouter();
  const [items, setItems] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lifecycleFilter, setLifecycleFilter] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingPanel, setPendingPanel] = useState<DetailPanel>(null);

  // Form pengaturan otomasi.
  const [graceDays, setGraceDays] = useState(14);
  const [invoiceLeadDays, setInvoiceLeadDays] = useState(7);
  const [reminderDaysText, setReminderDaysText] = useState('7,3,1');
  const [retentionReminderDaysBefore, setRetentionReminderDaysBefore] = useState(7);
  const [automationEnabled, setAutomationEnabled] = useState(true);
  const [settingsDirty, setSettingsDirty] = useState(false);

  // Form aksi manual di detail.
  const [panel, setPanel] = useState<DetailPanel>(null);
  const [reason, setReason] = useState('');
  const [graceDaysExtra, setGraceDaysExtra] = useState(5);
  const [endDate, setEndDate] = useState('');
  const [markInvoiceId, setMarkInvoiceId] = useState('');
  const [markAmount, setMarkAmount] = useState('');
  const [markPaidAt, setMarkPaidAt] = useState(todayInput());

  const loadMonitoring = useCallback(async () => {
    try {
      const j = await apiJson<any>('/api/super/subscriptions/monitoring');
      setItems(Array.isArray(j?.items) ? j.items : []);
      if (j?.settings) applySettings(j.settings);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Gagal memuat pemantauan langganan.');
    } finally {
      setLoading(false);
    }
  }, []);

  function applySettings(s: any) {
    setSettings(s);
    setGraceDays(typeof s?.graceDays === 'number' ? s.graceDays : 14);
    setInvoiceLeadDays(typeof s?.invoiceLeadDays === 'number' ? s.invoiceLeadDays : 7);
    setReminderDaysText(
      Array.isArray(s?.reminderDaysBeforeGraceEnd) ? s.reminderDaysBeforeGraceEnd.join(',') : '7,3,1',
    );
    setRetentionReminderDaysBefore(
      typeof s?.retentionReminderDaysBefore === 'number' ? s.retentionReminderDaysBefore : 7,
    );
    setAutomationEnabled(s?.automationEnabled !== false);
    setSettingsDirty(false);
  }

  const loadDetail = useCallback(async (tenantId: string) => {
    setDetailLoading(true);
    try {
      const j = await apiJson<any>(`/api/super/subscriptions/monitoring/${tenantId}`);
      setDetail(j);
    } catch (e: any) {
      toast.error(e.message || 'Gagal memuat detail tenant.');
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((it: any) => {
      if (lifecycleFilter && it.lifecycleStatus !== lifecycleFilter) return false;
      if (needle && !`${it.companyName ?? ''} ${it.tenantCode ?? ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [items, lifecycleFilter, q]);

  const summary = useMemo(() => {
    const in7 = Date.now() + 7 * 24 * 60 * 60 * 1000;
    let aktif = 0;
    let trial = 0;
    let menunggak = 0;
    let ditangguhkan = 0;
    let dueSoon = 0;
    for (const it of items) {
      if (it.lifecycleStatus === 'AKTIF') aktif++;
      else if (it.lifecycleStatus === 'TRIAL') trial++;
      else if (it.lifecycleStatus === 'MENUNGGAK') menunggak++;
      else if (it.lifecycleStatus === 'DITANGGUHKAN') ditangguhkan++;
      if (it.dueAt) {
        const d = new Date(it.dueAt).getTime();
        if (
          Number.isFinite(d) &&
          d <= in7 &&
          it.lifecycleStatus !== 'DIHAPUS' &&
          it.lifecycleStatus !== 'NONAKTIF'
        ) {
          dueSoon++;
        }
      }
    }
    return { total: items.length, aktif, trial, menunggak, ditangguhkan, dueSoon };
  }, [items]);

  const statCards = [
    { label: 'Total Tenant', value: loading ? '…' : summary.total, icon: Users, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30' },
    { label: 'Aktif', value: loading ? '…' : summary.aktif, icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
    { label: 'Trial', value: loading ? '…' : summary.trial, icon: Hourglass, tone: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30' },
    { label: 'Menunggak', value: loading ? '…' : summary.menunggak, icon: AlertTriangle, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
    { label: 'Ditangguhkan', value: loading ? '…' : summary.ditangguhkan, icon: PauseCircle, tone: 'bg-red-50 text-red-600 dark:bg-red-900/30' },
    { label: 'Jatuh tempo ≤ 7 hari', value: loading ? '…' : summary.dueSoon, icon: CalendarClock, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30' },
  ];

  const filtersActive = lifecycleFilter !== '' || q.trim() !== '';

  function markDirty() {
    setSettingsDirty(true);
  }

  function parseReminderDays(): number[] | null {
    const parts = reminderDaysText
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p !== '');
    if (parts.length === 0 || parts.length > 5) return null;
    const nums = parts.map((p) => Number(p));
    if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 14)) return null;
    return [...new Set(nums)].sort((a, b) => b - a);
  }

  async function saveSettings() {
    if (!Number.isInteger(graceDays) || graceDays < 1 || graceDays > 30) {
      toast.error('Tenggang (graceDays) harus 1–30 hari.');
      return;
    }
    if (!Number.isInteger(invoiceLeadDays) || invoiceLeadDays < 1 || invoiceLeadDays > 30) {
      toast.error('Jarak terbit invoice (invoiceLeadDays) harus 1–30 hari.');
      return;
    }
    const reminderDays = parseReminderDays();
    if (!reminderDays) {
      toast.error('Pengingat tenggang: isi 1–5 angka 0–14, pisahkan dengan koma (mis. 7,3,1).');
      return;
    }
    if (!Number.isInteger(retentionReminderDaysBefore) || retentionReminderDaysBefore < 1 || retentionReminderDaysBefore > 30) {
      toast.error('Pengingat retensi harus 1–30 hari.');
      return;
    }
    setBusy('settings');
    try {
      const j = await apiJson<any>('/api/super/subscriptions/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          graceDays,
          invoiceLeadDays,
          reminderDaysBeforeGraceEnd: reminderDays,
          retentionReminderDaysBefore,
          automationEnabled,
        }),
      });
      applySettings(j?.settings ?? j);
      toast.success('Pengaturan otomasi disimpan.');
      await loadMonitoring();
    } catch (e: any) {
      toast.error(e.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy('');
    }
  }

  function openPanel(p: DetailPanel) {
    setPanel(p);
    setReason('');
    const sub = detail?.subscription;
    if (p === 'change-end-date') {
      const due = sub?.lifecycleStatus === 'TRIAL' ? sub?.trialEndsAt : sub?.currentPeriodEndsAt;
      setEndDate(toDateInput(due));
    }
    if (p === 'mark-paid') {
      const unpaid = (detail?.invoices ?? []).filter((inv: any) => inv.status === 'Belum Dibayar');
      const first = unpaid[0];
      setMarkInvoiceId(first?.id ?? '');
      setMarkAmount(first ? String(invoiceTotal(first)) : '');
      setMarkPaidAt(todayInput());
    }
  }

  // Aksi cepat dari menu ⋮ baris: pilih tenant, lalu buka panel aksinya
  // begitu detail tenant tersebut selesai dimuat (detail memuat nilai awal
  // form, mis. tanggal berakhir & invoice belum dibayar).
  function selectAndOpen(tenantId: string, p: DetailPanel) {
    if (selectedId === tenantId && detail?.tenant?.id === tenantId) {
      openPanel(p);
      return;
    }
    setSelectedId(tenantId);
    setPendingPanel(p);
  }

  useEffect(() => {
    if (pendingPanel && detail?.tenant?.id === selectedId) {
      openPanel(pendingPanel);
      setPendingPanel(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, pendingPanel, selectedId]);

  function closeDetail() {
    setSelectedId(null);
    setDetail(null);
    setPanel(null);
    setPendingPanel(null);
  }

  function requireReason(): boolean {
    if (reason.trim().length < 10) {
      toast.error('Alasan wajib diisi minimal 10 karakter.');
      return false;
    }
    return true;
  }

  async function postManual(path: string, body: any, okMsg: string) {
    setBusy(path);
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || 'Aksi gagal.');
      toast.success(okMsg);
      setPanel(null);
      setReason('');
      await loadDetail(selectedId!);
      await loadMonitoring();
    } catch (e: any) {
      toast.error(e.message || 'Aksi gagal.');
    } finally {
      setBusy('');
    }
  }

  async function submitManual() {
    if (!selectedId || !panel) return;
    if (!requireReason()) return;
    const base = `/api/super/subscriptions/${selectedId}`;
    if (panel === 'cancel-suspension') {
      await postManual(`${base}/cancel-suspension`, { reason: reason.trim() }, 'Penangguhan dibatalkan.');
    } else if (panel === 'extend-grace') {
      if (!Number.isInteger(graceDaysExtra) || graceDaysExtra < 1 || graceDaysExtra > 30) {
        toast.error('Tambahan tenggang harus 1–30 hari.');
        return;
      }
      await postManual(
        `${base}/extend-grace`,
        { days: graceDaysExtra, reason: reason.trim() },
        'Tenggang diperpanjang.',
      );
    } else if (panel === 'change-end-date') {
      if (!endDate) {
        toast.error('Pilih tanggal berakhir yang baru.');
        return;
      }
      const iso = new Date(`${endDate}T00:00:00`).toISOString();
      if (new Date(iso).getTime() <= Date.now()) {
        toast.error('Tanggal berakhir baru harus di masa depan.');
        return;
      }
      await postManual(
        `${base}/change-end-date`,
        { endDate: iso, reason: reason.trim() },
        'Tanggal berakhir diubah.',
      );
    } else if (panel === 'mark-paid') {
      const amount = Number(markAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
        toast.error('Jumlah pembayaran harus lebih dari 0.');
        return;
      }
      const paidAt = markPaidAt ? new Date(`${markPaidAt}T00:00:00`).toISOString() : undefined;
      await postManual(
        `${base}/mark-paid`,
        {
          invoiceId: markInvoiceId || undefined,
          amount,
          paidAt,
          reason: reason.trim(),
        },
        'Pembayaran ditandai lunas — langganan diperpanjang.',
      );
    }
  }

  const selected = selectedId ? items.find((it: any) => it.tenantId === selectedId) : null;
  const sub = detail?.subscription;
  const subLb = lifecycleBadge(sub?.lifecycleStatus ?? '');
  const unpaidInvoices: any[] = (detail?.invoices ?? []).filter((inv: any) => inv.status === 'Belum Dibayar');
  const selectedInvoice = unpaidInvoices.find((inv: any) => inv.id === markInvoiceId);

  const manualButtons = [
    { key: 'cancel-suspension' as DetailPanel, label: 'Batalkan Penangguhan', icon: Undo2, hidden: sub?.lifecycleStatus !== 'DITANGGUHKAN' },
    { key: 'extend-grace' as DetailPanel, label: 'Perpanjang Tenggang', icon: Clock, hidden: sub?.lifecycleStatus !== 'MENUNGGAK' },
    { key: 'change-end-date' as DetailPanel, label: 'Ubah Tanggal Berakhir', icon: CalendarClock, hidden: sub?.lifecycleStatus === 'DIHAPUS' },
    { key: 'mark-paid' as DetailPanel, label: 'Tandai Lunas', icon: CheckCircle2, hidden: sub?.lifecycleStatus === 'DIHAPUS' },
  ].filter((b) => !b.hidden);

  function rowActions(it: any) {
    const st = it.lifecycleStatus;
    return (
      <ActionMenu
        items={[
          { label: 'Lihat Detail', icon: Eye, onClick: () => setSelectedId(it.tenantId) },
          { label: 'Batalkan Penangguhan', icon: Undo2, hidden: st !== 'DITANGGUHKAN', onClick: () => selectAndOpen(it.tenantId, 'cancel-suspension') },
          { label: 'Perpanjang Tenggang', icon: Clock, hidden: st !== 'MENUNGGAK', onClick: () => selectAndOpen(it.tenantId, 'extend-grace') },
          { label: 'Ubah Tanggal Berakhir', icon: CalendarClock, hidden: st === 'DIHAPUS', onClick: () => selectAndOpen(it.tenantId, 'change-end-date') },
          { label: 'Tandai Lunas', icon: CheckCircle2, hidden: st === 'DIHAPUS', onClick: () => selectAndOpen(it.tenantId, 'mark-paid') },
          { divider: true },
          { label: 'Detail Tenant', icon: ArrowUpRight, onClick: () => router.push(`/admin/tenants/${it.tenantId}`) },
        ]}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Kartu ringkasan */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {statCards.map((c) => (
          <Card key={c.label} className="!p-5">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-btn ${c.tone}`}>
                <c.icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[22px] font-bold text-ink leading-none">{c.value}</p>
                <p className="text-[12px] text-muted mt-1 leading-tight">{c.label}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Pengaturan otomasi (bisa dilipat) */}
      <Card>
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={settingsOpen}
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-btn bg-brand-50 text-brand dark:bg-brand-900/30">
              <Settings2 className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold text-ink">Pengaturan Otomasi</span>
              <span className="block truncate text-[12.5px] text-muted">
                Tenggang {graceDays} hari · Invoice H-{invoiceLeadDays} · Pengingat {reminderDaysText} · Retensi {retentionReminderDaysBefore} hari · Otomasi{' '}
                {automationEnabled ? 'aktif' : 'MATI'}
              </span>
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2 text-[13px] font-medium text-muted">
            {settingsDirty ? <span className="text-amber-600">Belum disimpan</span> : 'Ubah'}
            <ChevronDown className={`h-4 w-4 transition-transform ${settingsOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>

        {settingsOpen && (
          <div className="mt-4 border-t border-line pt-4">
            <p className="text-[13px] text-muted">
              Aturan otomatis §7.7 — berlaku untuk semua tenant. Perubahan dicatat di audit.
            </p>

            {!automationEnabled && (
              <div className="mt-3 rounded-btn border border-amber-300 bg-amber-50 px-4 py-3">
                <p className="text-[13.5px] font-semibold text-amber-900">
                  Peringatan: mematikan otomasi menghentikan SEMUA aksi otomatis — termasuk terbit
                  invoice perpanjangan, penanda Menunggak, penangguhan otomatis, dan kedaluwarsa
                  invoice. Master yang mematikan otomasi bertanggung jawab atas tindak lanjut manual.
                </p>
              </div>
            )}

            <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="block">
                <span className="text-[12px] text-muted">Tenggang Menunggak (hari)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={graceDays}
                  onChange={(e) => {
                    setGraceDays(Number(e.target.value));
                    markDirty();
                  }}
                  className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[12px] text-muted">Invoice terbit sebelum jatuh tempo (hari)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={invoiceLeadDays}
                  onChange={(e) => {
                    setInvoiceLeadDays(Number(e.target.value));
                    markDirty();
                  }}
                  className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[12px] text-muted">Pengingat tenggang (sisa hari, koma)</span>
                <input
                  type="text"
                  value={reminderDaysText}
                  onChange={(e) => {
                    setReminderDaysText(e.target.value);
                    markDirty();
                  }}
                  placeholder="7,3,1"
                  className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[12px] text-muted">Pengingat retensi sebelum habis (hari)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={retentionReminderDaysBefore}
                  onChange={(e) => {
                    setRetentionReminderDaysBefore(Number(e.target.value));
                    markDirty();
                  }}
                  className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                />
              </label>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <input
                  type="checkbox"
                  checked={automationEnabled}
                  onChange={(e) => {
                    setAutomationEnabled(e.target.checked);
                    markDirty();
                  }}
                />
                Otomasi aktif
              </label>
              <button
                type="button"
                onClick={saveSettings}
                disabled={!settingsDirty || busy === 'settings'}
                className="rounded-btn bg-brand px-4 py-2 text-[13.5px] font-semibold text-white disabled:opacity-50"
              >
                {busy === 'settings' ? 'Menyimpan…' : 'Simpan Pengaturan'}
              </button>
              {!settingsDirty && settings && (
                <span className="text-[12.5px] text-muted">Pengaturan tersimpan.</span>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Tabel langganan tenant */}
      <Card className="!p-0 overflow-x-auto">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <h2 className="text-[15px] font-bold text-ink mr-1">Langganan Tenant</h2>
          <div className="relative w-full max-w-sm shrink-0">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari perusahaan / kode tenant…"
              className="input pl-9"
            />
          </div>
          <select
            value={lifecycleFilter}
            onChange={(e) => setLifecycleFilter(e.target.value)}
            className="input !w-auto shrink-0"
            aria-label="Filter status langganan"
          >
            <option value="">Semua status</option>
            {LIFECYCLES.map((s) => (
              <option key={s} value={s}>
                {lifecycleBadge(s).label}
              </option>
            ))}
          </select>
          {filtersActive && (
            <button
              type="button"
              onClick={() => {
                setLifecycleFilter('');
                setQ('');
              }}
              className="rounded-btn border border-line px-3 py-1.5 text-[13px] text-ink"
            >
              Reset Filter
            </button>
          )}
          <span className="ml-auto text-[12.5px] text-muted">
            Menampilkan {filtered.length} dari {items.length} tenant
          </span>
        </div>

        {loading ? (
          <p className="px-4 pb-4 text-[13.5px] text-muted">Memuat…</p>
        ) : error ? (
          <p className="px-4 pb-4 text-[13.5px] text-danger">{error}</p>
        ) : filtered.length === 0 ? (
          <p className="px-4 pb-4 text-[13.5px] text-muted">Tidak ada tenant yang cocok.</p>
        ) : (
          <table className="w-full min-w-[980px] text-left text-[13px]">
            <thead>
              <tr className="border-y border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-medium">No</th>
                <th className="px-4 py-3 font-medium">Perusahaan</th>
                <th className="px-3 py-3 font-medium">Paket</th>
                <th className="px-3 py-3 font-medium">Berakhir</th>
                <th className="px-3 py-3 font-medium">Pembayaran</th>
                <th className="px-3 py-3 font-medium">Sisa tenggang</th>
                <th className="px-3 py-3 font-medium">Aksi otomatis terakhir</th>
                <th className="px-3 py-3 font-medium text-right sticky right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((it: any, idx: number) => {
                const lb = lifecycleBadge(it.lifecycleStatus ?? '');
                const ps = it.paymentStatus ?? {};
                const unpaid = ps.unpaidInvoice;
                const last = it.lastAutoAction;
                return (
                  <tr
                    key={it.tenantId}
                    onClick={() => setSelectedId(it.tenantId)}
                    className={`cursor-pointer border-b border-line hover:bg-canvas ${
                      selectedId === it.tenantId ? 'bg-canvas' : ''
                    }`}
                  >
                    <td className="px-3 py-3 text-center text-muted">{idx + 1}</td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-ink">{it.companyName}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                        <code className="bg-canvas px-1 rounded">{it.tenantCode}</code>
                        <Badge tone={lb.tone}>{lb.label}</Badge>
                      </span>
                    </td>
                    <td className="px-3 py-3 text-ink">
                      {it.packageSummary
                        ? `${it.packageSummary.userTierName ?? '—'} · ${it.packageSummary.storageTierName ?? '—'}${it.packageSummary.moduleNames?.length ? ` · ${it.packageSummary.moduleNames.join(', ')}` : ''}`
                        : '—'}
                      {typeof it.packageSummary?.monthlyPrice === 'number' && (
                        <span className="block text-[12px] text-muted">
                          {formatIDR(it.packageSummary.monthlyPrice)}/bln
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-ink">{fmtDate(it.dueAt)}</td>
                    <td className="px-3 py-3 text-ink">
                      {ps.label ?? ps.status ?? '—'}
                      {unpaid && (
                        <span className="block text-[12px] text-muted">
                          {unpaid.number}
                          {unpaid.validUntil ? ` · berlaku s.d. ${fmtDateTime(unpaid.validUntil)}` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {typeof it.graceDaysRemaining === 'number' ? (
                        <span className={it.lifecycleStatus === 'MENUNGGAK' ? 'font-semibold text-amber-600' : 'text-ink'}>
                          {it.graceDaysRemaining} hari
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-ink">
                      {last ? (
                        <>
                          {autoActionLabel(last.action)}
                          <span className="block text-[12px] text-muted">
                            {last.detail ?? ''}
                            {last.createdAt ? ` · ${fmtDateTime(last.createdAt)}` : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 sticky right-0 bg-white dark:bg-slate-900">{rowActions(it)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      {/* Detail per tenant — tampil sebagai popup Modal */}
      <Modal
        wide
        open={!!selectedId}
        onClose={closeDetail}
        title={`Detail — ${selected?.companyName ?? detail?.tenant?.companyName ?? selectedId ?? ''}`}
      >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {sub && <Badge tone={subLb.tone}>{subLb.label}</Badge>}
              <Link
                href={`/admin/tenants/${selectedId}`}
                className="rounded-btn border border-line px-3 py-1.5 text-[13px] font-medium text-ink"
              >
                Detail Tenant →
              </Link>
              <button
                type="button"
                onClick={closeDetail}
                className="rounded-btn border border-line px-3 py-1.5 text-[13px] text-ink"
              >
                Tutup
              </button>
            </div>
          </div>

          {detailLoading ? (
            <p className="mt-4 text-[13.5px] text-muted">Memuat detail…</p>
          ) : !detail ? (
            <p className="mt-4 text-[13.5px] text-muted">Detail tidak dapat dimuat.</p>
          ) : (
            <div className="mt-4 space-y-5">
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[13.5px]">
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Paket</p>
                  <p className="font-medium text-ink mt-0.5 break-words">
                    {sub?.packageSnapshot
                      ? `${sub.packageSnapshot.userTier?.name ?? '—'} · ${sub.packageSnapshot.storageTier?.name ?? '—'}${sub.packageSnapshot.modules?.length ? ` · ${sub.packageSnapshot.modules.map((m: any) => m.name).join(', ')}` : ''}`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Trial berakhir</p>
                  <p className="font-medium text-ink mt-0.5">{fmtDateTime(sub?.trialEndsAt)}</p>
                </div>
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Periode berakhir</p>
                  <p className="font-medium text-ink mt-0.5 flex items-center gap-2">
                    {fmtDateTime(sub?.currentPeriodEndsAt)}
                    {sub?.lifecycleStatus !== 'DIHAPUS' && (
                      <button
                        type="button"
                        onClick={() => openPanel('change-end-date')}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline"
                      >
                        <Pencil className="h-3 w-3" /> Ubah
                      </button>
                    )}
                  </p>
                </div>
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Tenggang berakhir</p>
                  <p className="font-medium text-ink mt-0.5">{fmtDateTime(sub?.graceEndsAt)}</p>
                </div>
              </div>

              {sub?.lifecycleReason && (
                <p className="text-[13.5px] text-ink">
                  <span className="text-muted">Alasan terakhir: </span>
                  {sub.lifecycleReason}
                </p>
              )}

              {/* Tombol aksi manual — terlihat langsung, bukan tersembunyi */}
              <div>
                <h3 className="text-[14px] font-bold text-ink">Aksi Manual</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {manualButtons.map((b) => (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => openPanel(b.key)}
                      className={`inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-[13px] font-medium ${
                        panel === b.key
                          ? 'border-brand bg-brand text-white'
                          : 'border-line text-ink hover:bg-canvas'
                      }`}
                    >
                      <b.icon className="h-4 w-4" />
                      {b.label}
                    </button>
                  ))}
                  {manualButtons.length === 0 && (
                    <p className="text-[13px] text-muted">Tidak ada aksi manual untuk status ini.</p>
                  )}
                  <button
                    type="button"
                    onClick={() => router.push(`/admin/tenants/${selectedId}`)}
                    className="inline-flex items-center gap-1.5 rounded-btn border border-line px-3 py-1.5 text-[13px] font-medium text-danger hover:bg-canvas"
                  >
                    <Trash2 className="h-4 w-4" />
                    Konfirmasi Hapus
                  </button>
                </div>

                {/* Form aksi manual — di dalam Modal detail, bukan pop-up terpisah */}
                {panel && (
                  <div className="mt-4 rounded-btn border border-line bg-canvas p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-[15px] font-semibold text-ink">
                          {panel === 'cancel-suspension' && 'Batalkan Penangguhan'}
                          {panel === 'extend-grace' && 'Perpanjang Tenggang'}
                          {panel === 'change-end-date' && 'Ubah Tanggal Berakhir'}
                          {panel === 'mark-paid' && 'Tandai Lunas'}
                        </h3>
                        <p className="text-[12.5px] text-muted mt-0.5">
                          {selected?.companyName ?? detail?.tenant?.companyName ?? ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPanel(null)}
                        className="rounded-btn border border-line px-2.5 py-1 text-[13px] text-ink"
                        aria-label="Tutup"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="mt-4 space-y-3">
                      {panel === 'extend-grace' && (
                        <label className="block">
                          <span className="text-[12px] text-muted">Tambahan hari (1–30)</span>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={graceDaysExtra}
                            onChange={(e) => setGraceDaysExtra(Number(e.target.value))}
                            className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                          />
                        </label>
                      )}
                      {panel === 'change-end-date' && (
                        <label className="block">
                          <span className="text-[12px] text-muted">
                            Tanggal berakhir baru{' '}
                            {sub?.lifecycleStatus === 'TRIAL' ? '(trialEndsAt)' : '(currentPeriodEndsAt)'}
                          </span>
                          <input
                            type="date"
                            value={endDate}
                            onChange={(e) => setEndDate(e.target.value)}
                            className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                          />
                        </label>
                      )}
                      {panel === 'mark-paid' && (
                        <>
                          <label className="block">
                            <span className="text-[12px] text-muted">Invoice</span>
                            <select
                              value={markInvoiceId}
                              onChange={(e) => {
                                const id = e.target.value;
                                setMarkInvoiceId(id);
                                const inv = unpaidInvoices.find((x: any) => x.id === id);
                                if (inv) setMarkAmount(String(invoiceTotal(inv)));
                              }}
                              className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                            >
                              <option value="">Tanpa invoice (pembayaran manual)</option>
                              {unpaidInvoices.map((inv: any) => (
                                <option key={inv.id} value={inv.id}>
                                  {inv.number} — {formatIDR(invoiceTotal(inv))}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="block">
                            <span className="text-[12px] text-muted">Jumlah dibayar (Rp)</span>
                            <input
                              type="number"
                              min={1}
                              value={markAmount}
                              onChange={(e) => setMarkAmount(e.target.value)}
                              className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                            />
                            {selectedInvoice && (
                              <span className="text-[12px] text-muted">
                                Total tagihan: {formatIDR(invoiceTotal(selectedInvoice))} — jumlah
                                harus ≥ total tagihan.
                              </span>
                            )}
                          </label>
                          <label className="block">
                            <span className="text-[12px] text-muted">Tanggal bayar</span>
                            <input
                              type="date"
                              value={markPaidAt}
                              onChange={(e) => setMarkPaidAt(e.target.value)}
                              className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                            />
                          </label>
                        </>
                      )}
                      <label className="block">
                        <span className="text-[12px] text-muted">Alasan (wajib, min. 10 karakter)</span>
                        <textarea
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          rows={3}
                          className="mt-1 w-full rounded-btn border border-line bg-white px-3 py-2 text-[13.5px] text-ink"
                          placeholder="Tulis alasan tindakan manual ini…"
                        />
                      </label>
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={submitManual}
                          disabled={!!busy}
                          className="rounded-btn bg-brand px-4 py-2 text-[13.5px] font-semibold text-white disabled:opacity-50"
                        >
                          {busy ? 'Memproses…' : 'Jalankan'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPanel(null)}
                          className="rounded-btn border border-line px-4 py-2 text-[13.5px] text-ink"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Tabel invoice */}
              <div>
                <h3 className="text-[14px] font-bold text-ink">Invoice (10 terbaru)</h3>
                {!detail.invoices || detail.invoices.length === 0 ? (
                  <p className="mt-2 text-[13px] text-muted">Belum ada invoice.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="w-11 px-3 py-2 text-center font-medium">No</th>
                          <th className="px-3 py-2 font-medium">Nomor</th>
                          <th className="px-3 py-2 font-medium">Periode</th>
                          <th className="px-3 py-2 font-medium">Total transfer</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Berlaku s.d.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.invoices.map((inv: any, idx: number) => (
                          <tr key={inv.id} className="border-b border-line">
                            <td className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td className="px-3 py-2 font-medium text-ink">{inv.number}</td>
                            <td className="px-3 py-2 text-ink">
                              {fmtDate(inv.periodStart)} – {fmtDate(inv.periodEnd)}
                            </td>
                            <td className="px-3 py-2 text-ink">
                              {formatIDR(invoiceTotal(inv))}
                              <span className="block text-[12px] text-muted">
                                Dasar {formatIDR(inv.baseAmount ?? 0)} + PPN{' '}
                                {formatIDR(inv.ppnAmount ?? 0)} + kode {inv.uniqueCode ?? '—'}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={INVOICE_STATUS_TONE[inv.status] ?? 'gray'}>{inv.status}</Badge>
                            </td>
                            <td className="px-3 py-2 text-ink">{fmtDateTime(inv.validUntil)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Tabel log otomasi */}
              <div>
                <h3 className="text-[14px] font-bold text-ink">Log Otomasi (50 terbaru)</h3>
                {!detail.autoActions || detail.autoActions.length === 0 ? (
                  <p className="mt-2 text-[13px] text-muted">Belum ada tindakan otomatis / manual.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="w-11 px-3 py-2 text-center font-medium">No</th>
                          <th className="px-3 py-2 font-medium">Waktu</th>
                          <th className="px-3 py-2 font-medium">Aksi</th>
                          <th className="px-3 py-2 font-medium">Aktor</th>
                          <th className="px-3 py-2 font-medium">Detail / alasan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.autoActions.map((a: any, idx: number) => (
                          <tr key={a.id} className="border-b border-line">
                            <td className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td className="px-3 py-2 text-ink">{fmtDateTime(a.createdAt)}</td>
                            <td className="px-3 py-2 font-medium text-ink">{autoActionLabel(a.action)}</td>
                            <td className="px-3 py-2 text-ink">{a.actorType ?? '—'}</td>
                            <td className="px-3 py-2 text-ink">
                              {a.detail ?? ''}
                              {a.reason ? (
                                <span className="block text-[12px] text-muted">{a.reason}</span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Tabel riwayat status */}
              <div>
                <h3 className="text-[14px] font-bold text-ink">Riwayat Status (50 terbaru)</h3>
                {!detail.history || detail.history.length === 0 ? (
                  <p className="mt-2 text-[13px] text-muted">Belum ada riwayat status.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="w-11 px-3 py-2 text-center font-medium">No</th>
                          <th className="px-3 py-2 font-medium">Waktu</th>
                          <th className="px-3 py-2 font-medium">Dari → Ke</th>
                          <th className="px-3 py-2 font-medium">Alasan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.history.map((h: any, idx: number) => (
                          <tr key={h.id} className="border-b border-line">
                            <td className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td className="px-3 py-2 text-ink">{fmtDateTime(h.createdAt)}</td>
                            <td className="px-3 py-2">
                              <span className="inline-flex items-center gap-1.5">
                                <Badge tone={lifecycleBadge(h.fromStatus).tone}>{lifecycleBadge(h.fromStatus).label}</Badge>
                                <span className="text-muted">→</span>
                                <Badge tone={lifecycleBadge(h.toStatus).tone}>{lifecycleBadge(h.toStatus).label}</Badge>
                              </span>
                            </td>
                            <td className="px-3 py-2 text-ink">{h.reason ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
      </Modal>
    </div>
  );
}
