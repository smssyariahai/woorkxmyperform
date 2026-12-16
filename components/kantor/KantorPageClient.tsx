'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Boxes, Gauge, ListChecks, MessageSquareText, MoonStar, Network, PanelRight, PanelRightClose, Settings2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Code-splitting (2026-12-11 — peringan /kantor): semua panel berat
 *  dimuat lazy, bukan bagian dari bundle awal halaman. Sebelumnya semua
 *  diimpor statis sehingga sekali buka /kantor browser mengunduh Kantor
 *  3D + daftar 2D + semua panel sekaligus. Panel yang tab-nya tidak aktif
 *  (Pusat Kendali, Rantai Tugas, Musala & Briefing, tampilan 2D) tidak
 *  diunduh sama sekali sampai dibuka; CommandPanel (tab default) tetap
 *  dimuat tapi sebagai chunk terpisah sesudah shell halaman. */
const KantorRoom = dynamic(() => import('@/components/kantor/KantorRoom'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[220px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
      Memuat tampilan 3D…
    </div>
  ),
});
const KantorClient = dynamic(
  () => import('@/components/kantor/KantorClient').then((m) => m.KantorClient),
  { loading: () => <div className="p-4 text-sm text-muted">Memuat daftar agent…</div> },
);
const CommandPanel = dynamic(
  () => import('@/components/kantor/CommandPanel').then((m) => m.CommandPanel),
  { loading: () => <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-sm text-muted">Memuat AI Chat…</div> },
);
const CommandCenterPanel = dynamic(
  () => import('@/components/kantor/CommandCenterPanel').then((m) => m.CommandCenterPanel),
  { loading: () => <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-sm text-muted">Memuat Pusat Kendali…</div> },
);
const TaskChainPanel = dynamic(
  () => import('@/components/kantor/TaskChainPanel').then((m) => m.TaskChainPanel),
  { loading: () => <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-sm text-muted">Memuat Rantai Tugas…</div> },
);
const KantorActivityPanels = dynamic(
  () => import('@/components/kantor/KantorActivityPanels').then((m) => m.KantorActivityPanels),
  { loading: () => null },
);

type ViewMode = '3d' | '2d';

/** Tab mobile (<xl): di HP scene 3D dan chat TIDAK ditumpuk — satu layar
 *  penuh per tab, seperti aplikasi chat. Di desktop (xl ke atas) keduanya
 *  berdampingan seperti biasa dan tab ini tidak tampil. */
type MobileTab = 'scene' | 'chat' | 'command' | 'chain';

/** Tab panel kanan desktop: AI Chat, Pusat Kendali (Fase 7a1), atau
 *  Rantai Tugas (Fase 6 — tree delegasi berjenjang). Di HP disinkronkan
 *  dengan MobileTab ('chat'/'command'/'chain'). Rantai Tugas terlihat
 *  semua pengguna kantor (guard API: modul kantor), tidak digate
 *  canViewCommandCenter seperti Pusat Kendali. */
type RightPanelTab = 'chat' | 'command' | 'chain';

const STORAGE_KEY = 'woork.kantorView';
const PANEL_STORAGE_KEY = 'woork.kantorPanel';
const MOBILE_TAB_KEY = 'woork.kantorMobileTab';
const RIGHT_TAB_KEY = 'woork.kantorRightPanel';

/**
 * Pembungkus halaman /kantor: toggle tampilan 3D (kantor virtual Ruang)
 * dan 2D (daftar agent + tugas). Pilihan diingat per browser.
 *
 * Layout (Wave 7 + Wave 8): di layar lebar (xl ke atas) kantor 3D di kiri
 * dan panel AI Workspace di kanan (lebar tetap 420px). Di bawah xl, tetap
 * bertumpuk (scene dulu, panel di bawah). Panel bisa disembunyikan lewat
 * tombol di header halaman / tombol X di header panel — tampil lagi lewat
 * tombol melayang di kanan bawah.
 *
 * Tinggi dinamis (Wave 8): root memakai h calc(100dvh - 7rem) — 7rem =
 * Topbar h-16 (64px) + padding main py-6 (48px). `dvh` (bukan vh) supaya
 * benar di browser HP yang address bar-nya muncul/hilang. Root memakai h
 * (TINGGI PASTI, bukan max-h): rantai flex-1/h-full KantorRoom → stage →
 * Office3D hanya terisi bila root punya tinggi pasti. max-h saja membuat
 * tinggi root = tinggi konten, dan karena semua anak Office3D absolute,
 * tinggi konten = 0 → canvas 0px dan scene tidak terlihat (bug Wave 14
 * di HP). Bila konten pendek, area flex-1 (scene/panel) menyerap sisa
 * ruang; bila konten panjang, scroll pindah ke DALAM panel (thread chat)
 * atau scene — kolom ketik selalu terlihat tanpa scroll halaman penuh.
 * Fallback vh (2026-11-24): di browser TANPA dukungan dvh, calc dvh
 * tidak valid → tinggi root jatuh ke tinggi konten → panel chat jadi
 * panjang mengikuti isi (bug yang dilaporkan user di HP). Karena itu
 * root selalu membawa h calc(100vh - 7rem) sebagai dasar, dan dvh hanya
 * menimpa lewat supports-[height:100dvh] bila browser mendukungnya.
 * Scene diberi min-h clamp(220px, 32dvh, 320px) sebagai jaring pengaman
 * (bukan h, karena flex-basis 0 dari flex-1 mengabaikan h); di xl panel
 * tertutup, scene diberi tinggi eksplisit calc(100dvh - 11rem) agar
 * rantai h-full tidak collapse (tidak ada panel yang memberi tinggi baris).
 *
 * Lebar penuh saat panel tertutup (Wave 9): wrapper scene memakai
 * `xl:flex-1` di KEDUA cabang (panel buka/tutup). Sebelumnya `xl:flex-1`
 * hanya ada saat panel terbuka — saat panel ditutup, wrapper jadi flex item
 * tanpa grow (flex: 0 0 auto) sehingga lebarnya = max-content konten
 * (baris chip HUD ~725px) dan sisa baris kosong. Canvas 3D ikut melebar
 * lewat rantai w-full (KantorRoom/Office3D mengisi lebar parent; Canvas
 * R3F absolute inset-0; kamera di-reframe otomatis saat ukuran berubah).
 */
export function KantorPageClient({ canManage = false, canViewCommandCenter = false }: { canManage?: boolean; canViewCommandCenter?: boolean }) {
  const [view, setView] = useState<ViewMode>('3d');
  // Sinyal perintah baru (naik tiap kirim perintah berhasil) -> KantorRoom
  // memuat ulang snapshot 3D segera, tanpa menunggu poll berikutnya.
  const [commandSignal, setCommandSignal] = useState(0);
  const [panelOpen, setPanelOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('scene');
  const [rightTab, setRightTab] = useState<RightPanelTab>('chat');
  const [activityOpen, setActivityOpen] = useState(false);
  // `hydrated`: true setelah preferensi localStorage dibaca (effect di
  // bawah). Sebelum itu scene TIDAK di-mount — supaya pengguna yang
  // tersimpan di tampilan 2D tidak ikut mengunduh Three.js (~1,2 MB) hanya
  // karena default state '3d' lalu langsung dibatalkan effect.
  const [hydrated, setHydrated] = useState(false);
  // Lebar desktop (breakpoint xl Tailwind = 1280px). Default false aman
  // untuk SSR — nilai ini hanya mengendalikan efek (polling/render loop),
  // bukan struktur DOM, jadi tidak ada hydration mismatch.
  const [isXl, setIsXl] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const update = () => setIsXl(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === '2d' || saved === '3d') setView(saved);
      const panel = localStorage.getItem(PANEL_STORAGE_KEY);
      if (panel === 'closed') setPanelOpen(false);
      const tab = localStorage.getItem(MOBILE_TAB_KEY);
      if (tab === 'scene' || tab === 'chat' || tab === 'command' || tab === 'chain') setMobileTab(tab);
      const right = localStorage.getItem(RIGHT_TAB_KEY);
      if (right === 'chat' || right === 'command' || right === 'chain') setRightTab(right);
      setHydrated(true);
    } catch {
      // abaikan — localStorage tidak tersedia
      setHydrated(true);
    }
  }, []);

  // Panel/scene yang tersembunyi TIDAK boleh tetap bekerja: sebelumnya
  // KantorRoom + CommandPanel tetap mount (hanya CSS-hidden) saat tab HP
  // lain aktif — canvas 3D tetap me-render tiap frame + polling 1-2 dtk
  // tetap jalan, padahal tidak terlihat. Di desktop (xl) scene dan panel
  // berdampingan sehingga keduanya aktif; di HP hanya tab yang tampil
  // yang aktif. `active` diteruskan sebagai prop ke tiap panel.
  const sceneVisible = isXl || mobileTab === 'scene';
  const panelVisible = isXl || mobileTab !== 'scene';
  const roomActive = view === '3d' && sceneVisible;
  const clientActive = view === '2d' && sceneVisible;
  const panelActive = panelOpen && panelVisible;

  const pickMobileTab = (next: MobileTab) => {
    setMobileTab(next);
    // Tab mobile chat/command/chain = tab panel kanan yang sama.
    if (next === 'chat' || next === 'command' || next === 'chain') pickRightTab(next);
    try {
      localStorage.setItem(MOBILE_TAB_KEY, next);
    } catch {
      // abaikan
    }
  };

  const pickRightTab = (next: RightPanelTab) => {
    setRightTab(next);
    try {
      localStorage.setItem(RIGHT_TAB_KEY, next);
    } catch {
      // abaikan
    }
  };

  const pick = (next: ViewMode) => {
    setView(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // abaikan
    }
  };

  const togglePanel = () => {
    setPanelOpen((v) => {
      try {
        localStorage.setItem(PANEL_STORAGE_KEY, v ? 'closed' : 'open');
      } catch {
        // abaikan
      }
      return !v;
    });
  };

  return (
    // Tinggi pasti dikurangi safe-area bawah (notch/home indicator iOS) — di
    // perangkat tanpa safe area, env(...) = 0 sehingga tidak berubah.
    <div className="flex h-[calc(100vh-7rem)] supports-[height:100dvh]:h-[calc(100dvh-7rem-env(safe-area-inset-bottom))] flex-col gap-3 xl:gap-4">
      <div className="flex shrink-0 flex-nowrap items-center gap-2 overflow-x-auto pb-0.5">
        <div className="inline-flex rounded-lg border bg-white dark:bg-slate-900 p-1" role="tablist" aria-label="Tampilan kantor">
          <button
            type="button"
            role="tab"
            aria-selected={view === '3d'}
            onClick={() => pick('3d')}
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              view === '3d' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
            )}
          >
            <Boxes className="h-4 w-4" />
            3D
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === '2d'}
            onClick={() => pick('2d')}
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              view === '2d' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
            )}
          >
            <ListChecks className="h-4 w-4" />
            2D
          </button>
        </div>
        <p className="hidden text-sm text-muted sm:block">
          {view === '3d'
            ? 'Kantor virtual 3D — seret untuk memutar, gulir untuk zoom, klik agent untuk detail.'
            : 'Daftar agent dan tugas terbaru di kantor ini.'}
        </p>
        {canManage && (
          <Link
            href="/kantor/agents"
            aria-label="Kelola Agent"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden sm:inline">Kelola Agent</span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => setActivityOpen(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"
          title="Jadwal salat, musala, dan Morning Briefing"
          aria-label="Musala dan Briefing"
        >
          <MoonStar className="h-4 w-4" />
          <span className="hidden sm:inline">Musala &amp; Briefing</span>
        </button>
        {/* Di HP, tab 3D/Chat di bawah menggantikan tombol ini. */}
        <button
          type="button"
          onClick={togglePanel}
          aria-pressed={panelOpen}
          className="ml-auto hidden min-h-11 items-center gap-1.5 rounded-lg border bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:text-ink xl:inline-flex"
        >
          {panelOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
          {panelOpen ? 'Sembunyikan panel AI' : 'Tampilkan panel AI'}
        </button>
      </div>

      {/* Tab mobile (<xl): Kantor 3D / AI Chat — satu layar penuh per tab.
          Di desktop tab ini disembunyikan karena keduanya berdampingan. */}
      <div className="flex shrink-0 rounded-lg border bg-white dark:bg-slate-900 p-1 xl:hidden" role="tablist" aria-label="Panel kantor">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'scene'}
          onClick={() => pickMobileTab('scene')}
          className={cn(
            'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
            mobileTab === 'scene' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
          )}
        >
          <Boxes className="h-4 w-4" />
          Kantor 3D
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chat'}
          onClick={() => pickMobileTab('chat')}
          className={cn(
            'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
            mobileTab === 'chat' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
          )}
        >
          <MessageSquareText className="h-4 w-4" />
          AI Chat
        </button>
        {canViewCommandCenter && (
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'command'}
            onClick={() => pickMobileTab('command')}
            className={cn(
              'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              mobileTab === 'command' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
            )}
          >
            <Gauge className="h-4 w-4" />
            Pusat Kendali
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chain'}
          onClick={() => pickMobileTab('chain')}
          className={cn(
            'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
            mobileTab === 'chain' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
          )}
        >
          <Network className="h-4 w-4" />
          Rantai Tugas
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row xl:items-stretch xl:gap-4">
        <div
          className={cn(
            'min-w-0 w-full shrink-0 overflow-y-auto xl:flex-1',
            // Mobile: tab Scene -> isi sisa tinggi; tab lain -> sembunyi.
            mobileTab === 'scene' ? 'min-h-[clamp(220px,32dvh,320px)] flex-1 xl:h-auto' : 'hidden xl:block',
            panelOpen ? 'xl:h-auto' : 'xl:h-[calc(100vh-11rem)] supports-[height:100dvh]:xl:h-[calc(100dvh-11rem)]',
          )}
        >
          {!hydrated ? (
            <div className="flex h-full min-h-[220px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
              Memuat kantor…
            </div>
          ) : view === '3d' ? (
            <KantorRoom refreshSignal={commandSignal} fillHeight active={roomActive} />
          ) : (
            <KantorClient active={clientActive} />
          )}
        </div>

        {panelOpen && (
          <div
            className={cn(
              'flex min-h-0 flex-1 flex-col gap-2 xl:w-[420px] xl:shrink-0 xl:flex-none',
              // Mobile: tab Chat/Command -> isi sisa tinggi; tab Scene -> sembunyi.
              // HARUS xl:flex (bukan xl:block): wrapper ini flex-col dan panel
              // di dalamnya flex-1 — bila jadi block di desktop, flex-1 mati,
              // tinggi panel mengikuti isi thread (chat jadi panjang melebihi
              // scene, kolom ketik tenggelam di bawah lipatan; bug 2026-11-24).
              mobileTab === 'scene' && 'hidden xl:flex',
            )}
          >
            {/* Tab panel kanan: AI Chat (semua) / Pusat Kendali (hanya
                canViewCommandCenter) / Rantai Tugas (semua, Fase 6).
                Switcher selalu tampil — sebelumnya hanya saat
                canViewCommandCenter, sehingga pengguna tanpa izin itu
                tidak punya jalan ke Rantai Tugas. */}
            <div className="flex shrink-0 rounded-lg border bg-white dark:bg-slate-900 p-1" role="tablist" aria-label="Panel kanan">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'chat'}
                onClick={() => pickRightTab('chat')}
                className={cn(
                  'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  rightTab === 'chat' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
                )}
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                AI Chat
              </button>
              {canViewCommandCenter && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'command'}
                  onClick={() => pickRightTab('command')}
                  className={cn(
                    'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                    rightTab === 'command' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
                  )}
                >
                  <Gauge className="h-3.5 w-3.5" />
                  Pusat Kendali
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'chain'}
                onClick={() => pickRightTab('chain')}
                className={cn(
                  'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  rightTab === 'chain' ? 'bg-brand text-white' : 'text-muted hover:text-ink',
                )}
              >
                <Network className="h-3.5 w-3.5" />
                Rantai Tugas
              </button>
            </div>
            {rightTab === 'command' && canViewCommandCenter ? (
              <CommandCenterPanel className="min-h-0 flex-1" />
            ) : rightTab === 'chain' ? (
              <TaskChainPanel className="min-h-0 flex-1" active={panelActive} />
            ) : (
              <CommandPanel
                className="min-h-0 flex-1"
                onHide={togglePanel}
                onCommandSent={() => setCommandSignal((n) => n + 1)}
                active={panelActive}
              />
            )}
          </div>
        )}
      </div>

      {/* Tombol melayang untuk membuka kembali panel yang disembunyikan —
          hanya desktop; di HP tab AI Chat di atas yang menggantikannya. */}
      {!panelOpen && (
        <button
          type="button"
          onClick={togglePanel}
          className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-5 z-40 hidden items-center gap-2 rounded-full bg-brand px-4 py-2.5 text-sm font-medium text-white shadow-lg transition-transform hover:scale-[1.03] xl:inline-flex"
        >
          <MessageSquareText className="h-4 w-4" />
          AI Workspace
        </button>
      )}
      <KantorActivityPanels open={activityOpen} onClose={() => setActivityOpen(false)} canManage={canManage} />
    </div>
  );
}
