import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getAuthContext } from '@/lib/auth-helpers';
import { getDashboardModuleMenus } from '@/lib/sidebar-favorites';
import {
  DASHBOARD_SECTION_IDS,
  defaultLayout,
  getDashboardLayout,
  visibleSections,
  type DashboardSectionId,
} from '@/lib/dashboard-customization';
import { DashboardCustomizeButton } from '@/components/dashboard/DashboardCustomizeButton';
import { DashboardSections } from '@/components/dashboard/DashboardSections';
import { FavoritesSection } from '@/components/dashboard/sections/FavoritesSection';
import { StatsSection } from '@/components/dashboard/sections/StatsSection';
import { ChartsSection } from '@/components/dashboard/sections/ChartsSection';
import { ActivitySection } from '@/components/dashboard/sections/ActivitySection';
import { TeamSection } from '@/components/dashboard/sections/TeamSection';
import { WooSection } from '@/components/dashboard/sections/WooSection';
import { Card } from '@/components/ui/primitives';
import { normalizeDashboardStats } from '@/lib/dashboard-stats';
import { SubscriptionBanner } from '@/components/dashboard/SubscriptionBanner';
import {
  Users, UserPlus, MessagesSquare, TrendingUp, CalendarClock,
} from 'lucide-react';

async function getStats(baseUrl: string, cookie: string) {
  try {
    const res = await fetch(`${baseUrl}/api/dashboard/stats`, {
      headers: { cookie },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    // Bentuk respons dinormalisasi: field yang hilang jadi 0/[] dan
    // respons bukan objek jadi null (error state), bukan crash halaman.
    return j?.success ? normalizeDashboardStats(j.data) : null;
  } catch {
    return null;
  }
}

export default async function DashboardPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');

  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
  const { headers } = await import('next/headers');
  const cookie = headers().get('cookie') ?? '';
  const stats = await getStats(baseUrl, cookie);

  // Modul Favorit + Semua Modul (2026-12-09): menu akses cepat di atas
  // statistik. Best-effort seperti layout: bila gagal dibaca, seksi
  // disembunyikan dan halaman tetap jalan. Perubahan favorit lewat modal
  // sidebar terlihat setelah navigasi/refresh berikutnya (server-rendered).
  // Seksi tampil selama ada modul terlihat selain Dashboard — tombol
  // "Semua Modul" tetap berguna walau favorit sengaja dikosongkan [].
  const { favorites: favoriteMenus, all: allMenus } = await getDashboardModuleMenus(ctx).catch(() => ({
    favorites: [],
    all: [],
  }));

  // Kustomisasi Dashboard v2 Fase 1: urutan + visibilitas 6 seksi dari layout
  // tersimpan (Membership.dashboardLayout). NULL / gagal dibaca = preset
  // Seimbang (semua tampil, urutan default). Sapaan + SubscriptionBanner
  // TETAP di atas dan tidak bisa disembunyikan/dipindah.
  const layout = await getDashboardLayout(ctx).catch(() => null);
  const effectiveLayout = layout ?? defaultLayout();
  const visible = visibleSections(effectiveLayout);

  const firstName = ctx.name.split(' ')[0];
  const hour = new Date().getHours();
  const greeting = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 19 ? 'Selamat sore' : 'Selamat malam';

  const cards = stats
    ? [
        { label: 'Total Pelanggan', value: stats.cards.totalCustomers.toLocaleString('id-ID'), icon: Users, tone: 'bg-brand-50 text-brand dark:bg-brand-900/30' },
        { label: 'Calon Pelanggan Baru (7 hari)', value: stats.cards.newLeads.toLocaleString('id-ID'), icon: UserPlus, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30' },
        { label: 'Percakapan Aktif', value: stats.cards.openConversations.toLocaleString('id-ID'), icon: MessagesSquare, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-900/30' },
        { label: 'Tingkat Keberhasilan', value: `${stats.cards.conversionRate}%`, icon: TrendingUp, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30' },
      ]
    : [];

  // Tiap seksi adalah unit mandiri yang dirender berurutan dari layout.
  // Perhatian: activity/team/woo sebelumnya berpasangan dalam satu grid
  // 2 kolom — sejak Fase 1 masing-masing berdiri sendiri (lebar penuh)
  // agar bisa diurutkan bebas; charts tetap satu unit grid 2 kolom.
  function renderSection(id: string) {
    switch (id) {
      case 'favorites':
        return allMenus.length > 0 ? (
          <FavoritesSection key="favorites" favorites={favoriteMenus} all={allMenus} />
        ) : null;
      case 'stats':
        return (
          <div key="stats" className="space-y-4">
            <StatsSection cards={cards} />
            {stats?.crmWidget ? (
              <Card className="!p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[15px] font-semibold text-ink">Peluang Penjualan</h2>
                  <Link href="/crm/laporan" className="text-[12.5px] font-medium text-brand hover:underline">
                    Laporan CRM
                  </Link>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4 xl:grid-cols-4">
                  <div>
                    <p className="text-[20px] font-bold text-ink">
                      Rp {stats.crmWidget.pipelineValue.toLocaleString('id-ID')}
                    </p>
                    <p className="text-[12.5px] text-muted">Nilai peluang ({stats.crmWidget.openDeals} peluang berjalan)</p>
                  </div>
                  <div>
                    <p className="text-[20px] font-bold text-ink">{stats.crmWidget.totalLeads}</p>
                    <p className="text-[12.5px] text-muted">Total calon pelanggan</p>
                  </div>
                  <div>
                    <p className="text-[20px] font-bold text-ink">
                      {stats.crmWidget.wonInRange} / {stats.crmWidget.lostInRange}
                    </p>
                    <p className="text-[12.5px] text-muted">Menang / kalah (30 hari)</p>
                  </div>
                  <div>
                    <p className="text-[20px] font-bold text-ink">{stats.crmWidget.followUpOverdue}</p>
                    <p className="text-[12.5px] text-muted">
                      Tindak lanjut terlambat ({stats.crmWidget.followUpDue7Days} jatuh tempo 7 hari)
                    </p>
                  </div>
                </div>
              </Card>
            ) : null}
          </div>
        );
      case 'charts':
        return stats ? (
          <ChartsSection
            key="charts"
            conversationsByDay={stats.conversationsByDay}
            leadsByStage={stats.leadsByStage}
          />
        ) : null;
      case 'activity':
        return stats ? (
          <ActivitySection key="activity" activities={stats.recentActivities} />
        ) : null;
      case 'team':
        return stats ? <TeamSection key="team" agents={stats.topAgents} /> : null;
      case 'woo':
        return <WooSection key="woo" />;
      default:
        return null;
    }
  }

  // Kustomisasi Dashboard v2 Fase 2: seksi dirender server jadi node lalu
  // dilempar ke wrapper client <DashboardSections> yang mengatur urutan +
  // Mode Atur Posisi (drag desktop / tombol ↑↓, simpan saat "Simpan posisi").
  // Node yang null (mis. favorit tanpa menu) tidak disertakan — wrapper
  // melewatinya, tapi id-nya tetap tersimpan di layout.
  const sectionNodes: Array<{ id: DashboardSectionId; node: React.ReactNode }> = [];
  for (const id of DASHBOARD_SECTION_IDS) {
    const node = renderSection(id);
    if (node) sectionNodes.push({ id, node });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-ink">
            {greeting}, {firstName}.
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stats && stats.cards.pendingFollowUps > 0 && (
            <Link href="/crm?tab=followups" className="badge-amber !py-1.5 !px-3.5 hover:brightness-95">
              <CalendarClock className="h-3.5 w-3.5" />
              {stats.cards.pendingFollowUps} tindak lanjut jatuh tempo
            </Link>
          )}
          <DashboardCustomizeButton />
        </div>
      </div>

      <SubscriptionBanner />

      {!stats ? (
        <>
          {visible.includes('favorites') && renderSection('favorites')}
          <Card>
            <div className="flex flex-col items-start gap-3 py-2" role="alert">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">
                  Statistik belum bisa dimuat
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Data ringkasan kantor sedang tidak tersedia. Menu lain tetap bisa dipakai —
                  coba muat ulang halaman ini sebentar lagi.
                </p>
              </div>
              <Link href="/dashboard" className="btn-secondary">
                Coba lagi
              </Link>
            </div>
          </Card>
        </>
      ) : (
        <DashboardSections initialLayout={effectiveLayout} sections={sectionNodes} />
      )}
    </div>
  );
}
