'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Logo, Avatar } from '@/components/ui/primitives';
import {
  LayoutDashboard,
  Inbox,
  Users,
  Bot,
  Megaphone,
  Plug,
  ShieldCheck,
  Building2,
  Settings,
  LifeBuoy,
  Briefcase,
  Camera,
  ChevronsUpDown,
  LogOut,
  KeyRound,
  Network,
  Crown,
  Database,
  Globe2,
  Check,
  Settings2,
  Wallet,
  FileSignature,
  Receipt,
  Tag,
  CreditCard,
  User,
  ChevronDown,
  BookOpen,
  BookMarked,
  Clock,
  Compass,
  CircleDot,
  Heart,
  Hand,
  HandCoins,
  UserPlus,
  Sparkles,
  Star,
  ScrollText,
  Moon,
  Sun,
  Droplets,
  Scale,
  Landmark,
  CalendarDays,
  GraduationCap,
  MapPin,
  Coins,
  Banknote,
  Percent,
  Table,
  Ticket,
  Video,
  Smartphone,
  Archive,
  ListChecks,
  ClipboardList,
  ClipboardCheck,
  Gauge,
  Package,
  Activity,
  LayoutTemplate,
  BarChart3,
  Trophy,
  Bell,
  BedDouble,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { MODULAR_MODULES, type ModularKey, type ModularPageDef, type ModuleAccessLevel } from '@/lib/modular';
import { MODULE_ICONS } from '@/components/layout/module-icons';
import { SidebarFavoritesModal } from '@/components/layout/SidebarFavoritesModal';
import { resolveFavorites } from '@/lib/sidebar-favorites-order';

/** Ikon per halaman (kunci = href). */
const ICONS: Record<string, any> = {
  '/dashboard': LayoutDashboard,
  '/inbox': Inbox,
  '/crm': Users,
  '/broadcast': Megaphone,
  '/channels': Plug,
  '/bot': Bot,
  '/ai': Sparkles,
  '/hr': Briefcase,
  '/kantor': Building2,
  '/admin-kantor/residence': BedDouble,
  '/admin-kantor/departments': Network,
  '/esign': FileSignature,
  '/audit': ShieldCheck,
  '/admin-kantor': LayoutDashboard,
  '/admin-kantor/users': Users,
  '/admin-kantor/roles': KeyRound,
  '/admin-kantor/catalog': Bot,
  '/settings': Settings,
  '/settings/profile': User,
  '/settings/team': Users,
  '/settings/help': LifeBuoy,
  '/upgrade': CreditCard,
  '/admin/dashboard': Crown,
  '/admin/offices': Globe2,
  '/admin/tenants': Database,
  '/admin/verifikasi-pendaftaran': ClipboardCheck,
  '/admin/verifikasi-perusahaan': ClipboardCheck,
  '/admin/monitoring-kompresi': Gauge,
  '/admin/paket-harga': Package,
  '/admin/langganan': Activity,
  '/admin/billing': Banknote,
  '/admin/pengumuman': Megaphone,
  '/admin/pengguna': Users,
  '/admin/tiket': Ticket,
  '/admin/invoices': Receipt,
  '/admin/modul': Tag,
  '/admin/saldo-master': Wallet,
  '/admin/audit': ShieldCheck,
  '/admin/platform-admins': KeyRound,
  '/admin/pengaturan': Settings2,
  '/islami': BookOpen,
  '/islami/al-quran': BookOpen,
  '/islami/hadits': BookMarked,
  '/islami/jadwal-shalat': Clock,
  '/islami/kompas-kiblat': Compass,
  '/islami/tasbih': CircleDot,
  '/islami/dzikir': Heart,
  '/islami/doa-harian': Hand,
  '/islami/asmaul-husna': Sparkles,
  '/islami/kitab-maulid': ScrollText,
  '/islami/panduan-shalat': Moon,
  '/islami/panduan-puasa': Sun,
  '/islami/thaharah': Droplets,
  '/islami/kalkulator-zakat': Scale,
  '/islami/kisah-nabi': Users,
  '/islami/malaikat-kitab': Landmark,
  '/islami/kalender-hijriah': CalendarDays,
  '/islami/adab-islami': GraduationCap,
  '/islami/tempat-bersejarah': MapPin,
  '/emas': Coins,
  '/emas/kalkulator-gadai-emas': Scale,
  '/emas/kalkulator-pelunasan-emas': Banknote,
  '/emas/pke': Wallet,
  '/emas/simulasi-emas': Percent,
  '/emas/simulasi-emas/pengaturan-url': Settings2,
  '/emas/tabel-harga-emas': Table,
  '/emas/calculator': Smartphone,
  '/pengumuman': Megaphone,
  '/tiket': Ticket,
  '/meet': Video,
  '/earsip': Archive,
  '/earsip/kategori': Archive,
  '/tal': ListChecks,
  '/tal/tasks': ClipboardList,
  '/tal/templates': LayoutTemplate,
  '/tal/rekapitulasi': BarChart3,
  '/tal/rekapitulasi-hr': Users,
  '/tal/badges': Trophy,
  '/tal/preferences': Bell,
  '/tal/tal-tim-saya': Users,
  '/tal/tal-tim-saya/pengaturan': Settings2,
  '/tal/kalender-kerja': CalendarDays,
  '/koperasi': Landmark,
  '/koperasi/anggota': Users,
  '/koperasi/anggota-baru': UserPlus,
  '/koperasi/simpanan-baru': Wallet,
  '/koperasi/pembiayaan-baru': HandCoins,
  '/koperasi/pengaturan': Settings2,
};

/** Urutan kelompok di sidebar: modul harian di "Menu Utama", admin di "Sistem". */
const SIDEBAR_GROUPS = [
  { key: 'utama' as const, label: 'Menu Utama' },
  { key: 'sistem' as const, label: 'Sistem' },
];

export interface MembershipInfo {
  organizationId: string;
  organizationName: string;
  role: string;
  current: boolean;
  /** Foto profil kantor (logo) — null bila belum ada. */
  logoUrl: string | null;
}

/** Avatar kantor: foto logo bila ada, huruf awal bila belum. */
function OrgAvatar({ name, logoUrl, size }: { name: string; logoUrl: string | null; size: 'md' | 'sm' }) {
  const cls = size === 'md' ? 'h-8 w-8 rounded-btn text-[13px]' : 'h-7 w-7 rounded-md text-[12px]';
  if (logoUrl) {
    return <img src={logoUrl} alt={name} className={`${cls} shrink-0 object-cover bg-white`} />;
  }
  return (
    <span className={`flex items-center justify-center shrink-0 bg-brand-900 text-white font-bold ${cls}`}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function Sidebar({
  orgName,
  orgId,
  userName,
  userEmail,
  userAvatar,
  role,
  isSuperAdmin,
  permissions,
  platformPermissions,
  activeModules,
  moduleLevels,
  memberships,
  unread,
  collapsed,
  onNavigate,
  favoriteModuleKeys,
}: {
  orgName: string;
  orgId: string;
  userName: string;
  userEmail: string;
  /** Foto profil pengguna — null bila belum ada. */
  userAvatar: string | null;
  role: string;
  isSuperAdmin: boolean;
  permissions: string[];
  platformPermissions: string[];
  /** modul yang aktif dalam langganan kantor (super admin = semua). */
  activeModules: ModularKey[];
  /** level akses per pengguna, kunci = kunci modul baru atau kunci lama. */
  moduleLevels: Record<string, ModuleAccessLevel>;
  memberships: MembershipInfo[];
  unread: number;
  collapsed: boolean;
  onNavigate?: () => void;
  /** Modul favorit tersimpan user ini di kantor ini (null = belum pernah
   *  disimpan = semua modul yang diizinkan, urutan default). */
  favoriteModuleKeys: string[] | null;
}) {
  const pathname = usePathname();
  /** Area /admin (bukan /admin-kantor): sidebar hanya menampilkan modul
   *  Administrator Pusat — modul kantor (TAL, Emas, Islami, ...) disembunyikan
   *  agar admin fokus. Pemisahan berlaku dua arah (2026-12-01): di luar area
   *  /admin, modul Administrator Pusat TIDAK PERNAH tampil — halaman kantor
   *  hanya menampilkan menu kantor, walau sesinya Administrator Pusat.
   *  Login master + login tenant di browser yang sama memakai satu cookie
   *  sesi, jadi menu harus ikut HALAMAN yang sedang dibuka, bukan sesi.
   *  Tautan "Dashboard Kantor" di area /admin juga dihapus: dari /admin
   *  tidak ada jalan pintas ke menu kantor. */
  const isAdminArea = pathname === '/admin' || pathname.startsWith('/admin/');
  /** Varian navy (Master): sidebar di luar area /admin memakai navy
   *  brand-900 #0F2A4A; area /admin tetap putih seperti sebelumnya.
   *  Dark mode tidak mengubah navy (tetap #0F2A4A). */
  const isNavy = !isAdminArea;
  const router = useRouter();
  const { update } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  /** Modal Pengaturan Modul Favorit (hanya sidebar tenant). */
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [orgOpen, setOrgOpen] = useState(false);
  const [switching, setSwitching] = useState(false);

  /** Foto profil kantor (logo) di kartu atas: yang boleh ganti hanya pemegang
   *  SETTINGS_MANAGE (Admin Kantor, IT Support) — Administrator Pusat lolos. */
  const canUploadLogo =
    isSuperAdmin || permissions.includes('SETTINGS_MANAGE') || permissions.includes('*');
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoTick, setLogoTick] = useState(0);
  const currentOrg = memberships.find((m) => m.current);
  const orgLogoUrl = currentOrg?.logoUrl ?? null;
  // `t=` membatalkan cache browser tepat setelah upload (di luar `v=` dari server).
  const logoSrc = orgLogoUrl ? (logoTick ? `${orgLogoUrl}&t=${logoTick}` : orgLogoUrl) : null;

  async function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      toast.error('Format gambar harus PNG, JPG, WEBP, atau SVG.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Ukuran gambar maksimal 2MB.');
      return;
    }
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const r = await fetch('/api/admin/office/branding', { method: 'POST', body: fd });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      toast.success('Foto profil kantor diperbarui.');
      setLogoTick(Date.now());
      router.refresh();
    } catch (err: any) {
      toast.error(err.message || 'Gagal mengunggah foto.');
    } finally {
      setUploadingLogo(false);
    }
  }

  /** Status lipat seksi modul — tersimpan di sessionStorage (per tab):
   *  refresh mempertahankan seksi yang sedang terbuka, sedangkan login
   *  selalu mulai terlipat (halaman login + tombol Keluar menghapus kunci ini). */
  const SIDEBAR_SECTIONS_KEY = 'woork-sidebar-sections';
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() => {
    const init = Object.fromEntries(MODULAR_MODULES.map((m) => [m.key, true]));
    // Muatan pertama di area /admin: Administrator Pusat langsung terbuka.
    if (pathname === '/admin' || pathname.startsWith('/admin/')) delete init.pusat;
    return init;
  });
  const [sectionsHydrated, setSectionsHydrated] = useState(false);
  const firstNav = useRef(true);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SIDEBAR_SECTIONS_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Record<string, boolean>;
        setCollapsedSections((prev) => ({ ...prev, ...saved }));
      }
    } catch {
      /* abaikan */
    }
    // Di area /admin, Administrator Pusat selalu terbuka (abaikan simpanan lama).
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname === '/admin' ||
        window.location.pathname.startsWith('/admin/'))
    ) {
      setCollapsedSections((prev) => {
        if (!prev.pusat) return prev;
        const next = { ...prev };
        delete next.pusat;
        return next;
      });
    }
    setSectionsHydrated(true);
  }, []);

  useEffect(() => {
    if (!sectionsHydrated) return;
    try {
      sessionStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(collapsedSections));
    } catch {
      /* abaikan */
    }
  }, [collapsedSections, sectionsHydrated]);

  /** Seksi halaman aktif otomatis terbuka saat PINDAH halaman — tapi tidak
   *  pada muatan pertama (login), agar semua tetap terlipat dulu. */
  useEffect(() => {
    if (firstNav.current) {
      firstNav.current = false;
      return;
    }
    const active = MODULAR_MODULES.find((mod) =>
      mod.pages.some((p) => pathname === p.href || pathname.startsWith(p.href + '/'))
    );
    if (active) {
      setCollapsedSections((prev) => {
        if (!prev[active.key]) return prev;
        const next = { ...prev };
        delete next[active.key];
        return next;
      });
    }
    // Sub-seksi pusat (Manajemen Kantor, dst.) yang memuat halaman aktif
    // otomatis terbuka saat pindah halaman.
    const pusatPage = MODULAR_MODULES.find((m) => m.key === 'pusat')?.pages.find(
      (p) => pathname === p.href || pathname.startsWith(p.href + '/')
    );
    if (pusatPage?.section) {
      const key = `pusat:${pusatPage.section}`;
      setCollapsedSections((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }, [pathname]);

  const toggleSection = (key: string) =>
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const can = (perms?: string[]) => {
    if (!perms || perms.length === 0) return true;
    if (isSuperAdmin) return true;
    const set = new Set(permissions);
    return perms.some((p) => set.has(p));
  };

  /**
   * Level efektif satu halaman: baris modul baru diutamakan, lalu baris kunci lama.
   * Tanpa baris apa pun: samakan dengan API (effectiveModuleLevel) — modul
   * sensitif = NONE. Dibatasi ke 'koperasi' saja: 'setting' TIDAK ikut karena
   * Profil saya/Tim/Bantuan/Upgrade tidak menegakkan level setting di API
   * (GET/PUT /api/settings hanya requireAuth), jadi menyembunyikannya akan
   * merusak halaman yang hari ini berfungsi untuk semua anggota aktif;
   * 'pusat' sudah digating superOnly/platformPerms di canItem.
   */
  const pageLevel = (page: ModularPageDef, moduleKey: ModularKey): ModuleAccessLevel => {
    if (moduleLevels[moduleKey]) return moduleLevels[moduleKey];
    if (page.legacyKey && moduleLevels[page.legacyKey]) return moduleLevels[page.legacyKey];
    return moduleKey === 'koperasi' ? 'NONE' : 'WRITE';
  };

  /** Visibilitas satu item menu: langganan > level pengguna > platformPerms > perms tenant. */
  const canItem = (page: ModularPageDef, moduleKey: ModularKey) => {
    if (page.superOnly) return isSuperAdmin;
    // Modul langganan: seksi hanya tampil bila modul aktif; super admin bypass.
    if (!isSuperAdmin && !activeModules.includes(moduleKey)) return false;
    // Hak akses modul per pengguna: NONE = sembunyikan; super admin bypass.
    if (!isSuperAdmin && pageLevel(page, moduleKey) === 'NONE') return false;
    if (page.platformPerms) {
      if (isSuperAdmin) return true;
      const set = new Set(platformPermissions);
      return page.platformPerms.some((p) => set.has(p));
    }
    return can(page.perms);
  };

  async function switchOrg(targetOrgId: string) {
    if (targetOrgId === orgId || switching) return;
    setSwitching(true);
    try {
      const r = await fetch('/api/auth/switch-org', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: targetOrgId }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.message);
      await update({ organizationId: targetOrgId });
      setOrgOpen(false);
      router.refresh();
      if (onNavigate) onNavigate();
    } catch (e: any) {
      alert(e.message || 'Gagal berganti kantor.');
    } finally {
      setSwitching(false);
    }
  }

  // Satu item aktif saja: href terpanjang yang cocok dengan pathname.
  // Mencegah induk (mis. /admin-kantor) ikut biru saat anaknya (/admin-kantor/departments) dibuka.
  const isActive = (href: string, all: ModularPageDef[]) => {
    const match = (h: string) => pathname === h || pathname.startsWith(h + '/');
    if (!match(href)) return false;
    return !all.some((o) => o.href !== href && o.href.length > href.length && match(o.href));
  };

  const item = (page: ModularPageDef, moduleKey: ModularKey, all: ModularPageDef[]) => {
    if (!canItem(page, moduleKey)) return null;
    const active = isActive(page.href, all);
    const Icon = ICONS[page.href] ?? LayoutDashboard;
    return (
      <Link
        key={page.href}
        href={page.href}
        onClick={onNavigate}
        title={page.label}
        aria-label={collapsed ? page.label : undefined}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex min-h-11 items-center gap-2.5 rounded-btn text-[13px] font-medium transition-colors',
          active
            ? isNavy
              ? 'bg-white/15 text-white'
              : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100'
            : isNavy
              ? 'text-white/70 hover:bg-white/10 hover:text-white'
              : 'text-muted hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-ink',
          collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2'
        )}
      >
        <Icon className="h-4 w-4 shrink-0" />
        {!collapsed && <span className="flex-1">{page.label}</span>}
        {!collapsed && page.href === '/inbox' && unread > 0 && (
          <span className="badge-red !px-2">{unread > 99 ? '99+' : unread}</span>
        )}
      </Link>
    );
  };

  /** Kelompokkan halaman menurut `page.section` (urutan kemunculan pertama
   *  dipertahankan). Halaman tanpa section masuk satu kelompok tanpa header,
   *  sehingga modul lain tampil persis seperti sebelumnya (flat). */
  const groupedPages = (pages: ModularPageDef[]): { section: string | null; pages: ModularPageDef[] }[] => {
    const groups: { section: string | null; pages: ModularPageDef[] }[] = [];
    for (const p of pages) {
      const key = p.section ?? null;
      const g = groups.find((x) => x.section === key);
      if (g) g.pages.push(p);
      else groups.push({ section: key, pages: [p] });
    }
    return groups;
  };

  const section = (moduleKey: ModularKey, title: string, pages: ModularPageDef[]) => {
    const visible = pages.filter((p) => canItem(p, moduleKey));
    if (visible.length === 0) return null;
    const ModuleIcon = MODULE_ICONS[moduleKey] ?? LayoutDashboard;
    // Satu halaman saja: tampilkan langsung sebagai tautan (tanpa header
    // grup + chevron). Menghindari "Dashboard > Dashboard" yang mubazir.
    if (visible.length === 1) {
      const p = visible[0];
      const active = isActive(p.href, visible);
      return (
        <Link
          key={p.href}
          href={p.href}
          onClick={onNavigate}
          title={p.label}
          className={cn(
            'flex min-h-11 w-full items-center gap-2.5 rounded-btn text-[13px] font-semibold transition-colors',
            active
              ? isNavy
                ? 'bg-white/15 text-white'
                : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100'
              : isNavy
                ? 'text-white/85 hover:bg-white/10 hover:text-white'
                : 'text-ink/85 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-ink',
            collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2'
          )}
        >
          <ModuleIcon className="h-[18px] w-[18px] shrink-0" />
          {!collapsed && <span className="flex-1 text-left">{p.label}</span>}
        </Link>
      );
    }
    // Seksi ikut menyala bila salah satu halamannya sedang dibuka.
    const sectionActive = visible.some((p) => isActive(p.href, visible));
    // Modul Administrator Pusat: judul grup STATIS (bukan tombol — tidak bisa
    // dilipat), yang bisa dilipat justru sub-seksinya (Manajemen Kantor,
    // Manajemen Pengguna, Keuangan & Paket, Sistem & Pengawasan). Modulnya
    // sendiri selalu terbuka; lipatan sub-seksi tersimpan di sessionStorage
    // seperti lipatan modul lainnya (kunci `pusat:<nama seksi>`).
    if (moduleKey === 'pusat') {
      const groups = groupedPages(visible);
      return (
        <div key={moduleKey}>
          {!collapsed && (
            <div
              className={cn(
                'flex w-full items-center gap-2.5 rounded-btn px-3 py-2 text-[13px] font-semibold',
                sectionActive
                  ? isNavy
                    ? 'text-white'
                    : 'text-brand-700 dark:text-brand-100'
                  : isNavy
                    ? 'text-white/85'
                    : 'text-ink/85'
              )}
            >
              <ModuleIcon className="h-[18px] w-[18px] shrink-0" />
              <span className="flex-1 text-left">{title}</span>
            </div>
          )}
          <div className={cn('mt-1 pb-1', collapsed ? 'space-y-1' : 'space-y-0.5', !collapsed && 'pl-5')}>
            {groups.map((group) => {
              // Grup tanpa header: tampilkan langsung (tidak ada di pusat saat ini).
              if (!group.section) {
                return (
                  <div key="" className="space-y-0.5">
                    {group.pages.map((p) => item(p, moduleKey, visible))}
                  </div>
                );
              }
              const key = `pusat:${group.section}`;
              const isCollapsed = !collapsed && !!collapsedSections[key];
              const groupActive = group.pages.some((p) => isActive(p.href, visible));
              return (
                <div key={group.section}>
                  {!collapsed && (
                    <button
                      type="button"
                      onClick={() => toggleSection(key)}
                      aria-expanded={!isCollapsed}
                      aria-label={isCollapsed ? `Buka ${group.section}` : `Tutup ${group.section}`}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-2 rounded-btn px-3 py-1.5 text-xs font-bold uppercase tracking-widest transition-colors',
                        groupActive
                          ? isNavy
                            ? 'text-white'
                            : 'text-brand-700 dark:text-brand-100'
                          : isNavy
                            ? 'text-white/60 hover:text-white'
                            : 'text-muted hover:text-ink'
                      )}
                    >
                      <span className="flex-1 text-left">{group.section}</span>
                      <ChevronDown
                        className={cn('h-3.5 w-3.5 shrink-0 transition-transform', isCollapsed && '-rotate-90')}
                      />
                    </button>
                  )}
                  {!isCollapsed && (
                    <div className="space-y-0.5">
                      {group.pages.map((p) => item(p, moduleKey, visible))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    // Mode ikon (sidebar menciut): seksi selalu terbuka, judul disembunyikan seperti sebelumnya.
    const isCollapsed = !collapsed && !!collapsedSections[moduleKey];
    // Halaman utama modul sama dengan judul grup (mis. TAL > TAL):
    // jadikan judul grup sebagai tautan ke halaman utama, dan sembunyikan
    // anak pertama yang duplikat (hanya saat sidebar terbuka; saat menciut
    // semua ikon halaman tetap tampil).
    const hasMainLink = visible.length > 1 && visible[0].label === title;
    const mainPage = hasMainLink ? visible[0] : null;
    const listPages = hasMainLink && !collapsed ? visible.slice(1) : visible;
    const mainActive = mainPage ? isActive(mainPage.href, visible) : false;
    return (
      <div key={moduleKey}>
        {!collapsed && (
          mainPage ? (
            <div
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-btn px-3 py-2 text-[13px] font-semibold transition-colors',
                mainActive
                  ? isNavy
                    ? 'bg-white/15 text-white'
                    : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100'
                  : sectionActive
                    ? isNavy
                      ? 'text-white'
                      : 'text-brand-700 dark:text-brand-100'
                    : isNavy
                      ? 'text-white/85 hover:bg-white/10'
                      : 'text-ink/85 hover:bg-slate-100 dark:hover:bg-slate-800'
              )}
            >
              <Link
                href={mainPage.href}
                onClick={onNavigate}
                title={title}
                className="flex min-w-0 flex-1 items-center gap-2.5"
              >
                <ModuleIcon className="h-[18px] w-[18px] shrink-0" />
                <span className="flex-1 text-left">{title}</span>
              </Link>
              <button
                type="button"
                onClick={() => toggleSection(moduleKey)}
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? `Buka submenu ${title}` : `Tutup submenu ${title}`}
                className={cn(
                  'flex h-11 w-11 shrink-0 items-center justify-center rounded-btn transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand',
                  isNavy ? 'text-white/60 hover:text-white' : 'text-muted hover:text-ink'
                )}
              >
                <ChevronDown
                  className={cn('h-4 w-4 transition-transform', isCollapsed && '-rotate-90')}
                />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => toggleSection(moduleKey)}
              aria-expanded={!isCollapsed}
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-btn px-3 py-2 text-[13px] font-semibold transition-colors',
                // Seksi aktif HANYA diwarnai teksnya (tanpa background): kalau
                // header ikut ber-background biru, bloknya menempel dengan
                // item anak yang aktif dan terlihat seperti satu blok bug.
                sectionActive
                  ? isNavy
                    ? 'text-white'
                    : 'text-brand-700 dark:text-brand-100'
                  : isNavy
                    ? 'text-white/85 hover:bg-white/10'
                    : 'text-ink/85 hover:bg-slate-100 dark:hover:bg-slate-800'
              )}
            >
              <ModuleIcon className="h-[18px] w-[18px] shrink-0" />
              <span className="flex-1 text-left">{title}</span>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 transition-transform',
                  isNavy ? 'text-white/60' : 'text-muted',
                  isCollapsed && '-rotate-90'
                )}
              />
            </button>
          )
        )}
        {!isCollapsed && (
          <div className={cn('mt-1 pb-1', collapsed ? 'space-y-1' : 'space-y-0.5', !collapsed && 'pl-5')}>
            {groupedPages(listPages).map((group) => (
              <div key={group.section ?? ''}>
                {group.section && !collapsed && (
                  <p className={cn('px-3 pb-0.5 pt-2 text-[12px] font-bold uppercase tracking-widest', isNavy ? 'text-white/50' : 'text-muted/70')}>
                    {group.section}
                  </p>
                )}
                {group.pages.map((p) => item(p, moduleKey, visible))}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Modul Favorit Sidebar: modul yang terlihat di navigasi tenant (di luar
  // area /admin; modul 'pusat' tidak tampil di sini) dibagi favorit + lainnya.
  // Favorit yang tersimpan tapi saat ini tidak terlihat TIDAK tampil (tetap
  // tersimpan di array). Bila favorit = semua modul terlihat (default) atau
  // kosong, sidebar tampil persis seperti sebelumnya (tanpa seksi Favorit).
  // Dashboard BUKAN modul: item permanen di atas nav (2026-12-09) — tidak
  // masuk Favorit, grup modul, maupun modal Pengaturan Modul Favorit.
  // Favorit tersimpan yang masih berisi 'dashboard' diabaikan dengan aman
  // oleh resolveFavorites (tidak tampil, tidak dobel, tidak crash).
  const visibleModuleKeys: ModularKey[] = MODULAR_MODULES.filter(
    (m) => m.key !== 'pusat' && m.key !== 'dashboard' && m.pages.some((p) => canItem(p, m.key))
  ).map((m) => m.key);
  const { favorites, others } = resolveFavorites(favoriteModuleKeys, visibleModuleKeys);
  const hasCustomFavorites = favorites.length > 0 && favorites.length < visibleModuleKeys.length;
  // Bila ada favorit kustom, grup Menu Utama/Sistem hanya menampilkan sisanya.
  const groupModuleKeys = hasCustomFavorites ? others : visibleModuleKeys;
  /** Dashboard permanen aktif saat di /dashboard (atau sub-route-nya). */
  const dashboardActive = isActive('/dashboard', [{ href: '/dashboard', label: 'Dashboard' }]);

  return (
    <aside
      className={cn(
        'flex h-full flex-col transition-all',
        isNavy ? 'bg-brand-900 border-r border-white/10' : 'bg-white dark:bg-slate-900 border-r border-line',
        collapsed ? 'w-[76px]' : 'w-[248px]'
      )}
    >
      <div className={cn('flex items-center px-4 h-16 border-b', isNavy ? 'border-white/10' : 'border-line', collapsed && 'justify-center px-0')}>
        <Link href="/dashboard" onClick={onNavigate} aria-label="WOORK Dashboard">
          <Logo withText={!collapsed} />
        </Link>
      </div>

      {/* Pemilih kantor (multi-kantor) — saat menciut hanya avatar polos di tengah,
          tanpa kotak berbingkai (kotaknya yang membuat blok atas terlihat berat). */}
      <div className={cn('relative', collapsed ? 'px-0 pt-2' : 'px-3 pt-3')}>
        <div
          className={cn(
            'w-full flex items-center gap-2.5 rounded-btn text-left transition-colors',
            collapsed
              ? 'justify-center px-0 py-1'
              : 'border px-3 py-2.5',
            !collapsed &&
              (isNavy
                ? 'border-white/15 bg-white/10 hover:border-white/40'
                : 'border-line bg-canvas hover:border-brand/40')
          )}
          title={orgName}
        >
          {canUploadLogo ? (
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              disabled={uploadingLogo}
              className="relative shrink-0 rounded-btn focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              title="Ganti foto profil kantor"
              aria-label="Ganti foto profil kantor"
            >
              <OrgAvatar name={orgName} logoUrl={logoSrc} size="md" />
              <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-white shadow">
                <Camera className="h-2.5 w-2.5" />
              </span>
            </button>
          ) : (
            <OrgAvatar name={orgName} logoUrl={logoSrc} size="md" />
          )}
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onChange={onLogoFile}
            aria-hidden
            tabIndex={-1}
          />
          {!collapsed && (
            <button
              type="button"
              onClick={() => setOrgOpen((v) => !v)}
              className="flex flex-1 min-w-0 items-center gap-2.5 text-left"
              aria-label="Ganti kantor"
            >
              <span className="flex-1 min-w-0">
                <span className={cn('block truncate text-[13px] font-semibold', isNavy ? 'text-white' : 'text-ink')}>{orgName}</span>
                <span className={cn('block text-[12px] capitalize', isNavy ? 'text-white/60' : 'text-muted')}>
                  {role.toLowerCase()}
                  {isSuperAdmin ? ' · pusat' : ''}
                </span>
              </span>
              <ChevronsUpDown className={cn('h-4 w-4 shrink-0', isNavy ? 'text-white/60' : 'text-muted')} />
            </button>
          )}
        </div>
        {orgOpen && !collapsed && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOrgOpen(false)} />
            <div className="absolute left-3 right-3 top-full z-50 card p-1.5 shadow-pop mt-1 max-h-64 overflow-y-auto">
              <p className="px-3 py-1.5 text-[12px] font-semibold uppercase tracking-wider text-muted">
                Kantor saya
              </p>
              {memberships.map((m) => (
                <button
                  key={m.organizationId}
                  disabled={switching || m.current}
                  onClick={() => switchOrg(m.organizationId)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] transition-colors',
                    m.current
                      ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30'
                      : 'text-ink hover:bg-slate-100 dark:hover:bg-slate-800'
                  )}
                >
                  <OrgAvatar name={m.organizationName} logoUrl={m.logoUrl ?? null} size="sm" />
                  <span className="flex-1 min-w-0">
                    <span className="block truncate font-medium">{m.organizationName}</span>
                    <span className="block text-[12px] text-muted capitalize">{m.role.toLowerCase()}</span>
                  </span>
                  {m.current && <Check className="h-4 w-4 shrink-0" />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1" aria-label="Navigasi utama">
        {isAdminArea ? (
          <div className="space-y-1">
            {section(
              'pusat',
              'Administrator Pusat',
              MODULAR_MODULES.find((m) => m.key === 'pusat')!.pages
            )}
          </div>
        ) : (
          <>
          {/* Dashboard permanen — di atas Favorit dan grup modul, bukan
              bagian dari modul mana pun (2026-12-09). Di area /admin
              tidak tampil (menu mengikuti halaman/pintu). */}
          <div className="space-y-1">
            <Link
              href="/dashboard"
              onClick={onNavigate}
              title="Dashboard"
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-btn text-[13px] font-semibold transition-colors',
                dashboardActive
                  ? isNavy
                    ? 'bg-white/15 text-white'
                    : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100'
                  : isNavy
                    ? 'text-white/85 hover:bg-white/10 hover:text-white'
                    : 'text-ink/85 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-ink',
                collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2'
              )}
            >
              <LayoutDashboard className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span className="flex-1 text-left">Dashboard</span>}
            </Link>
          </div>
          <div className={cn('mx-2 my-2 border-t', isNavy ? 'border-white/10' : 'border-line')} />
          {hasCustomFavorites && (
            <div>
              {!collapsed && (
                <p className={cn('flex items-center gap-1.5 px-3 pb-1 pt-1 text-[12px] font-bold uppercase tracking-widest', isNavy ? 'text-amber-300/90' : 'text-amber-600')}>
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> Favorit
                </p>
              )}
              <div className="space-y-1">
                {favorites.map((key) => {
                  const mod = MODULAR_MODULES.find((m) => m.key === key)!;
                  return section(mod.key, mod.label, mod.pages);
                })}
              </div>
              <div className={cn('mx-2 my-2 border-t', isNavy ? 'border-white/10' : 'border-line')} />
            </div>
          )}
          {SIDEBAR_GROUPS.map((group, gi) => {
          // Modul Administrator Pusat tidak tampil di halaman kantor —
          // lihat catatan di `isAdminArea` di atas.
          const mods = MODULAR_MODULES.filter((m) => (m.group ?? 'utama') === group.key && m.key !== 'pusat' && groupModuleKeys.includes(m.key));
          const rendered = mods.map((mod) => section(mod.key, mod.label, mod.pages));
          if (rendered.every((r) => r === null)) return null;
          return (
            <div key={group.key} className={gi === 0 ? undefined : 'mt-2'}>
              {gi > 0 && !collapsed && <div className={cn('mx-2 mb-2 border-t', isNavy ? 'border-white/10' : 'border-line')} />}
              {!collapsed && (
                <p className={cn('px-3 pb-1 pt-1 text-[12px] font-bold uppercase tracking-widest', isNavy ? 'text-white/50' : 'text-muted/60')}>
                  {group.label}
                </p>
              )}
              <div className="space-y-1">{rendered}</div>
            </div>
          );
          })}
          {/* Titik masuk Pengaturan Modul Favorit — di bawah daftar modul. */}
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setFavoritesOpen(true)}
              title="Pengaturan Modul Favorit"
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-btn text-[13px] font-medium transition-colors',
                isNavy
                  ? 'text-white/60 hover:bg-white/10 hover:text-white'
                  : 'text-muted hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-ink',
                collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2'
              )}
            >
              <Star className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="flex-1 text-left">Pengaturan Modul Favorit</span>}
            </button>
          </div>
          </>
        )}
      </nav>

      <div className="p-3 relative">
        <button
          onClick={() => setMenuOpen((v) => !v)}
          className={cn(
            'flex min-h-11 w-full items-center gap-2.5 rounded-btn px-2 py-2 transition-colors text-left',
            isNavy ? 'hover:bg-white/10' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          )}
        >
          <Avatar name={userName} size={36} src={userAvatar} />
          {!collapsed && (
            <span className="flex-1 min-w-0">
              <span className={cn('block truncate text-[13px] font-semibold', isNavy ? 'text-white' : 'text-ink')}>{userName}</span>
              <span className={cn('block truncate text-[12px]', isNavy ? 'text-white/60' : 'text-muted')}>{userEmail}</span>
            </span>
          )}
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
            <div className="absolute bottom-full left-3 right-3 z-50 card p-1.5 shadow-pop mb-2">
              <Link
                href="/settings/profile"
                className="flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-[13px] text-ink hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => setMenuOpen(false)}
              >
                <Settings className="h-4 w-4" /> Profil saya
              </Link>
              <button
                onClick={() => {
                  try {
                    sessionStorage.removeItem(SIDEBAR_SECTIONS_KEY);
                  } catch {
                    /* abaikan */
                  }
                  // Logout lewat rute server /api/auth/logout: cookie sesi
                  // dihapus di server (kedua nama cookie) lalu redirect
                  // PENUH ke pintu login — sesi tidak bisa "nyangkut".
                  window.location.href = `/api/auth/logout?door=${pathname.startsWith('/admin') ? 'admin' : 'office'}`;
                }}
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-[13px] text-danger hover:bg-red-50 dark:hover:bg-red-900/20"
              >
                <LogOut className="h-4 w-4" /> Keluar
              </button>
            </div>
          </>
        )}
      </div>

      {/* Modal Pengaturan Modul Favorit — hanya sidebar tenant. */}
      {!isAdminArea && (
        <SidebarFavoritesModal
          open={favoritesOpen}
          onClose={() => setFavoritesOpen(false)}
          favorites={favoriteModuleKeys}
          allowed={visibleModuleKeys}
          onSaved={() => {
            setFavoritesOpen(false);
            router.refresh();
          }}
        />
      )}
    </aside>
  );
}
