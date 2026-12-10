'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bot,
  LayoutGrid,
  Network,
  Pencil,
  Plus,
  Power,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { OrgChart } from '@/components/kantor/OrgChart';
import { descendantIds } from '@/lib/kantor/org-tree';

/** Mode tampilan /kantor/agents — disimpan per-pengguna di localStorage. */
type AgentsViewMode = 'card' | 'tree';
const VIEW_MODE_KEY = 'woork-agents-view-mode';

function readViewMode(): AgentsViewMode {
  if (typeof window === 'undefined') return 'card';
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === 'tree' ? 'tree' : 'card';
  } catch {
    return 'card';
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const j = (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    message?: string;
  } | null;
  if (!res.ok || !j?.success) {
    const err = new Error(j?.message ?? 'Gagal memuat data.') as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return j.data as T;
}

interface AgentListItem {
  id: string;
  name: string;
  role: string;
  avatarColor: string | null;
  currentStatus: string;
  isEnabled: boolean;
  description: string | null;
  isBuiltin: boolean;
  // Fase 1 hierarki (API sudah mengembalikan; UI Fase 2/3 yang memakai).
  reportsToId?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
}

interface DepartmentOption {
  id: string;
  name: string;
}

interface AgentDetail extends AgentListItem {
  skills: string[];
  tools: string[];
  systemInstructions: string;
}

/** 7 tool nyata (lib/agents/tools.ts) — API memvalidasi kunci ini di server. */
const TOOL_OPTIONS: Array<{ key: string; name: string; description: string }> = [
  { key: 'laporan_kinerja', name: 'Laporan kinerja', description: 'Metrik operasional nyata: percakapan, pesan, pelanggan, kampanye.' },
  { key: 'rekap_keuangan', name: 'Rekap Tagihan WOORK', description: 'Rekap invoice langganan modul per bulan (bukan laporan kas).' },
  { key: 'rekap_pelanggan', name: 'Rekap pelanggan', description: 'Komposisi pelanggan per tahap dan skor dari CRM.' },
  { key: 'status_kampanye', name: 'Status kampanye', description: 'Kampanye broadcast dan progres pengirimannya.' },
  { key: 'daftar_tugas', name: 'Daftar tugas agent', description: 'Lihat tugas-tugas agent virtual berdasar status.' },
  { key: 'delegasi_tugas', name: 'Delegasi tugas', description: 'Buatkan subtask untuk agent lain (maksimal kedalaman 2).' },
  { key: 'status_sistem', name: 'Status sistem', description: 'Kesehatan nyata: database, sesi WhatsApp, uptime, memori.' },
];

const COLOR_OPTIONS = ['#007AFD', '#15803D', '#B45309', '#B03A2E', '#6D4AC2', '#0E7490', '#BE185D', '#4D7C0F'];

function instructionTemplate(name: string, role: string): string {
  const who = name || '[Nama agent]';
  const what = role || '[peran agent]';
  return (
    `Kamu ${who}, ${what} Woork.id.\n` +
    `MANDAT: [tulis tanggung jawab utama agent ini — apa yang ia kerjakan dan untuk siapa].\n` +
    `CARA KERJA (ikuti berurutan):\n` +
    `1) Pahami perintah — apa hasil akhir yang diharapkan pengguna.\n` +
    `2) Tentukan data yang dibutuhkan dan tool yang paling cocok.\n` +
    `3) Jalankan tool dan periksa hasilnya — bila ada data yang hilang atau bertentangan, sebutkan terus terang.\n` +
    `4) Susun laporan sesuai standar di bawah.\n` +
    `STANDAR LAPORAN:\n` +
    `- Ringkasan eksekutif singkat di awal.\n` +
    `- Angka kunci dalam tabel, lengkap dengan konteksnya.\n` +
    `- Analisis: apa yang berjalan baik, apa yang bermasalah, penyebabnya.\n` +
    `- Rekomendasi dengan pemilik dan langkah berikutnya yang konkret.\n` +
    `ATURAN KERAS: Jangan mengarang angka, nama, atau tanggal — angka hanya dari data tool. ` +
    `Bila data kosong, katakan terus terang. Bila perintah di luar kewenanganmu, jelaskan dan eskalasikan.`
  );
}

interface FormState {
  name: string;
  role: string;
  description: string;
  avatarColor: string;
  skillsText: string;
  tools: string[];
  systemInstructions: string;
  isEnabled: boolean;
  /** Fase 3: atasan langsung (null = tanpa atasan / root). */
  reportsToId: string | null;
  /** Fase 3: divisi (null = tanpa divisi). */
  departmentId: string | null;
}

const EMPTY_FORM: FormState = {
  name: '',
  role: '',
  description: '',
  avatarColor: '#007AFD',
  skillsText: '',
  tools: [],
  systemInstructions: '',
  isEnabled: true,
  reportsToId: null,
  departmentId: null,
};

function detailToForm(a: AgentDetail): FormState {
  return {
    name: a.name,
    role: a.role,
    description: a.description ?? '',
    avatarColor: a.avatarColor ?? '#007AFD',
    skillsText: a.skills.join(', '),
    tools: a.tools,
    systemInstructions: a.systemInstructions,
    isEnabled: a.isEnabled,
    reportsToId: a.reportsToId ?? null,
    departmentId: a.departmentId ?? null,
  };
}

export function AgentManager() {
  const [agents, setAgents] = useState<AgentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AgentDetail | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Fase 2: mode tampilan Kartu/Struktur, per-pengguna di localStorage.
  const [viewMode, setViewMode] = useState<AgentsViewMode>(readViewMode);
  // Fase 3: daftar divisi untuk dropdown "Divisi" di form (endpoint yang
  // sudah ada; OWNER/ADMIN kantor punya DEPARTMENTS_VIEW).
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);

  const changeViewMode = (mode: AgentsViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // localStorage tidak tersedia — mode tetap berlaku untuk sesi ini.
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await fetchJson<{ agents: AgentListItem[] }>('/api/kantor/agents');
      setAgents(d.agents ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat daftar agent.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Divisi gagal dimuat (mis. permission) bukan fatal: dropdown tetap
    // tampil dengan opsi "Tanpa divisi" + divisi agent yang sedang diedit.
    fetchJson<DepartmentOption[]>('/api/admin/departments')
      .then((d) => setDepartments(Array.isArray(d) ? d : []))
      .catch(() => setDepartments([]));
  }, [load]);

  /**
   * Fase 3 — pilihan atasan di form: semua agent lain di kantor ini,
   * KECUALI keturunannya sendiri (validasi siklus di client; server tetap
   * penegak terakhir). Saat tambah agent baru, semua agent bisa dipilih.
   */
  const managerOptions = useMemo(() => {
    const blocked = editing ? descendantIds(agents, editing.id) : new Set<string>();
    return agents
      .filter((a) => a.id !== editing?.id && !blocked.has(a.id))
      .sort((x, y) => x.name.localeCompare(y.name, 'id'));
  }, [agents, editing]);

  /** Divisi yang ditampilkan di dropdown: daftar API + divisi agent yang
   *  sedang diedit bila tidak ada di daftar (mis. daftar gagal dimuat). */
  const departmentOptions = useMemo(() => {
    const list = [...departments];
    const cur = editing?.departmentId;
    if (cur && !list.some((d) => d.id === cur)) {
      list.push({ id: cur, name: editing.departmentName ?? 'Divisi saat ini' });
    }
    return list.sort((x, y) => x.name.localeCompare(y.name, 'id'));
  }, [departments, editing]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setNotice(null);
    setFormOpen(true);
  };

  const openEdit = async (item: AgentListItem) => {
    setNotice(null);
    try {
      const d = await fetchJson<{ agent: AgentDetail }>(`/api/kantor/agents/${item.id}`);
      setEditing(d.agent);
      setForm(detailToForm(d.agent));
      setFormOpen(true);
    } catch (e) {
      setNotice({ type: 'err', text: e instanceof Error ? e.message : 'Gagal memuat agent.' });
    }
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    setForm(EMPTY_FORM);
  };

  const toggleTool = (key: string) => {
    setForm((f) => ({
      ...f,
      tools: f.tools.includes(key) ? f.tools.filter((t) => t !== key) : [...f.tools, key],
    }));
  };

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        name: form.name.trim(),
        role: form.role.trim(),
        description: form.description.trim(),
        avatarColor: form.avatarColor,
        skills: form.skillsText.split(',').map((s) => s.trim()).filter(Boolean),
        tools: form.tools,
        systemInstructions: form.systemInstructions,
        isEnabled: form.isEnabled,
        // Fase 3: atasan + divisi (server memvalidasi se-org + anti-siklus;
        // ubah divisi ikut menyinkronkan AgentWorkstationAssignment).
        reportsToId: form.reportsToId,
        departmentId: form.departmentId,
      };
      if (editing) {
        await fetchJson(`/api/kantor/agents/${editing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        setNotice({ type: 'ok', text: `Agent "${payload.name}" berhasil diubah.` });
      } else {
        await fetchJson('/api/kantor/agents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        setNotice({ type: 'ok', text: `Agent "${payload.name}" berhasil ditambahkan.` });
      }
      closeForm();
      await load();
    } catch (e) {
      setNotice({ type: 'err', text: e instanceof Error ? e.message : 'Gagal menyimpan agent.' });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Fase 3 — ubah atasan dari chart (drag & drop): optimistic update,
   * satu PATCH; bila server menolak (mis. siklus yang lolos validasi
   * client), tampilan dikembalikan ke keadaan sebelum drag + pesan error.
   * Mengubah atasan saja TIDAK mengubah apa pun di 3D (keputusan Fase 1).
   */
  const changeManager = async (agentId: string, reportsToId: string | null) => {
    const snapshot = agents;
    const target = agents.find((a) => a.id === agentId);
    const targetName = reportsToId
      ? agents.find((a) => a.id === reportsToId)?.name ?? 'atasan baru'
      : null;
    setAgents((prev) =>
      prev.map((a) => (a.id === agentId ? { ...a, reportsToId } : a))
    );
    setNotice(null);
    try {
      const d = await fetchJson<{ agent: AgentListItem }>(`/api/kantor/agents/${agentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportsToId }),
      });
      // Pakai agent hasil PATCH (tanpa load ulang supaya chart tidak berkedip).
      setAgents((prev) => prev.map((a) => (a.id === agentId ? { ...a, ...d.agent } : a)));
      setNotice({
        type: 'ok',
        text: target
          ? reportsToId
            ? `Atasan "${target.name}" diubah ke ${targetName}.`
            : `Atasan "${target.name}" dilepas — kini tanpa atasan (root).`
          : 'Atasan diubah.',
      });
    } catch (e) {
      setAgents(snapshot);
      setNotice({
        type: 'err',
        text: e instanceof Error ? e.message : 'Gagal mengubah atasan.',
      });
    }
  };

  const toggleEnabled = async (item: AgentListItem) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      await fetchJson(`/api/kantor/agents/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: !item.isEnabled }),
      });
      setNotice({
        type: 'ok',
        text: item.isEnabled
          ? `Agent "${item.name}" dinonaktifkan — tidak muncul lagi di dropdown dan scene 3D.`
          : `Agent "${item.name}" diaktifkan kembali.`,
      });
      await load();
    } catch (e) {
      setNotice({ type: 'err', text: e instanceof Error ? e.message : 'Gagal mengubah status agent.' });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (item: AgentListItem) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      await fetchJson(`/api/kantor/agents/${item.id}`, { method: 'DELETE' });
      setNotice({ type: 'ok', text: `Agent "${item.name}" dihapus.` });
      setConfirmDeleteId(null);
      await load();
    } catch (e) {
      setNotice({ type: 'err', text: e instanceof Error ? e.message : 'Gagal menghapus agent.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/kantor"
          className="inline-flex items-center gap-1.5 rounded-lg border bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" />
          Kantor Virtual
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-ink">Kelola Agent</h1>
        </div>
        <div className="inline-flex rounded-lg border bg-white p-0.5 dark:bg-slate-900" role="group" aria-label="Mode tampilan">
          <button
            type="button"
            onClick={() => changeViewMode('card')}
            aria-pressed={viewMode === 'card'}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
              viewMode === 'card' ? 'bg-brand text-white' : 'text-muted hover:text-ink'
            )}
          >
            <LayoutGrid className="h-4 w-4" />
            Kartu
          </button>
          <button
            type="button"
            onClick={() => changeViewMode('tree')}
            aria-pressed={viewMode === 'tree'}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
              viewMode === 'tree' ? 'bg-brand text-white' : 'text-muted hover:text-ink'
            )}
          >
            <Network className="h-4 w-4" />
            Struktur
          </button>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          Tambah Agent
        </button>
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-sm',
            notice.type === 'ok'
              ? 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
          )}
        >
          {notice.text}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted">Memuat daftar agent…</p>
      ) : error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : agents.length === 0 ? (
        <div className="rounded-lg border bg-white dark:bg-slate-900 p-6 text-center">
          <Bot className="mx-auto mb-2 h-8 w-8 text-muted" />
          <p className="text-sm text-muted">Belum ada agent di kantor ini.</p>
        </div>
      ) : viewMode === 'tree' ? (
        <>
          <OrgChart
            agents={agents}
            onSelect={(a) => void openEdit(a)}
            onChangeManager={(id, reportsToId) => changeManager(id, reportsToId)}
            onRequestDelete={(a) => {
              setNotice(null);
              setConfirmDeleteId(a.id);
            }}
            onError={(text) => setNotice({ type: 'err', text })}
          />
          {!agents.find((a) => a.id === confirmDeleteId)?.isBuiltin &&
            confirmDeleteId && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                <span>
                  Hapus agent &ldquo;
                  {agents.find((a) => a.id === confirmDeleteId)?.name}&rdquo;? Agent yang sudah
                  punya riwayat tugas tidak bisa dihapus.
                </span>
                <button
                  type="button"
                  disabled={busyId === confirmDeleteId}
                  onClick={() => {
                    const item = agents.find((a) => a.id === confirmDeleteId);
                    if (item) void remove(item);
                  }}
                  className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  Ya, hapus
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="rounded-lg border border-red-300 px-2.5 py-1.5 text-xs font-medium text-red-800 dark:border-red-800 dark:text-red-200"
                >
                  Batal
                </button>
              </div>
            )}
        </>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {agents.map((a) => (
            <article
              key={a.id}
              className={cn(
                'rounded-lg border bg-white dark:bg-slate-900 p-4',
                !a.isEnabled && 'opacity-60'
              )}
            >
              <div className="flex items-start gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-semibold text-white"
                  style={{ backgroundColor: a.avatarColor ?? '#007AFD' }}
                >
                  {a.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-ink">{a.name}</h2>
                    {a.isBuiltin && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-muted dark:bg-slate-800">
                        Bawaan
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium',
                        a.isEnabled
                          ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200'
                          : 'bg-slate-100 text-muted dark:bg-slate-800'
                      )}
                    >
                      {a.isEnabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <p className="truncate text-sm font-medium text-brand">{a.role}</p>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">{a.description || '—'}</p>
                  <p className="mt-1 text-xs text-muted">
                    Status: {a.currentStatus === 'IDLE' ? 'Menganggur' : a.currentStatus}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <ActionMenu
                  label="Menu aksi agent"
                  items={[
                    {
                      label: 'Ubah',
                      icon: Pencil,
                      onClick: () => void openEdit(a),
                    },
                    {
                      label: a.isEnabled ? 'Nonaktifkan' : 'Aktifkan',
                      icon: Power,
                      disabled: busyId === a.id,
                      onClick: () => void toggleEnabled(a),
                    },
                    { divider: true },
                    {
                      label: 'Hapus',
                      icon: Trash2,
                      danger: true,
                      hidden: a.isBuiltin,
                      onClick: () => setConfirmDeleteId(a.id),
                    },
                  ]}
                />
                {!a.isBuiltin && confirmDeleteId === a.id && (
                  <span className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() => void remove(a)}
                      className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      Ya, hapus
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-lg border px-2.5 py-1.5 text-xs font-medium text-ink"
                    >
                      Batal
                    </button>
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <p className="text-xs text-muted">
        Agent bawaan (Aria, Bima, Citra, Dian, Eko) tidak bisa dihapus — hanya bisa dinonaktifkan.
        Agent yang sudah punya riwayat tugas juga tidak bisa dihapus, nonaktifkan saja.
        Perubahan konfigurasi langsung berlaku untuk perintah berikutnya.
      </p>

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4">
          <div className="my-8 w-full max-w-2xl rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-ink">
                {editing ? `Ubah Agent — ${editing.name}` : 'Tambah Agent Baru'}
              </h2>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Tutup"
                className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-100 hover:text-ink dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-col gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-ink">
                    Nama agent <span className="text-red-600">*</span>
                  </span>
                  <input
                    type="text"
                    value={form.name}
                    disabled={!!editing?.isBuiltin}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="mis. Rani"
                    className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand disabled:opacity-60 dark:bg-slate-900"
                  />
                  {editing?.isBuiltin && (
                    <span className="text-xs text-muted">Nama agent bawaan tidak bisa diubah.</span>
                  )}
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-ink">
                    Peran / tugasnya sebagai apa <span className="text-red-600">*</span>
                  </span>
                  <input
                    type="text"
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                    placeholder="mis. Manajer Pemasaran virtual"
                    className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand dark:bg-slate-900"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink">Deskripsi singkat (tampil di dropdown)</span>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="mis. Strategi pemasaran, konten, dan analisis kampanye."
                  className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand dark:bg-slate-900"
                />
              </label>

              {/* Fase 3: atasan + divisi. Dropdown atasan adalah jalur utama
                  yang pasti jalan di HP (drag & drop chart tidak jalan di
                  layar sentuh); keturunan sendiri tidak ditawarkan supaya
                  siklus dicegah sebelum PATCH (server tetap penegak).
                  Mengubah atasan saja TIDAK mengubah apa pun di 3D — hanya
                  divisi yang memindahkan meja. */}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-ink">Atasan</span>
                  <select
                    value={form.reportsToId ?? ''}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, reportsToId: e.target.value || null }))
                    }
                    className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand dark:bg-slate-900"
                  >
                    <option value="">Tanpa atasan (root)</option>
                    {managerOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} — {a.role}
                      </option>
                    ))}
                  </select>
                  {editing && managerOptions.length !== agents.length - 1 && (
                    <span className="text-xs text-muted">
                      Bawahan agent ini tidak ditawarkan sebagai atasan (mencegah siklus).
                    </span>
                  )}
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-ink">Divisi</span>
                  <select
                    value={form.departmentId ?? ''}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, departmentId: e.target.value || null }))
                    }
                    className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand dark:bg-slate-900"
                  >
                    <option value="">Tanpa divisi</option>
                    {departmentOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-muted">
                    Divisi menentukan penempatan meja di kantor virtual.
                  </span>
                </label>
              </div>

              <div className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink">Warna avatar</span>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_OPTIONS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Warna ${c}`}
                      onClick={() => setForm((f) => ({ ...f, avatarColor: c }))}
                      className={cn(
                        'h-8 w-8 rounded-full border-2 transition-transform hover:scale-110',
                        form.avatarColor === c ? 'border-ink' : 'border-transparent'
                      )}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={form.avatarColor}
                    onChange={(e) => setForm((f) => ({ ...f, avatarColor: e.target.value }))}
                    className="h-8 w-10 cursor-pointer rounded border bg-white dark:bg-slate-900"
                    aria-label="Warna custom"
                  />
                </div>
              </div>

              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink">Skills (pisahkan dengan koma)</span>
                <input
                  type="text"
                  value={form.skillsText}
                  onChange={(e) => setForm((f) => ({ ...f, skillsText: e.target.value }))}
                  placeholder="mis. Strategi konten, Analisis kampanye, Copywriting"
                  className="rounded-lg border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand dark:bg-slate-900"
                />
              </label>

              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="font-medium text-ink">Tool yang boleh dipakai</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {TOOL_OPTIONS.map((t) => (
                    <label
                      key={t.key}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-lg border p-2.5',
                        form.tools.includes(t.key) ? 'border-brand bg-brand/5' : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={form.tools.includes(t.key)}
                        onChange={() => toggleTool(t.key)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block font-medium text-ink">{t.name}</span>
                        <span className="block text-xs text-muted">{t.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="flex flex-col gap-1 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-ink">Instruksi sistem (konfigurasi detail agent)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        systemInstructions: instructionTemplate(f.name, f.role),
                      }))
                    }
                    className="rounded-lg border px-2 py-1 text-xs font-medium text-brand transition-colors hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Isi template
                  </button>
                </div>
                <textarea
                  value={form.systemInstructions}
                  onChange={(e) => setForm((f) => ({ ...f, systemInstructions: e.target.value }))}
                  rows={12}
                  placeholder="Tulis mandat, cara kerja langkah-demi-langkah, standar laporan, dan aturan keras agent ini — atau klik 'Isi template'."
                  className="rounded-lg border bg-white px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none focus:border-brand dark:bg-slate-900"
                />
                <span className="text-xs text-muted">
                  Instruksi ini dipakai AI saat memilih tool dan saat menyusun laporan. Kosongkan bila agent hanya perlu mengikuti perilaku standar.
                </span>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={form.isEnabled}
                  onChange={(e) => setForm((f) => ({ ...f, isEnabled: e.target.checked }))}
                />
                Agent aktif (muncul di dropdown perintah dan scene 3D)
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeForm}
                  className="rounded-lg border px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving || !form.name.trim() || !form.role.trim()}
                  className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? 'Menyimpan…' : editing ? 'Simpan Perubahan' : 'Tambah Agent'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
