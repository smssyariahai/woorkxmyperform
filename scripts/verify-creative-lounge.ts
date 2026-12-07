/**
 * Verifikasi furnitur Creative Lounge lantai 3 (skrip, bukan UI):
 * ruangan bekas dorm yang diisi 2026-12-06 — sudut TV barat, sudut sofa
 * timur, runner + beanbag di tengah, tanaman + wordmark dinding utara.
 *
 * ATURAN 2026-12-06 (perintah user): TIDAK ADA YANG BOLEH TIDUR di
 * ruangan ini — tidur HANYA di kasur mess. Jadi skrip ini TIDAK lagi
 * memeriksa kotak badan berbaring / jalur jalan ke rest spot (dihapus);
 * yang dijaga sekarang: setiap furnitur di dalam batas ruangan
 * (x minX–0,4; z −5,2–−0,3), furnitur tidak saling menumpuk (kecuali
 * pasangan yang memang menempel — lihat ALLOWED_OVERLAP), runner tetap
 * di strip tengah (z −3,15–−2,35), wordmark muat di dinding utara.
 *
 * Dijalankan: `npx tsx scripts/verify-creative-lounge.ts` — exit 0 bila
 * semua cek lolos, exit 1 bila ada yang gagal. TIDAK mengubah data / DB /
 * file lain. Posisi furnitur di sini DICERMINKAN dari TopFloor di
 * environment.tsx (rumus yang sama, dari `creativeLoungeGeometry`) —
 * bila scene diubah, cerminkan juga di sini.
 */
import {
  createLayout,
  creativeLoungeGeometry,
  floor3Rooms,
  type OfficeLayout,
  type Vec3,
} from '../components/kantor/scene/office3d-layout'

const PARTITION_X = 0.4
const MIN_Z = -5.2
const MAX_Z_BEDROOM = -0.3

let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

type Rect = { x1: number; x2: number; z1: number; z2: number }
const overlaps = (a: Rect, b: Rect) => a.x1 < b.x2 && a.x2 > b.x1 && a.z1 < b.z2 && a.z2 > b.z1
const rect = (x: number, z: number, hx: number, hz: number): Rect => ({ x1: x - hx, x2: x + hx, z1: z - hz, z2: z + hz })

/** Pasangan furnitur yang memang menempel (bukan tabrakan): meja samping
 *  menempel ujung sofa; tanaman tenggara bersisian dengan meja samping
 *  selatan (kotak cek ±0,3 konservatif — pot aslinya Ø~0,5). */
const ALLOWED_OVERLAP = new Set([
  'side table sofa utara|sofa timur',
  'side table sofa selatan|sofa timur',
  'plant tenggara|side table sofa selatan',
])

/** Posisi furnitur persis seperti TopFloor (environment.tsx). */
function furniture(layout: OfficeLayout): { name: string; box: Rect; flat?: boolean }[] {
  const { minX, minZ } = layout.building
  const lounge = creativeLoungeGeometry(layout.building, layout.restSpots)
  const items: { name: string; box: Rect; flat?: boolean }[] = [
    // Perabot lama (sudah ada sebelum 2026-12-06) — ikut dicek.
    { name: 'sofa timur', box: rect(-0.35, -2.4, 0.45, 1.2) },
    { name: 'bookshelf barat', box: rect(minX + 0.3, -4.4, 0.2, 0.7) },
    { name: 'whiteboard', box: rect(-0.5, minZ + 0.3, 0.7, 0.05) },
    // Sudut TV barat (baru).
    { name: 'armchair TV 1', box: rect(minX + 1.1, -1.6, 0.45, 0.45) },
    { name: 'armchair TV 2', box: rect(minX + 1.1, -3.2, 0.45, 0.45) },
    { name: 'side table TV', box: rect(minX + 1.1, -2.4, 0.32, 0.32) },
    { name: 'plant barat-daya', box: rect(minX + 0.6, -0.7, 0.3, 0.3) },
    // Sudut sofa timur (baru).
    { name: 'side table sofa utara', box: rect(-0.35, -3.55, 0.32, 0.32) },
    { name: 'side table sofa selatan', box: rect(-0.35, -1.25, 0.32, 0.32) },
    { name: 'plant tenggara', box: rect(0.05, -0.65, 0.3, 0.3) },
    { name: 'floor cushion whiteboard', box: rect(-0.5, -4.25, 0.28, 0.28) },
    // Tengah: beanbag di strip tengah (baru) — setengah lebar 0,35 =
    // penampang beanbag (bola r 0,42), bukan 0,45 (lebar maks di lantai).
    ...lounge.beanColumns.map((x, i) => ({ name: `beanbag ${i + 1}`, box: rect(x, -2.75, 0.35, 0.35) })),
    // Dinding utara: tanaman di tiap lane genap (baru).
    ...lounge.northPlantXs.map((x) => ({ name: `plant utara x=${x}`, box: rect(x, -4.9, 0.3, 0.3) })),
    // Runner karpet (datar — hanya cek batas, bukan tabrakan).
    { name: 'runner karpet', box: rect(lounge.centerX, -2.75, (lounge.x2 - lounge.x1) / 2, 0.35), flat: true },
  ]
  return items
}

function verify(agentCount: number) {
  console.log(`\n== ${agentCount} agent ==`)
  const layout = createLayout(agentCount)
  const { minX } = layout.building
  const rooms = floor3Rooms(layout.building)
  const bedroom: Rect = { x1: minX, x2: PARTITION_X, z1: MIN_Z, z2: MAX_Z_BEDROOM }
  check('bedroom = zona lounge', rooms.bedroom.minX === minX && rooms.bedroom.maxX === PARTITION_X)
  const lounge = creativeLoungeGeometry(layout.building, layout.restSpots)
  const items = furniture(layout)
  console.log(`  gedung minX=${minX}, kolom grid=${lounge.restColumns.length}, furnitur=${items.length}`)
  for (const item of items) {
    const b = item.box
    check(`${item.name} di dalam ruangan`, b.x1 >= bedroom.x1 - 0.01 && b.x2 <= bedroom.x2 + 0.01 && b.z1 >= bedroom.z1 - 0.01 && b.z2 <= bedroom.z2 + 0.01, JSON.stringify(b))
  }
  // Furnitur tidak saling menumpuk (kecuali pasangan yang memang menempel).
  const solid = items.filter((i) => !i.flat)
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]
      const b = solid[j]
      const key = [a.name, b.name].sort().join('|')
      if (ALLOWED_OVERLAP.has(key)) continue
      check(`${a.name} tidak menumpuk ${b.name}`, !overlaps(a.box, b.box), `${JSON.stringify(a.box)} vs ${JSON.stringify(b.box)}`)
    }
  }
  // Runner harus tepat di strip tengah (z −3,15–−2,35).
  const runner = items.find((i) => i.name === 'runner karpet')!
  check('runner di strip tengah', runner.box.z1 >= -3.15 && runner.box.z2 <= -2.35, JSON.stringify(runner.box))
  // Wordmark harus muat di dinding utara (di dalam rentang x ruangan).
  check('wordmark muat di dinding utara', lounge.centerX - lounge.wordmarkWidth / 2 >= minX && lounge.centerX + lounge.wordmarkWidth / 2 <= PARTITION_X)
}

for (const n of [16, 6, 1]) verify(n)

console.log(failures === 0 ? '\nSEMUA CEK LOLOS' : `\n${failures} CEK GAGAL`)
process.exit(failures === 0 ? 0 : 1)
