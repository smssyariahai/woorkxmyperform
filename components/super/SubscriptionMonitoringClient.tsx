'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, Badge } from '@/components/ui/primitives';
import { formatIDR, MODULAR_MODULE_MAP, PAID_MODULE_KEYS } from '@/lib/modular';
import { apiJson } from '@/lib/calendar/client';
import {
  Undo2, Clock, CalendarClock, CheckCircle2, Trash2,
  ChevronDown, Eye, ArrowUpRight, Users, Hourglass,
  AlertTriangle, Settings2, Pencil, Banknote, Package, Plus,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ListFilter, type ListFilterKind, type ListFilterValue } from '@/components/ui/ListFilter';
import { Modal, ConfirmDialog } from '@/components/ui/modal';

// Modul paket yang bisa dikelola Master di sini: modul berbayar Bab 9 +
// modul yang mengikuti paket (opsi A). chat/hris/audit BUKAN modul paket.
// Daftar ini WAJIB sama dengan PAID_MODULE_KEYS (lib/modular.ts) +
// PACKAGE_GATED_KEYS (lib/subscription.ts — server-only, tidak bisa
// di-import komponen client) dan dengan ALLOWED_UPGRADE_KEYS di
// app/api/tenant/subscription/request-upgrade/route.ts.
const MANAGEABLE_MODULE_KEYS: readonly string[] = [
  ...(PAID_MODULE_KEYS as readonly string[]),
  'pengumuman',
  'tiket',
  'esign',
  'earsip',
  'meet',
  'perusahaan',
  'kalender',
  'daily',
  'absensi',
  'website',
];

// Status yang mengunci pengaturan modul (alasan tertulis di UI). NONAKTIF =
// 'Nonaktif (Berhenti)' — padanan CANCELLED di siklus hidup (tidak ada
// status CANCELLED di sistem ini).
const MODULE_LOCKED_STATUSES: Record<string, string> = {
  DITANGGUHKAN: 'Langganan ditangguhkan — modul tidak dapat diubah.',
  NONAKTIF: 'Langganan nonaktif (berhenti) — modul tidak dapat diubah.',
  DIHAPUS: 'Langganan sudah dihapus — modul tidak dapat diubah.',
};

// ---------------------------------------------------------------------------
// Modul Pemantauan Langganan Master (Fase 5 §7.7) — redesign 2026-12-01:
// kartu ringkasan, filter ringkas, tabel profesional + menu ⋮ per baris,
// detail dengan tombol aksi yang terlihat, pengaturan otomasi yang bisa dilipat.
//
// Kontrak API (desain §6 — dibuat Tugas A, file otomasi + route API):
//   GET  /api/super/subscriptions/monitoring
//        → { items: [{ tenantId, tenantCode, companyName, lifecycleStatus,
//            packageSummary { userTierName, storageTierName, moduleNames,
//            monthlyPrice }, moduleKeys, dueAt, paymentStatus { status, label,
//            unpaidInvoice? }, graceDaysRemaining,
//            aiDeposit { available: false, reason },
//            lastAutoAction { action, detail, createdAt } | null }], settings }
//   GET  /api/super/subscriptions/monitoring/[tenantId]
//        → { subscription, history (log status, 50), autoActions (50),
//            invoices (10 terbaru), settings }
//   GET  /api/super/pricing/catalog — katalog modul (nama + harga) untuk
//        seksi Modul Paket di Modal detail (dipakai juga TenantDetailClient).
//   POST /api/super/tenants/[id]/subscription/change-package
//        ← { userTierId, storageTierId, moduleKeys, billingCycle?,
//            allowEmptyModules? } — dipakai simpan modul (tier/storage/
//            cycle SAAT INI; allowEmptyModules=true membolehkan paket kosong).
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

/** Waktu relatif id-ID ("5 menit lalu", "3 hari lalu") untuk kolom aksi terakhir. */
function fmtRelative(v: string | null | undefined): string {
  if (!v) return '—';
  const ms = Date.now() - new Date(v).getTime();
  if (!Number.isFinite(ms) || ms < 0) return fmtDateTime(v);
  const menit = Math.floor(ms / 60000);
  if (menit < 1) return 'baru saja';
  if (menit < 60) return `${menit} menit lalu`;
  const jam = Math.floor(menit / 60);
  if (jam < 24) return `${jam} jam lalu`;
  const hari = Math.floor(jam / 24);
  if (hari < 30) return `${hari} hari lalu`;
  const bulan = Math.floor(hari / 30);
  if (bulan < 12) return `${bulan} bulan lalu`;
  return `${Math.floor(bulan / 12)} tahun lalu`;
}

/** Harga satu komponen katalog/snapshot untuk siklus tenant (bulan/tahun). */
function cyclePrice(row: any, yearly: boolean): number | null {
  if (!row) return null;
  const p = yearly ? row.yearlyPrice : row.monthlyPrice;
  return typeof p === 'number' ? p : null;
}

/** Nama tampil modul paket: dari katalog bila ada, else label MODULAR_MODULE_MAP. */
function moduleLabel(key: string, catalogByKey?: Map<string, any>): string {
  return (
    catalogByKey?.get(key)?.name ??
    MODULAR_MODULE_MAP.get(key as any)?.label ??
    key
  );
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
  const [page, setPage] = useState(1);
  // Katalog paket & harga (endpoint Master yang sudah ada — dipakai juga
  // editor paket di TenantDetailClient) untuk seksi Modul Paket di Modal.
  const [catalog, setCatalog] = useState<any>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  // Draf modul paket di Modal: null = belum diubah (== modul saat ini).
  const [draftKeys, setDraftKeys] = useState<string[] | null>(null);
  const [confirmModules, setConfirmModules] = useState(false);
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

  const loadCatalog = useCallback(async () => {
    if (catalog || catalogLoading) return;
    setCatalogLoading(true);
    try {
      const c = await apiJson<any>('/api/super/pricing/catalog');
      setCatalog(c);
      setCatalogError('');
    } catch (e: any) {
      setCatalogError(e.message || 'Gagal memuat katalog paket & harga.');
    } finally {
      setCatalogLoading(false);
    }
  }, [catalog, catalogLoading]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
      loadCatalog();
    }
    setDraftKeys(null);
    setConfirmModules(false);
  }, [selectedId, loadDetail, loadCatalog]);

  // Ganti filter/search -> kembali ke halaman 1.
  useEffect(() => {
    setPage(1);
  }, [q, lifecycleFilter]);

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
    let menunggak = 0;
    let dalamTenggang = 0;
    let dueSoon = 0;
    // Estimasi pendapatan/bulan: jumlah harga dasar bulanan langganan AKTIF
    // yang punya snapshot harga. Tenant tanpa harga (snapshot kosong /
    // harga khusus) TIDAK dihitung — jangan mengarang angka.
    let monthlyRevenue = 0;
    for (const it of items) {
      if (it.lifecycleStatus === 'AKTIF') {
        aktif++;
        if (typeof it.packageSummary?.monthlyPrice === 'number') {
          monthlyRevenue += it.packageSummary.monthlyPrice;
        }
      } else if (it.lifecycleStatus === 'MENUNGGAK') {
        menunggak++;
      }
      if (
        typeof it.graceDaysRemaining === 'number' &&
        it.graceDaysRemaining >= 0
      ) {
        dalamTenggang++;
      }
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
    return { total: items.length, aktif, menunggak, dalamTenggang, dueSoon, monthlyRevenue };
  }, [items]);

  const statCards = [
    { label: 'Total Tenant', value: loading ? '…' : summary.total, icon: Users, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30' },
    { label: 'Aktif', value: loading ? '…' : summary.aktif, icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
    { label: 'Menunggak', value: loading ? '…' : summary.menunggak, icon: AlertTriangle, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
    { label: 'Dalam tenggang', value: loading ? '…' : summary.dalamTenggang, icon: Hourglass, tone: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30' },
    { label: 'Berakhir ≤ 7 hari', value: loading ? '…' : summary.dueSoon, icon: CalendarClock, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30' },
    { label: 'Estimasi pendapatan/bln', value: loading ? '…' : formatIDR(summary.monthlyRevenue), icon: Banknote, tone: 'bg-teal-50 text-teal-600 dark:bg-teal-900/30' },
  ];

  // Filter bar ListFilter ("Tambah filter...") — reset ke halaman 1 tetap
  // lewat useEffect [q, lifecycleFilter] di atas.
  const filterKinds: ListFilterKind[] = [
    { key: 'q', label: 'Pencarian', type: 'search', placeholder: 'Cari perusahaan / kode tenant…', value: q },
    {
      key: 'lifecycle', label: 'Status Langganan', type: 'select', value: lifecycleFilter,
      options: LIFECYCLES.map((s) => ({ value: s, label: lifecycleBadge(s).label })),
    },
  ];

  function applyListFilter(key: string, value: ListFilterValue) {
    const v = typeof value === 'string' ? value : '';
    if (key === 'q') setQ(v);
    else if (key === 'lifecycle') setLifecycleFilter(v);
  }

  function resetListFilters() {
    setQ('');
    setLifecycleFilter('');
  }

  const PAGE_SIZE = 10;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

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
    setDraftKeys(null);
    setConfirmModules(false);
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

  // ---- Seksi Modul Paket di Modal detail (2026-12-04) ----
  // Draf modul: hapus/tambah hanya mengubah draf; "Simpan perubahan modul"
  // -> konfirmasi -> POST change-package dengan tier/storage/cycle SAAT INI.
  const currentKeys: string[] = Array.isArray(sub?.moduleKeys) ? sub.moduleKeys : [];
  const effectiveKeys = draftKeys ?? currentKeys;
  const modulesDirty =
    draftKeys !== null &&
    (draftKeys.length !== currentKeys.length ||
      draftKeys.some((k) => !currentKeys.includes(k)));
  const moduleLockReason = MODULE_LOCKED_STATUSES[sub?.lifecycleStatus ?? ''] ?? null;
  const hasTiers = !!(sub?.userTierId && sub?.storageTierId);
  const cycleIsYearly = sub?.billingCycle === 'YEARLY';
  const cycleLabel = cycleIsYearly ? '/thn' : '/bln';

  // Katalog: nama + harga per modul (GET /api/super/pricing/catalog — hanya
  // baris ACTIVE). Modul paket tanpa baris harga = "Termasuk paket".
  const catalogByKey = useMemo(() => {
    const map = new Map<string, any>();
    const rows: any[] = Array.isArray(catalog?.modules) ? catalog.modules : [];
    for (const m of rows) {
      if (typeof m?.moduleKey === 'string') map.set(m.moduleKey, m);
    }
    return map;
  }, [catalog]);

  function modulePriceLabel(key: string): string {
    const row = catalogByKey.get(key);
    if (row) {
      const p = cyclePrice(row, cycleIsYearly);
      return typeof p === 'number' ? `${formatIDR(p)}${cycleLabel}` : 'Harga khusus';
    }
    if ((PAID_MODULE_KEYS as readonly string[]).includes(key)) return 'Harga tidak tersedia';
    return 'Termasuk paket';
  }

  // Harga tier saat ini dari snapshot (otoritatif untuk paket berjalan).
  const tierTotal = useMemo(() => {
    const snap = sub?.packageSnapshot ?? null;
    if (!snap) return null;
    const u = cyclePrice(snap.userTier, cycleIsYearly);
    const s = cyclePrice(snap.storageTier, cycleIsYearly);
    if (snap.userTier && u === null) return null;
    if (snap.storageTier && s === null) return null;
    return (u ?? 0) + (s ?? 0);
  }, [sub?.packageSnapshot, cycleIsYearly]);

  const totalForKeys = useCallback(
    (keys: string[]): number | null => {
      if (tierTotal === null || !catalog) return null;
      let total = tierTotal;
      for (const k of keys) {
        if ((PAID_MODULE_KEYS as readonly string[]).includes(k)) {
          const row = catalogByKey.get(k);
          if (!row) return null;
          const p = cyclePrice(row, cycleIsYearly);
          if (p === null) return null;
          total += p;
        }
        // Modul paket tanpa harga: +Rp 0.
      }
      return total;
    },
    [tierTotal, catalog, catalogByKey, cycleIsYearly],
  );
  const currentTotal = totalForKeys(currentKeys);
  const newTotal = totalForKeys(effectiveKeys);

  // Picker hanya menawarkan modul yang belum dimiliki: modul berbayar hanya
  // bila ada baris ACTIVE di katalog (yang diskontinu tidak bisa ditambah);
  // modul paket selalu bisa ditambah (tanpa baris harga). Berbasis
  // currentKeys (bukan draf) supaya modul yang baru dicentang tetap tampil
  // tercawang di picker sampai disimpan.
  const availableKeys = MANAGEABLE_MODULE_KEYS.filter((k) => {
    if (currentKeys.includes(k)) return false;
    if ((PAID_MODULE_KEYS as readonly string[]).includes(k)) return catalogByKey.has(k);
    return true;
  });

  function toggleDraftKey(key: string) {
    setDraftKeys((prev) => {
      const base = prev ?? currentKeys;
      return base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
    });
  }

  function moduleConfirmMessage(): string {
    const before = currentKeys.length
      ? currentKeys.map((k) => moduleLabel(k, catalogByKey)).join(', ')
      : 'tanpa modul';
    const after = effectiveKeys.length
      ? effectiveKeys.map((k) => moduleLabel(k, catalogByKey)).join(', ')
      : 'tanpa modul';
    const lines = [
      `Modul sebelum: ${before}`,
      `Modul sesudah: ${after}`,
      newTotal !== null
        ? `Total ${cycleIsYearly ? 'tahunan' : 'bulanan'} baru: ${formatIDR(newTotal)}${cycleLabel}${
            currentTotal !== null ? ` (sebelumnya ${formatIDR(currentTotal)}${cycleLabel})` : ''
          }`
        : 'Total baru: tidak dapat dihitung otomatis (ada harga khusus) — harga resmi mengikuti respons server.',
    ];
    if (effectiveKeys.length === 0) {
      lines.push('', 'PERHATIAN: semua modul akan dihapus — paket menjadi kosong.');
    }
    return lines.join('\n');
  }

  async function saveModules() {
    if (!selectedId || !sub || !modulesDirty) return;
    setBusy('modules');
    try {
      const r = await fetch(`/api/super/tenants/${selectedId}/subscription/change-package`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userTierId: sub.userTierId,
          storageTierId: sub.storageTierId,
          moduleKeys: effectiveKeys,
          billingCycle: sub.billingCycle,
          allowEmptyModules: true,
        }),
      });
      const j = await r.json().catch(() => null);
      if (!j?.success) throw new Error(j?.message || 'Gagal mengubah modul paket.');
      toast.success('Modul paket diubah.');
      if (j?.data?.packageSyncWarning) {
        toast.warning(`Sinkronisasi modul ke DB tenant gagal: ${j.data.packageSyncWarning}`);
      }
      setDraftKeys(null);
      setConfirmModules(false);
      await loadDetail(selectedId);
      await loadMonitoring();
    } catch (e: any) {
      toast.error(e.message || 'Gagal mengubah modul paket.');
    } finally {
      setBusy('');
    }
  }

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
          <div className="min-w-[240px] flex-1">
            <ListFilter kinds={filterKinds} onApply={applyListFilter} onRemove={(key) => applyListFilter(key, '')} onReset={resetListFilters} />
          </div>
          <span className="ml-auto text-[12.5px] text-muted">
            {filtered.length === 0
              ? 'Menampilkan 0 tenant'
              : `Menampilkan ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filtered.length)} dari ${filtered.length} tenant`}
          </span>
        </div>

        {loading ? (
          <p className="px-4 pb-4 text-[13.5px] text-muted">Memuat…</p>
        ) : error ? (
          <p className="px-4 pb-4 text-[13.5px] text-danger">{error}</p>
        ) : filtered.length === 0 ? (
          <p className="px-4 pb-4 text-[13.5px] text-muted">Tidak ada tenant yang cocok.</p>
        ) : (
          <table className="w-full min-w-[1150px] text-left text-[13px] table-cards">
            <thead>
              <tr className="border-y border-line text-muted">
                <th className="w-11 px-3 py-3 text-center font-medium">No</th>
                <th className="px-4 py-3 font-medium">Perusahaan</th>
                <th className="px-3 py-3 font-medium">Paket</th>
                <th className="px-3 py-3 font-medium">Harga/bln</th>
                <th className="px-3 py-3 font-medium">Berakhir</th>
                <th className="px-3 py-3 font-medium">Pembayaran</th>
                <th className="px-3 py-3 font-medium">Sisa tenggang</th>
                <th className="px-3 py-3 font-medium">Aksi otomatis terakhir</th>
                <th className="px-3 py-3 font-medium text-right sticky right-0 bg-white dark:bg-slate-900 z-10">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((it: any, idx: number) => {
                const lb = lifecycleBadge(it.lifecycleStatus ?? '');
                const ps = it.paymentStatus ?? {};
                const unpaid = ps.unpaidInvoice;
                const last = it.lastAutoAction;
                const pkg = it.packageSummary ?? {};
                const tierLine = [pkg.userTierName, pkg.storageTierName].filter(Boolean).join(' · ');
                const rowModuleKeys: string[] = Array.isArray(it.moduleKeys) ? it.moduleKeys : [];
                const hasPkg = !!(
                  pkg.userTierName ||
                  pkg.storageTierName ||
                  (pkg.moduleNames?.length ?? 0) > 0
                );
                return (
                  <tr
                    key={it.tenantId}
                    onClick={() => setSelectedId(it.tenantId)}
                    className={`cursor-pointer border-b border-line hover:bg-canvas ${
                      selectedId === it.tenantId ? 'bg-canvas' : ''
                    }`}
                  >
                    <td data-label="No" className="px-3 py-3 text-center text-muted">{(safePage - 1) * PAGE_SIZE + idx + 1}</td>
                    <td data-label="Perusahaan" className="px-4 py-3">
                      <span className="font-semibold text-ink">{it.companyName}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                        <code className="bg-canvas px-1 rounded">{it.tenantCode}</code>
                        <Badge tone={lb.tone}>{lb.label}</Badge>
                        {Array.isArray(it.pendingUnlocks) && it.pendingUnlocks.length > 0 && (
                          <Badge tone={it.pendingUnlocks.some((j: any) => j.status === 'FAILED') ? 'red' : 'amber'}>
                            {it.pendingUnlocks.some((j: any) => j.status === 'FAILED')
                              ? 'Modul gagal dibuka — perlu tindakan'
                              : 'Modul belum terbuka — retry otomatis'}
                          </Badge>
                        )}
                      </span>
                    </td>
                    <td data-label="Paket" className="px-3 py-3 text-ink">
                      {hasPkg ? (
                        <>
                          {tierLine || 'Paket'}
                          <span className="block text-[12px] text-muted">
                            {pkg.moduleNames?.length
                              ? pkg.moduleNames.join(', ')
                              : rowModuleKeys.length > 0
                                ? `${rowModuleKeys.length} modul aktif`
                                : 'Tanpa modul'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-muted">Tanpa paket</span>
                          <span className="block text-[12px] text-muted">
                            {rowModuleKeys.length > 0
                              ? `${rowModuleKeys.length} modul aktif`
                              : it.lifecycleStatus === 'AKTIF'
                                ? 'Paket lama — tanpa harga & periode'
                                : it.lifecycleStatus === 'TRIAL'
                                  ? 'Paket belum dipilih'
                                  : 'Belum ada paket'}
                          </span>
                        </>
                      )}
                    </td>
                    <td data-label="Harga/bln" className="px-3 py-3 text-ink">
                      {hasPkg ? (
                        typeof pkg.monthlyPrice === 'number' ? (
                          <>
                            {formatIDR(pkg.monthlyPrice)}
                            <span className="text-[12px] text-muted">/bln</span>
                          </>
                        ) : (
                          <>
                            Harga khusus
                            <span className="block text-[12px] text-muted">dinego dengan Master</span>
                          </>
                        )
                      ) : (
                        <>
                          Rp 0
                          <span className="block text-[12px] text-muted">belum diatur</span>
                        </>
                      )}
                    </td>
                    <td data-label="Berakhir" className="px-3 py-3 text-ink">
                      {it.dueAt ? (
                        fmtDate(it.dueAt)
                      ) : (
                        <>
                          —
                          <span className="block text-[12px] text-muted">tanpa periode</span>
                        </>
                      )}
                    </td>
                    <td data-label="Pembayaran" className="px-3 py-3 text-ink">
                      {ps.label ?? ps.status ?? '—'}
                      {unpaid && (
                        <span className="block text-[12px] text-muted">
                          {unpaid.number}
                          {unpaid.validUntil ? ` · berlaku s.d. ${fmtDateTime(unpaid.validUntil)}` : ''}
                        </span>
                      )}
                    </td>
                    <td data-label="Sisa tenggang" className="px-3 py-3">
                      {typeof it.graceDaysRemaining === 'number' ? (
                        <span className={it.lifecycleStatus === 'MENUNGGAK' ? 'font-semibold text-amber-600' : 'text-ink'}>
                          {it.graceDaysRemaining} hari
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td data-label="Aksi otomatis terakhir" className="px-3 py-3 text-ink">
                      {last ? (
                        <>
                          {autoActionLabel(last.action)}
                          <span className="block text-[12px] text-muted">
                            {last.detail ? `${last.detail} · ` : ''}
                            {fmtRelative(last.createdAt)}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">Belum ada aksi</span>
                      )}
                    </td>
                    <td data-label="Aksi" className="px-3 py-3 sticky right-0 bg-white dark:bg-slate-900">{rowActions(it)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-end gap-2 px-4 py-3 text-[12.5px] text-muted">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
              className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50"
            >
              ‹ Sebelumnya
            </button>
            <span>Halaman {safePage} dari {totalPages}</span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
              className="btn-ghost !py-1.5 text-[12.5px] disabled:opacity-50"
            >
              Berikutnya ›
            </button>
          </div>
        )}
      </Card>

      {/* Detail per tenant — tampil sebagai popup Modal */}
      <Modal
        wide
        open={!!selectedId}
        onClose={() => {
          // Selama dialog konfirmasi modul terbuka, Esc/klik backdrop/X
          // jangan ikut menutup detail di bawahnya.
          if (!confirmModules) closeDetail();
        }}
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
                    {sub?.packageSnapshot?.userTier ||
                    sub?.packageSnapshot?.storageTier ||
                    (sub?.packageSnapshot?.modules?.length ?? 0) > 0 ? (
                      `${sub.packageSnapshot.userTier?.name ?? '—'} · ${sub.packageSnapshot.storageTier?.name ?? '—'}${sub.packageSnapshot.modules?.length ? ` · ${sub.packageSnapshot.modules.map((m: any) => m.name).join(', ')}` : ''}`
                    ) : (
                      <span className="text-muted">Tanpa paket</span>
                    )}
                  </p>
                </div>
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Trial berakhir</p>
                  <p className="font-medium text-ink mt-0.5">{fmtDateTime(sub?.trialEndsAt)}</p>
                </div>
                <div className="rounded-btn border border-line bg-canvas p-3">
                  <p className="text-[12px] text-muted">Periode berakhir</p>
                  <p className="font-medium text-ink mt-0.5 flex items-center gap-2">
                    {sub?.currentPeriodEndsAt ? (
                      fmtDateTime(sub.currentPeriodEndsAt)
                    ) : (
                      <span className="text-muted">— tanpa periode</span>
                    )}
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

              {/* Modul Paket — kelola modul paket tenant; perubahan Master
                  berlaku langsung (tanpa invoice), via change-package. */}
              <div>
                <h3 className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-ink">
                  <Package className="h-4 w-4" />
                  Modul Paket
                  <span className="text-[12px] font-medium text-muted">
                    Siklus: {cycleIsYearly ? 'Tahunan' : 'Bulanan'}
                  </span>
                </h3>

                {moduleLockReason ? (
                  <p className="mt-2 rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                    {moduleLockReason}
                  </p>
                ) : !hasTiers ? (
                  <p className="mt-2 rounded-btn border border-line bg-canvas px-3 py-2 text-[13px] text-muted">
                    Tenant ini belum memiliki paket (tanpa tier pengguna/storage) — modul tidak
                    dapat diubah dari sini. Atur paket lewat Detail Tenant.
                  </p>
                ) : null}

                {/* Modul saat ini (draf: modul yang baru ditambah ikut tampil di sini) */}
                <div className="mt-2 divide-y divide-line rounded-btn border border-line">
                  {effectiveKeys.length === 0 ? (
                    <p className="px-3 py-2.5 text-[13px] text-muted">Belum ada modul paket.</p>
                  ) : (
                    effectiveKeys.map((k) => (
                      <div key={k} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="text-[13.5px] font-medium text-ink">
                          {moduleLabel(k, catalogByKey)}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="text-[12.5px] text-muted">{modulePriceLabel(k)}</span>
                          <button
                            type="button"
                            disabled={!!moduleLockReason || !hasTiers || busy === 'modules'}
                            onClick={() => toggleDraftKey(k)}
                            className="inline-flex items-center gap-1 rounded-btn border border-line px-2 py-1 text-[12px] font-medium text-danger hover:bg-canvas disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Hapus
                          </button>
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {/* Tambah modul */}
                {!moduleLockReason && hasTiers && (
                  <div className="mt-3">
                    <p className="text-[12px] font-semibold text-muted">Tambah modul</p>
                    {catalogLoading ? (
                      <p className="mt-1 text-[13px] text-muted">Memuat katalog…</p>
                    ) : catalogError ? (
                      <p className="mt-1 text-[13px] text-danger">
                        Katalog gagal dimuat: {catalogError} Penambahan modul tidak tersedia —
                        penghapusan tetap bisa disimpan.
                      </p>
                    ) : availableKeys.length === 0 ? (
                      <p className="mt-1 text-[13px] text-muted">Semua modul paket sudah dimiliki.</p>
                    ) : (
                      <div className="mt-1 grid sm:grid-cols-2 gap-2">
                        {availableKeys.map((k) => (
                          <label
                            key={k}
                            className="flex cursor-pointer items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13px] text-ink hover:bg-canvas"
                          >
                            <input
                              type="checkbox"
                              checked={effectiveKeys.includes(k)}
                              onChange={() => toggleDraftKey(k)}
                            />
                            <span className="min-w-0 flex-1 font-medium">{moduleLabel(k, catalogByKey)}</span>
                            <span className="shrink-0 text-[12px] text-muted">{modulePriceLabel(k)}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Ringkasan total + simpan */}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <p className="text-[13.5px] text-ink">
                    Total baru:{' '}
                    {!catalog && !catalogError ? (
                      <span className="text-muted">memuat katalog…</span>
                    ) : newTotal !== null ? (
                      <span className="font-semibold">
                        {formatIDR(newTotal)}
                        {cycleLabel}
                      </span>
                    ) : (
                      <span className="text-muted">tidak dapat dihitung otomatis (ada harga khusus)</span>
                    )}
                    {currentTotal !== null && newTotal !== null && (
                      <span className="text-muted">
                        {' '}
                        (sebelumnya {formatIDR(currentTotal)}
                        {cycleLabel})
                      </span>
                    )}
                  </p>
                  <button
                    type="button"
                    disabled={!modulesDirty || !!moduleLockReason || !hasTiers || busy === 'modules'}
                    onClick={() => setConfirmModules(true)}
                    className="inline-flex items-center gap-1.5 rounded-btn bg-brand px-4 py-2 text-[13.5px] font-semibold text-white disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    {busy === 'modules' ? 'Menyimpan…' : 'Simpan perubahan modul'}
                  </button>
                  {modulesDirty && (
                    <button
                      type="button"
                      onClick={() => setDraftKeys(null)}
                      className="rounded-btn border border-line px-3 py-2 text-[13.5px] text-ink"
                    >
                      Batalkan perubahan
                    </button>
                  )}
                </div>
                {modulesDirty && (
                  <p className="mt-1 text-[12.5px] text-muted">
                    Perubahan belum tersimpan — klik “Simpan perubahan modul” untuk menerapkannya
                    langsung (tanpa invoice).
                  </p>
                )}
              </div>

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
                    <table className="w-full min-w-[640px] text-left text-[13px] table-cards">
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
                            <td data-label="No" className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td data-label="Nomor" className="px-3 py-2 font-medium text-ink">{inv.number}</td>
                            <td data-label="Periode" className="px-3 py-2 text-ink">
                              {fmtDate(inv.periodStart)} – {fmtDate(inv.periodEnd)}
                            </td>
                            <td data-label="Total transfer" className="px-3 py-2 text-ink">
                              {formatIDR(invoiceTotal(inv))}
                              <span className="block text-[12px] text-muted">
                                Dasar {formatIDR(inv.baseAmount ?? 0)} + PPN{' '}
                                {formatIDR(inv.ppnAmount ?? 0)} + kode {inv.uniqueCode ?? '—'}
                              </span>
                            </td>
                            <td data-label="Status" className="px-3 py-2">
                              <Badge tone={INVOICE_STATUS_TONE[inv.status] ?? 'gray'}>{inv.status}</Badge>
                            </td>
                            <td data-label="Berlaku s.d." className="px-3 py-2 text-ink">{fmtDateTime(inv.validUntil)}</td>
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
                    <table className="w-full min-w-[640px] text-left text-[13px] table-cards">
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
                            <td data-label="No" className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td data-label="Waktu" className="px-3 py-2 text-ink">{fmtDateTime(a.createdAt)}</td>
                            <td data-label="Aksi" className="px-3 py-2 font-medium text-ink">{autoActionLabel(a.action)}</td>
                            <td data-label="Aktor" className="px-3 py-2 text-ink">{a.actorType ?? '—'}</td>
                            <td data-label="Detail / alasan" className="px-3 py-2 text-ink">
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
                    <table className="w-full min-w-[560px] text-left text-[13px] table-cards">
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
                            <td data-label="No" className="px-3 py-2 text-center text-muted">{idx + 1}</td>
                            <td data-label="Waktu" className="px-3 py-2 text-ink">{fmtDateTime(h.createdAt)}</td>
                            <td data-label="Dari → Ke" className="px-3 py-2">
                              <span className="inline-flex items-center gap-1.5">
                                <Badge tone={lifecycleBadge(h.fromStatus).tone}>{lifecycleBadge(h.fromStatus).label}</Badge>
                                <span className="text-muted">→</span>
                                <Badge tone={lifecycleBadge(h.toStatus).tone}>{lifecycleBadge(h.toStatus).label}</Badge>
                              </span>
                            </td>
                            <td data-label="Alasan" className="px-3 py-2 text-ink">{h.reason ?? '—'}</td>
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

      {/* Konfirmasi simpan modul — sibling Modal detail (bukan bersarang),
          supaya overlay-nya selalu di atas dan Esc tidak menutup keduanya. */}
      <ConfirmDialog
        open={confirmModules}
        onClose={() => setConfirmModules(false)}
        onConfirm={saveModules}
        title="Simpan perubahan modul?"
        message={moduleConfirmMessage()}
        confirmLabel="Ya, simpan modul"
        loading={busy === 'modules'}
      />
    </div>
  );
}
