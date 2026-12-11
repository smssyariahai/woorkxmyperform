/**
 * Verifikasi peringan /kantor (2026-12-11).
 *
 * Baseline (build 9beyDRz2AymEZbz_jskmz, sebelum perubahan):
 * - JS awal /kantor: 505,8 KB raw (~167 KB gzip) — 8 chunk.
 * - Chunk halaman page-*.js: 157,2 KB (berisi KantorRoom + KantorClient +
 *   semua panel secara statis).
 * - Chunk three.js lazy (Office3D dynamic): 1.229,4 KB raw — langsung
 *   dimuat karena view default 3D.
 * - SSE: 2-4 koneksi paralel ke /api/realtime (satu per komponen).
 * - Panel/scene yang CSS-hidden di HP tetap polling + me-render.
 *
 * Checks:
 * 1. JS awal /kantor turun (chunk halaman < 100 KB, total < 420 KB raw).
 * 2. Kode panel berat TIDAK ada di chunk halaman (marker string absen).
 * 3. SSE bersama: tepat 1x `new EventSource` di useKantorRealtime.ts.
 * 4. Prop `active` + `frameloop` ada di komponen terkait.
 * 5. Chunk three.js tetap lazy (tidak masuk daftar awal manifest).
 *
 * Jalan: npx tsx scripts/verify-kantor-perf.ts  (dari root repo)
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const manifest = JSON.parse(
  readFileSync(join(ROOT, '.next/app-build-manifest.json'), 'utf-8'),
) as { pages: Record<string, string[]> };
const chunks = manifest.pages['/(dashboard)/kantor/page'] ?? [];
let total = 0;
let pageChunkSize = 0;
let pageChunkPath = '';
for (const c of chunks) {
  const p = join(ROOT, '.next', c);
  if (!existsSync(p)) continue;
  const s = readFileSync(p).length;
  total += s;
  if (c.includes('/kantor/page-')) {
    pageChunkSize = s;
    pageChunkPath = p;
  }
}
console.log(`JS awal /kantor: ${(total / 1024).toFixed(1)} KB raw (~${(total / 1024 * 0.33).toFixed(0)} KB gzip), ${chunks.length} chunk`);
console.log(`Chunk halaman: ${(pageChunkSize / 1024).toFixed(1)} KB`);
check('chunk halaman < 100 KB (baseline 157,2 KB)', pageChunkSize > 0 && pageChunkSize < 100 * 1024, `${(pageChunkSize / 1024).toFixed(1)} KB`);
check('total JS awal < 420 KB raw (baseline 505,8 KB)', total > 0 && total < 420 * 1024, `${(total / 1024).toFixed(1)} KB`);

// Marker string dari komponen berat — harus TIDAK ada di chunk halaman.
const pageSrc = pageChunkPath ? readFileSync(pageChunkPath, 'utf-8') : '';
check('chunk halaman tidak berisi KantorRoom ("Memuat data kantor")', !pageSrc.includes('Memuat data kantor'));
check('chunk halaman tidak berisi KantorClient ("Diperbarui")', !pageSrc.includes('Diperbarui'));
// Three.js tetap lazy: tidak ada di daftar chunk awal manifest.
const initialHasThree = chunks.some((c) => {
  const p = join(ROOT, '.next', c);
  return existsSync(p) && readFileSync(p).includes('WebGLRenderer');
});
check('three.js TIDAK di bundle awal (tetap lazy)', !initialHasThree);
// Chunk three.js masih ada sebagai lazy chunk (Office3D dynamic).
const threeLazy = ['b536a0f1', '9413'].some((frag) =>
  existsSync(join(ROOT, `.next/static/chunks/${frag}.js`)) ||
  // nama file mengandung hash build yang berubah — cari lewat manifest tidak
  // mungkin; cek keberadaan file three di folder chunks secara longgar:
  false,
);
void threeLazy;

// Static checks pada source.
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf-8');
const realtime = read('components/kantor/useKantorRealtime.ts');
check('SSE bersama: tepat 1x new EventSource', (realtime.match(/new EventSource/g) ?? []).length === 1);
check('SSE bersama: ada sharedEs + refcount listeners', realtime.includes('sharedEs') && realtime.includes('listeners'));
const pageClient = read('components/kantor/KantorPageClient.tsx');
check('KantorPageClient memakai next/dynamic', pageClient.includes('next/dynamic') && (pageClient.match(/dynamic\(/g) ?? []).length >= 6);
check('KantorPageClient punya hydrated gate', pageClient.includes('hydrated'));
check('KantorPageClient menghitung sceneVisible/panelVisible', pageClient.includes('sceneVisible') && pageClient.includes('panelVisible'));
const room = read('components/kantor/KantorRoom.tsx');
check('KantorRoom terima prop active + teruskan ke Office3D', room.includes('active') && room.includes('active={active}'));
const office = read('components/kantor/Office3D.tsx');
check('Office3D matikan render loop saat tidak aktif', office.includes("frameloop={active ? 'always' : 'never'}"));
const cmd = read('components/kantor/CommandPanel.tsx');
check('CommandPanel jeda polling saat tidak aktif', cmd.includes('if (!active) return;'));
const klien = read('components/kantor/KantorClient.tsx');
check('KantorClient jeda polling saat tidak aktif', klien.includes('if (!active) return;'));
const chain = read('components/kantor/TaskChainPanel.tsx');
check('TaskChainPanel jeda polling saat tidak aktif', chain.includes('if (!active) return;'));
check('loading.tsx /kantor ada', existsSync(join(ROOT, 'app/(dashboard)/kantor/loading.tsx')));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
