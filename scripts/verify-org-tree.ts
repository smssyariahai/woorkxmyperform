// Verifikasi Fase 2 mode Struktur — headless, murni fungsi (tanpa DB/HTTP):
// buildOrgTree() di lib/kantor/org-tree.ts — logika yang SAMA dengan yang
// dipakai komponen OrgChart.
//
// Kasus:
//  1. Tree bertingkat root → anak → cucu (tautan + depth benar)
//  2. Banyak root → satu pohon per root
//  3. Agent tanpa atasan (reportsToId null) = root
//  4. Orphan: reportsToId menunjuk id yang tidak ada → keranjang orphans
//  5. Siklus 2-simpul diputus aman (tidak crash, tercatat di cycles)
//  6. Siklus 3-simpul diputus aman
//  7. Menunjuk diri sendiri → jadi root, bukan infinite loop
//  8. Agent nonaktif: dirinya + subtree ikut ditandai (inInactiveBranch)
//  9. Urutan anak mengikuti urutan input
// 10. Array kosong → hasil kosong, tidak crash
// 11. Id duplikat → kemunculan pertama menang, tidak crash
//
// Dijalankan:
//   npx tsx scripts/verify-org-tree.ts
import { buildOrgTree, type OrgTreeAgentInput } from '../lib/kantor/org-tree';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const mk = (
  id: string,
  extra: Partial<OrgTreeAgentInput> = {},
): OrgTreeAgentInput => ({
  id,
  name: `Agent ${id}`,
  role: 'Peran uji',
  avatarColor: '#007AFD',
  isEnabled: true,
  reportsToId: null,
  departmentName: null,
  ...extra,
});

function main() {
  // 1. Tree bertingkat root → anak → cucu.
  {
    const t = buildOrgTree([
      mk('cucu', { reportsToId: 'anak' }),
      mk('anak', { reportsToId: 'root' }),
      mk('root'),
    ]);
    const root = t.roots[0];
    check(
      '1a. root tunggal di atas',
      t.roots.length === 1 && root?.agent.id === 'root' && root.depth === 0,
      `roots=${t.roots.map((r) => r.agent.id).join(',')}`,
    );
    const anak = root?.children[0];
    check(
      '1b. anak di bawah root (depth 1)',
      anak?.agent.id === 'anak' && anak.depth === 1,
      `anak=${anak?.agent.id} depth=${anak?.depth}`,
    );
    const cucu = anak?.children[0];
    check(
      '1c. cucu di bawah anak (depth 2)',
      cucu?.agent.id === 'cucu' && cucu.depth === 2,
      `cucu=${cucu?.agent.id} depth=${cucu?.depth}`,
    );
    check('1d. tanpa orphan/siklus', t.orphans.length === 0 && t.cycles.length === 0);
  }

  // 2. Banyak root → satu pohon per root.
  {
    const t = buildOrgTree([mk('r1'), mk('r2'), mk('r3'), mk('a1', { reportsToId: 'r2' })]);
    check(
      '2. 3 root = 3 pohon terpisah',
      t.roots.length === 3 &&
        t.roots.map((r) => r.agent.id).join(',') === 'r1,r2,r3' &&
        t.roots[1].children.length === 1 &&
        t.roots[1].children[0].agent.id === 'a1',
      `roots=${t.roots.map((r) => r.agent.id).join(',')}`,
    );
  }

  // 3. Agent tanpa atasan (reportsToId null / undefined) = root.
  {
    const t = buildOrgTree([
      mk('x', { reportsToId: null }),
      mk('y', { reportsToId: undefined }),
    ]);
    check('3. tanpa atasan = root', t.roots.length === 2 && t.orphans.length === 0);
  }

  // 4. Orphan: reportsToId menunjuk id yang tidak ada.
  {
    const t = buildOrgTree([
      mk('o1', { reportsToId: 'hilang' }),
      mk('o2', { reportsToId: 'o1' }),
      mk('r'),
    ]);
    check(
      '4a. orphan masuk keranjang orphans (bukan root, bukan hilang)',
      t.orphans.length === 1 && t.orphans[0].agent.id === 'o1',
      `orphans=${t.orphans.map((o) => o.agent.id).join(',')}`,
    );
    check(
      '4b. anak orphan tetap menempel di bawahnya',
      t.orphans[0]?.children.length === 1 && t.orphans[0].children[0].agent.id === 'o2',
    );
    check('4c. root asli tidak terganggu', t.roots.length === 1 && t.roots[0].agent.id === 'r');
  }

  // 5. Siklus 2-simpul diputus aman.
  {
    const t = buildOrgTree([mk('a', { reportsToId: 'b' }), mk('b', { reportsToId: 'a' })]);
    check(
      '5a. siklus 2-simpul tidak crash + tercatat',
      t.cycles.length === 1 && t.cycles[0].length === 2,
      `cycles=${JSON.stringify(t.cycles)}`,
    );
    check(
      '5b. satu simpul siklus diangkat jadi root, satunya jadi anak',
      t.roots.length === 1 && t.roots[0].children.length === 1,
      `roots=${t.roots.map((r) => r.agent.id).join(',')}`,
    );
  }

  // 6. Siklus 3-simpul diputus aman.
  {
    const t = buildOrgTree([
      mk('a', { reportsToId: 'c' }),
      mk('b', { reportsToId: 'a' }),
      mk('c', { reportsToId: 'b' }),
    ]);
    check(
      '6. siklus 3-simpul diputus aman (1 siklus, 1 root, rantai 3)',
      t.cycles.length === 1 &&
        t.cycles[0].length === 3 &&
        t.roots.length === 1 &&
        t.roots[0].children.length === 1 &&
        t.roots[0].children[0].children.length === 1,
      `cycles=${JSON.stringify(t.cycles)} roots=${t.roots.length}`,
    );
  }

  // 7. Menunjuk diri sendiri → root, bukan infinite loop.
  {
    const t = buildOrgTree([mk('s', { reportsToId: 's' }), mk('r')]);
    check(
      '7. self-reference jadi root',
      t.roots.length === 2 && t.cycles.length === 0 && t.orphans.length === 0,
      `roots=${t.roots.map((r) => r.agent.id).join(',')}`,
    );
  }

  // 8. Agent nonaktif: dirinya + subtree ikut ditandai.
  {
    const t = buildOrgTree([
      mk('boss', { isEnabled: false }),
      mk('anak', { reportsToId: 'boss' }),
      mk('cucu', { reportsToId: 'anak' }),
      mk('solo', { isEnabled: false }),
      mk('sehat'),
    ]);
    const boss = t.roots.find((r) => r.agent.id === 'boss');
    check(
      '8a. node nonaktif ditandai',
      boss?.inInactiveBranch === true,
    );
    check(
      '8b. anak atasan nonaktif ikut ditandai',
      boss?.children[0]?.inInactiveBranch === true,
    );
    check(
      '8c. cucu atasan nonaktif ikut ditandai',
      boss?.children[0]?.children[0]?.inInactiveBranch === true,
    );
    const solo = t.roots.find((r) => r.agent.id === 'solo');
    check('8d. root nonaktif tanpa anak ditandai', solo?.inInactiveBranch === true);
    const sehat = t.roots.find((r) => r.agent.id === 'sehat');
    check('8e. rantai aktif tidak ikut ditandai', sehat?.inInactiveBranch === false);
  }

  // 9. Urutan anak mengikuti urutan input.
  {
    const t = buildOrgTree([
      mk('root'),
      mk('z', { reportsToId: 'root' }),
      mk('m', { reportsToId: 'root' }),
      mk('a', { reportsToId: 'root' }),
    ]);
    check(
      '9. urutan anak = urutan input',
      t.roots[0]?.children.map((c) => c.agent.id).join(',') === 'z,m,a',
      t.roots[0]?.children.map((c) => c.agent.id).join(','),
    );
  }

  // 10. Array kosong.
  {
    const t = buildOrgTree([]);
    check(
      '10. array kosong → hasil kosong',
      t.roots.length === 0 && t.orphans.length === 0 && t.cycles.length === 0,
    );
  }

  // 11. Id duplikat → kemunculan pertama menang.
  {
    const t = buildOrgTree([
      mk('d', { name: 'Pertama' }),
      mk('d', { name: 'Kedua' }),
    ]);
    check(
      '11. id duplikat: pertama menang',
      t.roots.length === 1 && t.roots[0].agent.name === 'Pertama',
      `roots=${t.roots.length} name=${t.roots[0]?.agent.name}`,
    );
  }

  console.log(`[verify-org-tree] selesai: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main();
