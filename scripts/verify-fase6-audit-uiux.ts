/**
 * Verifikasi Fase 6 (terakhir) audit UI/UX (2026-12-16) yang bisa diuji
 * tanpa browser: kartu mobile tabel inti, sidebar/topbar/drawer,
 * control bar MEET, ConfirmDialog admin (tanpa confirm() bawaan),
 * sapuan kontras/teks kecil/target sentuh, state admin, landing.
 *
 * Jalankan: npx tsx scripts/verify-fase6-audit-uiux.ts
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(root, dir))) {
    const rel = `${dir}/${e}`;
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out);
    else if (rel.endsWith('.tsx')) out.push(rel);
  }
  return out;
}
const allTsx = [...walk('app'), ...walk('components')];
const countIn = (files: string[], re: RegExp) =>
  files.reduce((n, f) => n + (read(f).match(re)?.length ?? 0), 0);

/* --- Kartu mobile tabel inti --- */
const globals = read('app/globals.css');
check('CSS .table-cards: kartu bernomor di HP (counter + data-label)',
  globals.includes('.table-cards') &&
  globals.includes('counter(table-card)') &&
  globals.includes('attr(data-label)') &&
  globals.includes('@media (max-width: 767px)'));
check('CSS kartu: baris colSpan bukan kartu bernomor',
  globals.includes('tr:has(> td[colspan])'));
const cardTables = countIn(allTsx, /table-cards/g);
check('tabel inti memakai table-cards (>=40 tabel)', cardTables >= 40, `=${cardTables}`);
const dataLabels = countIn(allTsx, /data-label=/g);
check('data-label kolom terpasang luas (>=250 sel)', dataLabels >= 250, `=${dataLabels}`);
for (const f of [
  'components/super/TenantsClient.tsx',
  'components/super/RegistrationsClient.tsx',
  'components/super/SubscriptionMonitoringClient.tsx',
  'components/crm/CrmClient.tsx',
  'components/absensi/RecordsTable.tsx',
]) {
  const s = read(f);
  check(`${f.split('/').pop()}: table-cards + data-label`, s.includes('table-cards') && s.includes('data-label='));
}
check('desktop tabel tetap (min-width hanya dinolkan di media HP)',
  globals.includes('.table-cards {\n      min-width: 0 !important;'));

/* --- Target sentuh & checkbox --- */
check('HP: semua tombol min-height 44px (switch dikecualikan)',
  globals.includes("button:not([role='switch'])") && globals.includes('min-height: 44px'));
check('HP: tombol ikon ber-aria-label min-width 44px',
  globals.includes('button[aria-label]') && globals.includes('min-width: 44px'));
check('checkbox/radio 20px', globals.includes("input[type='checkbox']") && globals.includes('width: 20px'));

/* --- Sidebar / topbar / drawer --- */
const sidebar = read('components/layout/Sidebar.tsx');
check('sidebar: item min-h-11 + aria-current + label mode ciut',
  sidebar.includes('min-h-11') && sidebar.includes("aria-current={active ? 'page' : undefined}") &&
  sidebar.includes('aria-label={collapsed ? page.label : undefined}'));
const shell = read('components/layout/AppShell.tsx');
check('shell h-dvh + drawer dialog/Esc/tombol tutup',
  shell.includes('h-dvh') && shell.includes('role="dialog"') &&
  shell.includes("e.key === 'Escape'") && shell.includes('aria-label="Tutup menu"'));
const topbar = read('components/layout/Topbar.tsx');
check('topbar: panel notifikasi tidak meluber HP + ref terpisah',
  topbar.includes('w-[min(340px,calc(100vw-1.5rem))]') && topbar.includes('notifRef'));

/* --- MEET control bar (UI client saja, batch TURN tidak disentuh) --- */
const meet = read('components/meet/MeetingRoom.tsx');
check('MEET: control bar sticky + safe-area + toolbar',
  meet.includes('sticky bottom-0') && meet.includes('env(safe-area-inset-bottom)') &&
  meet.includes('role="toolbar"'));
check('MEET: aria-pressed mic/kamera/tangan/panel',
  (meet.match(/aria-pressed/g)?.length ?? 0) >= 8);
check('MEET: dvh + grid HP 2 kolom',
  meet.includes('100dvh') && meet.includes("'grid-cols-2'"));
check('MEET: teks gelap tidak digelapkan (slate-400 di permukaan gelap tetap)',
  meet.includes('text-slate-400'));

/* --- ConfirmDialog admin --- */
const superFiles = walk('components/super');
const nativeConfirm = superFiles.filter((f) =>
  /(^|[^.\w])confirm\(/.test(read(f).replace(/await confirm\(/g, '')),
);
check('admin/super: tidak ada confirm() bawaan tersisa', nativeConfirm.length === 0, nativeConfirm.join(','));
check('useConfirm promise-based tersedia',
  read('components/ui/useConfirm.tsx').includes('new Promise<boolean>'));
check('ConfirmDialog punya varian primary/danger',
  read('components/ui/modal.tsx').includes("variant?: 'danger' | 'primary'"));

/* --- State admin --- */
check('TableSkeleton bersama tersedia', read('components/ui/states.tsx').includes('export function TableSkeleton'));
const skeletonUsers = superFiles.filter((f) => read(f).includes('<TableSkeleton')).length;
check('halaman admin memakai TableSkeleton (>=8 file)', skeletonUsers >= 8, `=${skeletonUsers}`);

/* --- Sapuan kontras & teks kecil --- */
const lightFiles = allTsx.filter(
  (f) => !f.startsWith('components/meet/') && !f.startsWith('components/kantor/') && !f.startsWith('app/meet/'),
);
const bareSlate400 = lightFiles.reduce((n, f) => {
  return n + read(f).split('\n').filter((l) =>
    /(?<!dark:)text-slate-400/.test(l) &&
    !/bg-(slate-8|slate-9|black|brand-900)/.test(l.replace(/dark:(hover:)?bg-\S+/g, '')),
  ).length;
}, 0);
check('slate-400 polos di permukaan terang hampir habis (<=2)', bareSlate400 <= 2, `=${bareSlate400}`);
const tinyText = countIn(
  lightFiles.filter((f) => !f.startsWith('components/marketing/') && !f.startsWith('components/calendar/')),
  /text-\[(?:8|8\.5|9|9\.5|10|10\.5|11)px\]/g,
);
check('teks <=11px di area inti habis', tinyText === 0, `=${tinyText}`);

/* --- Kantor, E-Sign, landing, register, profil, error --- */
const kantor = read('components/kantor/KantorPageClient.tsx');
check('kantor: tab min-h-11 + aria-label ikon HP',
  kantor.includes('min-h-11') && kantor.includes('aria-label="Kelola Agent"') &&
  kantor.includes('aria-label="Musala dan Briefing"'));
const esign = read('components/esign/EsignList.tsx');
check('E-Sign: baris tabel bisa dibuka keyboard',
  esign.includes('tabIndex={0}') && esign.includes("e.key === 'Enter'"));
const enamCss = read('components/marketing/enam-dunia/enam-dunia.css');
check('landing Enam Dunia: dot 44px + menu mobile ada',
  enamCss.includes('.stage-dots button{width:44px;height:44px') && enamCss.includes('.mobile-menu'));
check('register: bahasa awam (tanpa tier/storage/Akun Master di label)',
  !read('components/auth/RegistrationForm.tsx').includes('Info Akun Master') &&
  !read('components/auth/RegistrationForm.tsx').includes('Pilih tier') &&
  !read('components/auth/PublicCompanyWizard.tsx').includes('Email Akun Master'));
check('profil: autocomplete nama/telepon/email',
  read('components/settings/ProfileClient.tsx').includes('autoComplete="tel"') &&
  read('components/settings/ProfileClient.tsx').includes('autoComplete="name"'));
check('error boundary: pesan mentah hanya di non-produksi (U-7)',
  read('app/(dashboard)/error.tsx').includes("process.env.NODE_ENV !== 'production'"));
check('absensi: judul Absensi + role tab',
  read('components/absensi/AttendanceClient.tsx').includes('>Absensi</h1>') &&
  read('components/absensi/AttendanceClient.tsx').includes('role="tablist"'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
