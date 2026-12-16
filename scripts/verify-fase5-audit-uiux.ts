/**
 * Verifikasi logika Fase 5 audit UI/UX (2026-12-16) yang bisa diuji
 * tanpa browser: teks klaim trial mengikuti toggle Master, umur sesi
 * "Ingat saya", normalisasi statistik dashboard (stats null/rusak
 * tidak crash), dan aturan fondasi di globals.css/komponen bersama
 * (input 16px HP, target sentuh 44px, modal bottom-sheet+focus-trap).
 *
 * Jalankan: npx tsx scripts/verify-fase5-audit-uiux.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialCopy, metaDescriptionWithTrial } from '../lib/marketing/trial-copy';
import {
  parseRememberMe,
  sessionMaxAgeSec,
  sessionExpiresAt,
  isSessionLifetimeExpired,
  REMEMBER_ME_MAX_AGE_SEC,
  DEFAULT_SESSION_MAX_AGE_SEC,
} from '../lib/session-lifetime';
import { normalizeDashboardStats } from '../lib/dashboard-stats';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/* --- Klaim trial --- */
const on = trialCopy(true);
const off = trialCopy(false);
check('trial ON: CTA menjanjikan 30 hari', on.cta.includes('30 Hari'));
check('trial OFF: CTA tanpa janji trial/gratis 30 hari',
  !/trial|30 hari/i.test(off.cta) && !/trial|30 hari/i.test(off.ctaShort));
check('trial OFF: trust points tanpa trial',
  off.trustPoints.every((t) => !/trial|30 hari/i.test(t)));
check('trial OFF: FAQ tidak menjanjikan trial', !/trial 30 hari gratis/i.test(off.faqAnswer));
check('trial OFF: penutup + catatan harga tanpa trial',
  !/trial/i.test(off.closingTitle + off.closingBody + off.pricingNote));
check('trial ON: FAQ + penutup menyebut trial',
  /trial 30 hari/i.test(on.faqAnswer) && /trial 30 hari/i.test(on.closingTitle));
const meta = 'WOORK untuk bisnis Indonesia. Trial 30 hari gratis, tanpa kartu kredit.';
check('meta trial OFF: klaim trial diganti', !/trial/i.test(metaDescriptionWithTrial(meta, false)));
check('meta trial ON: klaim trial dipertahankan', metaDescriptionWithTrial(meta, true) === meta);
check('landing page membaca trialEnabled server-side',
  read('app/(marketing)/page.tsx').includes('getLandingTrialEnabled') &&
  read('lib/marketing/landing-template-server.ts').includes('settings.trialEnabled'));
check('kedua template + kalkulator memakai trialCopy',
  read('components/marketing/klasik/KlasikLanding.tsx').includes('trialCopy(catalog.trialEnabled)') &&
  read('components/marketing/enam-dunia/EnamDuniaLanding.tsx').includes('trialCopy(catalog.trialEnabled)') &&
  read('components/marketing/PricingCalculator.tsx').includes('trialCopy(catalog.trialEnabled)'));

/* --- Ingat saya --- */
check('remember dicentang = 30 hari', sessionMaxAgeSec(true) === REMEMBER_ME_MAX_AGE_SEC && REMEMBER_ME_MAX_AGE_SEC === 30 * 24 * 3600);
check('remember tidak dicentang = 12 jam', sessionMaxAgeSec(false) === DEFAULT_SESSION_MAX_AGE_SEC && DEFAULT_SESSION_MAX_AGE_SEC === 12 * 3600);
check('parseRememberMe menerima true/"true"/"on", menolak sisanya',
  parseRememberMe(true) && parseRememberMe('true') && parseRememberMe('on') &&
  !parseRememberMe(false) && !parseRememberMe('false') && !parseRememberMe(undefined));
const t0 = 1_700_000_000_000;
check('sesi 12 jam kedaluwarsa setelah batasnya',
  !isSessionLifetimeExpired(sessionExpiresAt(false, t0), t0 + 11 * 3600_000) &&
  isSessionLifetimeExpired(sessionExpiresAt(false, t0), t0 + 13 * 3600_000));
check('sesi lama tanpa klaim tidak dibatasi',
  !isSessionLifetimeExpired(undefined, t0) && !isSessionLifetimeExpired(null, t0));
const auth = read('lib/auth.ts');
check('authorize membaca rememberMe + jwt menegakkan sessionExpiresAt',
  auth.includes('parseRememberMe') && auth.includes('isSessionLifetimeExpired') &&
  auth.includes('sessionExpiresAt'));
check('form login kantor+admin mengirim rememberMe',
  read('app/(auth)/login/LoginForm.tsx').includes("rememberMe: rememberMe ? 'true' : 'false'") &&
  read('app/(auth)/admin/AdminLoginForm.tsx').includes("rememberMe: rememberMe ? 'true' : 'false'"));

/* --- Dashboard stats aman --- */
check('stats null -> null (error state, bukan crash)', normalizeDashboardStats(null) === null);
check('stats bukan objek -> null',
  normalizeDashboardStats('x') === null && normalizeDashboardStats([1]) === null);
const empty = normalizeDashboardStats({});
check('stats kosong -> semua field aman',
  !!empty && empty.cards.totalCustomers === 0 && empty.conversationsByDay.length === 0 &&
  empty.leadsByStage.length === 0 && empty.recentActivities.length === 0 &&
  empty.topAgents.length === 0 && empty.crmWidget === null);
const partial = normalizeDashboardStats({
  cards: { totalCustomers: 5, conversionRate: 'rusak' },
  conversationsByDay: [{ day: '2026-12-16', count: 3 }, 'rusak', null],
  crmWidget: { pipelineValue: 1000 },
});
check('stats sebagian rusak -> nilai sah dipertahankan, rusak jadi 0',
  !!partial && partial.cards.totalCustomers === 5 && partial.cards.conversionRate === 0 &&
  partial.conversationsByDay.length === 1 && partial.crmWidget?.pipelineValue === 1000 &&
  partial.crmWidget?.openDeals === 0);
check('dashboard punya loading skeleton + error state coba lagi',
  read('app/(dashboard)/dashboard/loading.tsx').includes('Skeleton') &&
  read('app/(dashboard)/dashboard/page.tsx').includes('Statistik belum bisa dimuat'));

/* --- Fondasi U-1/U-2/U-3/U-4/U-5 --- */
const globals = read('app/globals.css');
check('U-1: input/select/textarea 16px di HP', /@media \(max-width: 639px\)[\s\S]*?font-size: 16px !important/.test(globals));
check('U-1/U-2: .input text-base sm:text-sm + min-h-11',
  globals.includes('min-h-11') && globals.includes('text-base sm:text-sm'));
check('U-2: .btn min-h-11', /\.btn \{[^}]*min-h-11/.test(globals));
check('U-5: btn-primary brand-600 + placeholder muted penuh',
  globals.includes('bg-brand-600 text-white') && globals.includes('placeholder:text-muted ') ||
  globals.includes('placeholder:text-muted transition'));
const tailwind = read('tailwind.config.ts');
check('U-5: danger/warn digelapkan untuk kontras',
  tailwind.includes("danger: '#DC2626'") && tailwind.includes("warn: '#B45309'"));
const modal = read('components/ui/modal.tsx');
check('U-3: modal bottom-sheet HP + dvh + safe-area',
  modal.includes('items-end') && modal.includes('rounded-t-3xl') &&
  modal.includes('92dvh') && modal.includes('safe-area-inset-bottom'));
check('U-3: focus-trap + Esc + kembalikan fokus',
  modal.includes("e.key !== 'Tab'") && modal.includes("e.key === 'Escape'") &&
  modal.includes('previouslyFocused'));
const actionMenu = read('components/ui/ActionMenu.tsx');
check('U-2: menu ⋮ 44px + item min-h-11',
  actionMenu.includes('h-11 w-11') && actionMenu.includes('min-h-11'));
const input = read('components/ui/input.tsx');
check('U-4: Field htmlFor/id + aria-describedby/invalid',
  input.includes('htmlFor={controlId}') && input.includes('aria-describedby') &&
  input.includes('aria-invalid') && input.includes('useId'));
check('U-2: mata password 44px', input.includes('h-11 w-11'));

/* --- Header/kanban/favorit/MEET --- */
const crm = read('components/crm/CrmClient.tsx');
check('header CRM: aksi sekunder menu ⋮ di HP',
  crm.includes('Menu CRM lainnya') && crm.includes('hidden flex-wrap gap-2 lg:flex'));
const inbox = read('components/inbox/InboxClient.tsx');
check('header Inbox membungkus + dvh', inbox.includes('flex-wrap items-center justify-between') && inbox.includes('100dvh'));
const kanban = read('components/crm/KanbanClient.tsx');
check('kanban: pilihan Pindah ke tahap (sentuh/keyboard)', kanban.includes('Pindah ke tahap'));
const fav = read('components/layout/SidebarFavoritesModal.tsx');
check('favorit: tombol naik/turun sentuh', fav.includes('moveBy(index, -1)') && fav.includes('moveBy(index, 1)'));
const meet = read('components/meet/MeetingRoom.tsx');
check('MEET: pesan pengguna tanpa NAT/CGNAT/signaling',
  !/NAT\/firewall|CGNAT|Koneksi signaling/.test(meet));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
