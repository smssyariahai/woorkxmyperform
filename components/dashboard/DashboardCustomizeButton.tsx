'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LayoutDashboard,
  MoveVertical,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Modal } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import {
  BUILTIN_PRESETS,
  DASHBOARD_REORDER_EVENT,
  DASHBOARD_SECTION_LABELS,
  MAX_CUSTOM_PRESETS,
  customPresetRef,
  defaultLayout,
  findMatchingPreset,
  type CustomDashboardPreset,
  type DashboardSectionState,
} from '@/lib/dashboard-presets';

/**
 * Tombol "Kustomisasi Dashboard v2" di baris header /dashboard + panel modal.
 *
 * Fase 1: daftar PRESET BAWAN (5) — klik = langsung terapkan + simpan
 * (satu PUT /api/user/dashboard-layout), preset aktif bertanda centang ✓,
 * halaman di-refresh supaya urutan seksi berubah.
 *
 * Fase 2:
 * - "Mode Atur Posisi" AKTIF — klik menutup modal dan mengaktifkan mode
 *   susun di halaman /dashboard (event DASHBOARD_REORDER_EVENT).
 * - "Susun Seksi": daftar 6 seksi dengan toggle tampil/sembunyi + tombol ↑↓
 *   (berfungsi di HP — tanpa drag). Perubahan HANYA tersimpan saat tombol
 *   "Simpan" diklik; "Batal"/tutup tanpa simpan = buang perubahan (pola
 *   SidebarFavoritesModal: state di-reset tiap kali modal dibuka).
 * - Menerapkan preset bawaan tetap langsung simpan seperti Fase 1, dan
 *   daftar seksi ikut diperbarui mengikuti preset itu.
 * - KEPUTUSAN presetId saat edit manual: begitu user mengubah daftar seksi
 *   secara manual, preset aktif menjadi "kustom" (presetId 'custom' saat
 *   disimpan) — KECUALI susunan hasil edit sama persis dengan salah satu
 *   preset bawaan, maka preset bawaan itu yang tersimpan (findMatchingPreset).
 *
 * Fase 3 — PRESET KUSTOM SAYA (per pengguna per kantor, maks 10):
 * - "Simpan layout saat ini sebagai preset": menyimpan DRAFT "Susun Seksi"
 *   yang sedang diedit (bukan hanya layout tersimpan) dengan nama dari
 *   input inline. Nama kosong/duplikat (case-insensitive) ditolak dengan
 *   pesan; layout yang sama persis dengan preset bawaan TETAP boleh
 *   disimpan sebagai kustom (user menamainya sendiri). Membuat preset
 *   TIDAK mengubah layout aktif — klik presetnya untuk menerapkan.
 * - Daftar bernomor: klik = terapkan (PUT layout { presetId:
 *   'kustom:<id>' }), centang ✓ pada yang aktif, seperti preset bawaan.
 * - Menu ⋮ per baris (ActionMenu): Ubah nama (input inline) dan Hapus
 *   (confirm() dulu). Hapus preset yang sedang aktif: layout aktif
 *   dipertahankan sebagai layout kustom biasa (presetId 'custom',
 *   sections sama) — bukan ikut terhapus.
 * - Bila preset kustom aktif dihapus dari tempat lain, pembacaan layout
 *   jatuh kembali ke Seimbang (fallback server, lib/dashboard-customization).
 */
export function DashboardCustomizeButton() {
  const [open, setOpen] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedSections, setSavedSections] = useState<DashboardSectionState[]>([]);
  const [draft, setDraft] = useState<DashboardSectionState[]>([]);
  const [customPresets, setCustomPresets] = useState<CustomDashboardPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState('');
  const [busyPresetId, setBusyPresetId] = useState<string | null>(null);
  const router = useRouter();

  const dirty =
    draft.length > 0 && JSON.stringify(draft) !== JSON.stringify(savedSections);

  /** Nama preset kustom yang sedang aktif (bila ada). */
  const activeCustomPreset = activePreset
    ? customPresets.find((p) => customPresetRef(p.id) === activePreset) ?? null
    : null;

  async function openModal() {
    setOpen(true);
    setPresetError(null);
    setRenamingId(null);
    setNewPresetName('');
    // Muat layout tersimpan saat modal dibuka (NULL = Seimbang).
    try {
      const r = await fetch('/api/user/dashboard-layout');
      const j = await r.json().catch(() => null);
      const layout = j?.success && j.data.layout ? j.data.layout : defaultLayout();
      setActivePreset(layout.presetId ?? 'seimbang');
      setSavedSections(layout.sections);
      setDraft(layout.sections);
    } catch {
      setActivePreset('seimbang');
      setSavedSections(defaultLayout().sections);
      setDraft(defaultLayout().sections);
    }
    // Muat preset kustom (gagal dimuat = daftar kosong, modal tetap jalan).
    try {
      const r = await fetch('/api/user/dashboard-presets');
      const j = await r.json().catch(() => null);
      setCustomPresets(j?.success && Array.isArray(j.data.presets) ? j.data.presets : []);
    } catch {
      setCustomPresets([]);
    }
  }

  function closeModal() {
    setOpen(false);
  }

  /** Masuk Mode Atur Posisi di halaman: tutup modal, aktifkan mode susun. */
  function enterReorderMode() {
    setOpen(false);
    window.dispatchEvent(new CustomEvent(DASHBOARD_REORDER_EVENT));
  }

  function presetLabel(presetId: string): string {
    return (
      BUILTIN_PRESETS.find((p) => p.id === presetId)?.label ??
      customPresets.find((p) => customPresetRef(p.id) === presetId)?.name ??
      presetId
    );
  }

  async function applyPreset(presetId: string) {
    if (applying || saving) return;
    setApplying(presetId);
    try {
      const r = await fetch('/api/user/dashboard-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menerapkan preset.');
      setActivePreset(presetId);
      setSavedSections(j.data.layout.sections);
      setDraft(j.data.layout.sections);
      toast.success(`Preset "${presetLabel(presetId)}" diterapkan.`);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menerapkan preset.');
    } finally {
      setApplying(null);
    }
  }

  /** Edit manual daftar seksi → preset aktif jadi 'custom' (kecuali susunan
   *  hasil edit sama persis dengan preset bawaan). */
  function updateDraft(next: DashboardSectionState[]) {
    setDraft(next);
    setActivePreset(findMatchingPreset(next) ?? 'custom');
  }

  function toggleSection(id: string) {
    updateDraft(draft.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)));
  }

  function moveSection(id: string, dir: -1 | 1) {
    const idx = draft.findIndex((s) => s.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= draft.length) return;
    const next = [...draft];
    [next[idx], next[target]] = [next[target], next[idx]];
    updateDraft(next);
  }

  function resetDefault() {
    updateDraft(defaultLayout().sections);
  }

  async function saveDraft() {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const matched = findMatchingPreset(draft);
      const body = matched ? { presetId: matched } : { sections: draft };
      const r = await fetch('/api/user/dashboard-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menyimpan susunan seksi.');
      setActivePreset(j.data.layout.presetId ?? 'custom');
      setSavedSections(j.data.layout.sections);
      setDraft(j.data.layout.sections);
      toast.success('Susunan seksi disimpan.');
      setOpen(false);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menyimpan susunan seksi.');
    } finally {
      setSaving(false);
    }
  }

  /** Simpan DRAFT "Susun Seksi" yang sedang diedit sebagai preset kustom
   *  baru. Membuat preset tidak mengubah layout aktif. */
  async function saveAsCustomPreset() {
    if (savingPreset) return;
    const name = newPresetName.trim();
    if (!name) {
      setPresetError('Nama preset tidak boleh kosong.');
      return;
    }
    if (customPresets.some((p) => p.name.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID'))) {
      setPresetError(`Preset bernama "${name}" sudah ada. Pakai nama lain.`);
      return;
    }
    setSavingPreset(true);
    setPresetError(null);
    try {
      const r = await fetch('/api/user/dashboard-presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, sections: draft }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menyimpan preset.');
      setCustomPresets((prev) => [...prev, j.data.preset]);
      setNewPresetName('');
      toast.success(`Preset "${j.data.preset.name}" disimpan. Klik presetnya untuk menerapkan.`);
    } catch (e: any) {
      setPresetError(e?.message || 'Gagal menyimpan preset.');
    } finally {
      setSavingPreset(false);
    }
  }

  async function saveRename(id: string) {
    const name = renameName.trim();
    if (!name) {
      setPresetError('Nama preset tidak boleh kosong.');
      return;
    }
    if (
      customPresets.some(
        (p) => p.id !== id && p.name.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID')
      )
    ) {
      setPresetError(`Preset bernama "${name}" sudah ada. Pakai nama lain.`);
      return;
    }
    setBusyPresetId(id);
    setPresetError(null);
    try {
      const r = await fetch('/api/user/dashboard-presets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, name }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal mengubah nama preset.');
      setCustomPresets((prev) => prev.map((p) => (p.id === id ? j.data.preset : p)));
      setRenamingId(null);
      toast.success(`Preset diubah menjadi "${j.data.preset.name}".`);
    } catch (e: any) {
      setPresetError(e?.message || 'Gagal mengubah nama preset.');
    } finally {
      setBusyPresetId(null);
    }
  }

  async function deletePreset(preset: CustomDashboardPreset) {
    if (busyPresetId) return;
    if (!confirm(`Hapus preset "${preset.name}"? Susunan seksi yang sedang tampil tidak berubah.`)) return;
    setBusyPresetId(preset.id);
    setPresetError(null);
    try {
      const r = await fetch('/api/user/dashboard-presets', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: preset.id }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.message || 'Gagal menghapus preset.');
      setCustomPresets(j.data.presets);
      // Bila preset yang dihapus sedang aktif, server mengembalikan layout
      // dengan presetId 'custom' (sections dipertahankan).
      if (j.data.layout) {
        setActivePreset(j.data.layout.presetId ?? 'custom');
        setSavedSections(j.data.layout.sections);
        setDraft(j.data.layout.sections);
        router.refresh();
      }
      toast.success(`Preset "${preset.name}" dihapus.`);
    } catch (e: any) {
      toast.error(e?.message || 'Gagal menghapus preset.');
    } finally {
      setBusyPresetId(null);
    }
  }

  return (
    <>
      <button type="button" onClick={openModal} className="btn-secondary !py-1.5 !px-3.5">
        <LayoutDashboard className="h-3.5 w-3.5" />
        Kustomisasi Dashboard v2
      </button>

      <Modal open={open} onClose={closeModal} title="Kustomisasi Dashboard v2">
        {/* Dua tombol atas: tab preset (Fase 1) + Mode Atur Posisi (Fase 2). */}
        <div className="mb-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            className="flex items-center justify-center gap-1.5 rounded-btn border border-brand/40 bg-brand-50 px-3 py-2.5 text-[13px] font-semibold text-brand-700 dark:bg-brand-900/40 dark:text-brand-100"
            aria-current="true"
          >
            <LayoutDashboard className="h-4 w-4" />
            Kustomisasi Dashboard v2
          </button>
          <button
            type="button"
            onClick={enterReorderMode}
            title="Susun seksi langsung di halaman /dashboard"
            className="flex items-center justify-center gap-1.5 rounded-btn border border-line bg-white px-3 py-2.5 text-[13px] font-semibold text-ink hover:border-brand/40 dark:bg-slate-900"
          >
            <MoveVertical className="h-4 w-4" />
            Mode Atur Posisi
          </button>
        </div>

        <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-ink">
          Preset Bawaan
        </h3>
        <p className="mb-3 text-[12px] text-muted">
          Klik preset untuk langsung menerapkan — hanya mengatur seksi dashboard
          (tampil/sembunyi + urutan), bukan isi Modul Favorit.
          {activePreset === 'custom' && (
            <span className="mt-1 block font-medium text-ink">
              Saat ini: Kustom — susunan diubah manual di bawah.
            </span>
          )}
          {activeCustomPreset && (
            <span className="mt-1 block font-medium text-ink">
              Saat ini: {activeCustomPreset.name} — preset kustom.
            </span>
          )}
        </p>
        <div className="space-y-2">
          {BUILTIN_PRESETS.map((p) => {
            const active = activePreset === p.id;
            const busy = applying === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                disabled={applying !== null || saving}
                className={cn(
                  'flex w-full items-start gap-3 rounded-btn border px-3.5 py-3 text-left transition-colors',
                  active
                    ? 'border-brand/50 bg-brand-50 dark:bg-brand-900/30'
                    : 'border-line bg-white hover:border-brand/40 dark:bg-slate-900'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                    active
                      ? 'border-brand bg-brand text-white'
                      : 'border-line bg-white text-transparent dark:bg-slate-900'
                  )}
                >
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-semibold text-ink">
                    {p.label}
                    {busy && <span className="ml-2 font-normal text-muted">Menerapkan…</span>}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted">{p.description}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Susun Seksi — Fase 2: toggle tampil/sembunyi + tombol ↑↓.
            Simpan hanya saat "Simpan" diklik; Batal/tutup = buang perubahan. */}
        <h3 className="mb-2 mt-6 text-[12px] font-bold uppercase tracking-wider text-ink">
          Susun Seksi
        </h3>
        <p className="mb-3 text-[12px] text-muted">
          Atur sendiri seksi yang tampil dan urutannya. Perubahan tersimpan
          saat tombol &ldquo;Simpan&rdquo; di bawah diklik.
        </p>
        <div className="space-y-1.5">
          {draft.map((s, i) => (
            <div
              key={s.id}
              className={cn(
                'flex items-center gap-2 rounded-btn border px-2.5 py-2 bg-white dark:bg-slate-900',
                !s.visible && 'opacity-55'
              )}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[11px] font-bold text-brand dark:bg-brand-900/40">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                {DASHBOARD_SECTION_LABELS[s.id]}
              </span>
              <button
                type="button"
                onClick={() => toggleSection(s.id)}
                aria-label={`${s.visible ? 'Sembunyikan' : 'Tampilkan'} ${DASHBOARD_SECTION_LABELS[s.id]}`}
                title={s.visible ? 'Sembunyikan seksi' : 'Tampilkan seksi'}
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                  s.visible
                    ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:hover:bg-emerald-900/50'
                    : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700'
                )}
              >
                {s.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => moveSection(s.id, -1)}
                disabled={i === 0 || applying !== null || saving}
                aria-label={`Pindah ${DASHBOARD_SECTION_LABELS[s.id]} ke atas`}
                title="Pindah ke atas"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-white text-ink hover:border-brand/40 disabled:opacity-40 dark:bg-slate-900"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => moveSection(s.id, 1)}
                disabled={i === draft.length - 1 || applying !== null || saving}
                aria-label={`Pindah ${DASHBOARD_SECTION_LABELS[s.id]} ke bawah`}
                title="Pindah ke bawah"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-white text-ink hover:border-brand/40 disabled:opacity-40 dark:bg-slate-900"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between gap-2">
          <button type="button" onClick={resetDefault} className="btn-ghost" disabled={saving || applying !== null}>
            <RotateCcw className="h-4 w-4" /> Reset Default
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={closeModal} className="btn-secondary" disabled={saving}>
              Batal
            </button>
            <button
              type="button"
              onClick={saveDraft}
              className="btn-primary"
              disabled={saving || !dirty}
            >
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </div>

        {/* Preset Kustom Saya — Fase 3: simpan draft sebagai preset bernama,
            terapkan, ubah nama, hapus. Maks 10 per pengguna per kantor. */}
        <h3 className="mb-2 mt-6 text-[12px] font-bold uppercase tracking-wider text-ink">
          Preset Kustom Saya
        </h3>
        <p className="mb-3 text-[12px] text-muted">
          Simpan susunan seksi di atas sebagai preset bernama — hanya untukmu
          di kantor ini (maks {MAX_CUSTOM_PRESETS} preset).
        </p>

        <div className="mb-3 flex items-center gap-2">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => {
              setNewPresetName(e.target.value);
              setPresetError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                saveAsCustomPreset();
              }
            }}
            maxLength={60}
            placeholder="Nama preset baru…"
            aria-label="Nama preset baru"
            disabled={savingPreset || customPresets.length >= MAX_CUSTOM_PRESETS}
            className="min-w-0 flex-1 rounded-btn border border-line bg-white px-3 py-2 text-[13px] text-ink placeholder:text-muted focus:border-brand focus:outline-none disabled:opacity-50 dark:bg-slate-900"
          />
          <button
            type="button"
            onClick={saveAsCustomPreset}
            disabled={savingPreset || customPresets.length >= MAX_CUSTOM_PRESETS}
            title="Simpan susunan seksi di atas sebagai preset baru"
            className="btn-primary shrink-0 !py-2"
          >
            <Plus className="h-4 w-4" />
            {savingPreset ? 'Menyimpan…' : 'Simpan sebagai preset'}
          </button>
        </div>
        {customPresets.length >= MAX_CUSTOM_PRESETS && (
          <p className="mb-3 text-[12px] text-muted">
            Sudah {MAX_CUSTOM_PRESETS} preset — hapus dulu salah satu untuk membuat yang baru.
          </p>
        )}
        {presetError && (
          <p role="alert" className="mb-3 rounded-btn border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] font-medium text-danger">
            {presetError}
          </p>
        )}

        {customPresets.length === 0 ? (
          <p className="rounded-btn border border-dashed border-line bg-canvas px-3.5 py-3 text-[12.5px] text-muted">
            Belum ada preset kustom. Atur susunan seksi di atas, beri nama,
            lalu klik &ldquo;Simpan sebagai preset&rdquo;.
          </p>
        ) : (
          <div className="space-y-2">
            {customPresets.map((p, i) => {
              const ref = customPresetRef(p.id);
              const active = activePreset === ref;
              const busy = applying === ref || busyPresetId === p.id;
              const renaming = renamingId === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    if (!renaming) applyPreset(ref);
                  }}
                  className={cn(
                    'flex items-center gap-3 rounded-btn border px-3.5 py-3 transition-colors',
                    active
                      ? 'border-brand/50 bg-brand-50 dark:bg-brand-900/30'
                      : 'border-line bg-white hover:border-brand/40 dark:bg-slate-900',
                    !renaming && 'cursor-pointer'
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                      active
                        ? 'border-brand bg-brand text-white'
                        : 'border-line bg-white text-transparent dark:bg-slate-900'
                    )}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[11px] font-bold text-brand dark:bg-brand-900/40">
                    {i + 1}
                  </span>
                  {renaming ? (
                    <span className="flex min-w-0 flex-1 items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        autoFocus
                        value={renameName}
                        onChange={(e) => setRenameName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            saveRename(p.id);
                          } else if (e.key === 'Escape') {
                            setRenamingId(null);
                            setPresetError(null);
                          }
                        }}
                        maxLength={60}
                        aria-label="Nama baru preset"
                        disabled={busy}
                        className="min-w-0 flex-1 rounded-btn border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink focus:border-brand focus:outline-none dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => saveRename(p.id)}
                        disabled={busy}
                        className="btn-primary shrink-0 !px-2.5 !py-1.5 !text-[12px]"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(null);
                          setPresetError(null);
                        }}
                        className="btn-ghost shrink-0 !px-2.5 !py-1.5 !text-[12px]"
                      >
                        Batal
                      </button>
                    </span>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold text-ink">
                          {p.name}
                          {busy && <span className="ml-2 font-normal text-muted">Memproses…</span>}
                        </span>
                        <span className="mt-0.5 block text-[12px] text-muted">
                          {p.sections.filter((s) => s.visible).length} dari {p.sections.length} seksi tampil
                        </span>
                      </span>
                      <span onClick={(e) => e.stopPropagation()}>
                        <ActionMenu
                          label={`Menu aksi preset ${p.name}`}
                          items={[
                            {
                              label: 'Ubah nama',
                              icon: Pencil,
                              onClick: () => {
                                setRenamingId(p.id);
                                setRenameName(p.name);
                                setPresetError(null);
                              },
                            },
                            {
                              label: 'Hapus',
                              icon: Trash2,
                              danger: true,
                              onClick: () => deletePreset(p),
                            },
                          ]}
                        />
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </>
  );
}
