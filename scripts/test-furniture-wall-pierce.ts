/**
 * Uji furnitur tembus tembok (headless, geometri murni).
 *
 * Untuk SETIAP furnitur di SEMUA lantai/ruangan (kantor L1–L3 + mess),
 * periksa apakah ada kotaknya (AABB hasil rotasi kelipatan 90°) yang
 * berpotongan dengan volume tembok/kaca mana pun, lebih dari 2 cm masuk
 * ke dalam tembok = TEMBUS. Barang yang memang menempel di dinding
 * (plang, AC, TV, neon) TIDAK dihitung tembus bila hanya menempel di
 * permukaan (<= 2 cm). Barang melayang (alas > 2 cm dari lantai) juga
 * dilaporkan terpisah.
 *
 * Posisi furnitur di sini MENCERMINKAN JSX di components/kantor/scene/
 * (environment.tsx, residence.tsx, props.tsx, branding.tsx) + posisi
 * turunan dari office3d-layout.ts (createLayout(16) = gedung produksi
 * 16 agent, minX -22,5). Bila JSX berubah, samakan file ini.
 *
 * Dijalankan: `npx tsx scripts/test-furniture-wall-pierce.ts`
 * exit 0 bila 0 tembus + 0 melayang, exit 1 bila ada temuan.
 * TIDAK mengubah data / DB / file lain.
 */
import {
  BALCONY,
  BATHROOM,
  CARROM,
  FLOOR_HEIGHT,
  GAME_ROOM,
  LESEHAN_TABLE,
  LIFT,
  MUSALA,
  PARTITION_X,
  RESIDENCE,
  BALCONY3_TABLE,
  HAMMOCK3,
  createLayout,
  creativeLoungeGeometry,
  floor3Rooms,
  residenceBeds,
  restroomSpots,
  type OfficeLayout,
  type Vec3,
} from '../components/kantor/scene/office3d-layout'

const TOL_M = 0.02 // > 2 cm masuk ke tembok = tembus
let failures = 0
const fail = (msg: string) => {
  // eslint-disable-next-line no-console
  console.log(`FAIL  ${msg}`)
  failures += 1
}
const pass = (msg: string) => {
  // eslint-disable-next-line no-console
  console.log(`PASS  ${msg}`)
}

// ---------------------------------------------------------------------------
// Model dinding: AABB + sumbu tipis ('x' | 'z'). Tembok solid 0,25 m,
// kaca 0,05 m, dinding shaft lift 0,12 m.
// ---------------------------------------------------------------------------
interface Wall {
  id: string
  floor: string
  x0: number; x1: number
  y0: number; y1: number
  z0: number; z1: number
  thin: 'x' | 'z'
}
const walls: Wall[] = []
const addWall = (id: string, floor: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, thin: 'x' | 'z') => {
  walls.push({ id, floor, x0, x1, y0, y1, z0, z1, thin })
}
/** Dinding sepanjang x (z = const), tebal 0,25, y0..y1. */
const wallX = (id: string, floor: string, z: number, xa: number, xb: number, y0: number, y1: number) =>
  addWall(id, floor, Math.min(xa, xb) - 0.125, Math.max(xa, xb) + 0.125, y0, y1, z - 0.125, z + 0.125, 'z')
/** Dinding sepanjang z (x = const), tebal 0,25, y0..y1. */
const wallZ = (id: string, floor: string, x: number, za: number, zb: number, y0: number, y1: number) =>
  addWall(id, floor, x - 0.125, x + 0.125, y0, y1, Math.min(za, zb) - 0.125, Math.max(za, zb) + 0.125, 'x')
/** Kaca sepanjang x, tebal 0,05. */
const glassX = (id: string, floor: string, z: number, xa: number, xb: number, y0: number, y1: number) =>
  addWall(id, floor, Math.min(xa, xb), Math.max(xa, xb), y0, y1, z - 0.025, z + 0.025, 'z')
/** Kaca sepanjang z, tebal 0,05. */
const glassZ = (id: string, floor: string, x: number, za: number, zb: number, y0: number, y1: number) =>
  addWall(id, floor, x - 0.025, x + 0.025, y0, y1, Math.min(za, zb), Math.max(za, zb), 'x')

const B = { minX: -22.5, maxX: 9.5, minZ: -5.2, maxZ: 4.2 } // gedung 16 agent
const H = 2.6 // tinggi dinding per lantai

// ----- Lantai 1 (y 0..2.6) -----
wallX('L1-utara', 'L1', B.minZ, B.minX, B.maxX, 0, H)
wallZ('L1-barat', 'L1', B.minX, B.minZ, B.maxZ, 0, H)
wallZ('L1-timur-seg1', 'L1', B.maxX, B.minZ, -4.4, 0, 1.1)
glassZ('L1-timur-kaca-seg1', 'L1', B.maxX, B.minZ, -4.4, 1.1, 2.4)
wallZ('L1-timur-seg2', 'L1', B.maxX, -3.0, B.maxZ, 0, 1.1)
glassZ('L1-timur-kaca-seg2', 'L1', B.maxX, -3.0, GAME_ROOM.maxZ, 1.1, 2.4)
wallX('L1-depan-seg1', 'L1', B.maxZ, B.minX, 4.9, 0, 0.55)
wallX('L1-depan-seg2', 'L1', B.maxZ, 6.7, B.maxX, 0, 0.55)
wallZ('L1-partisi', 'L1', PARTITION_X, B.minZ, -0.5, 0, 0.9)
glassZ('L1-partisi-kaca', 'L1', PARTITION_X, B.minZ, -0.5, 0.9, 2.4)
// Ruang meeting (-13..-3.2, 0.95..4.2)
wallZ('L1-meeting-timur', 'L1', -3.2, 0.95, 4.2, 0, 0.9)
glassZ('L1-meeting-timur-kaca', 'L1', -3.2, 0.95, 4.2, 0.9, 2.4)
wallZ('L1-meeting-barat', 'L1', -13, 0.95, 4.2, 0, 0.9)
glassZ('L1-meeting-barat-kaca', 'L1', -13, 0.95, 4.2, 0.9, 2.4)
wallX('L1-meeting-utara-seg1', 'L1', 0.95, -13, -4.6, 0, 0.9)
wallX('L1-meeting-utara-seg2', 'L1', 0.95, -3.7, -3.2, 0, 0.9)
glassX('L1-meeting-utara-kaca1', 'L1', 0.95, -13, -4.6, 0.9, 2.4)
glassX('L1-meeting-utara-kaca2', 'L1', 0.95, -3.7, -3.2, 0.9, 2.4)
// Musala (-3.2..0.4, 1.0..4.15)
wallX('L1-musala-utara-seg1', 'L1', MUSALA.minZ, MUSALA.minX, -1.05, 0, 0.9)
wallX('L1-musala-utara-seg2', 'L1', MUSALA.minZ, -0.15, MUSALA.maxX, 0, 0.9)
glassX('L1-musala-utara-kaca1', 'L1', MUSALA.minZ, MUSALA.minX, -1.05, 0.9, 2.4)
glassX('L1-musala-utara-kaca2', 'L1', MUSALA.minZ, -0.15, MUSALA.maxX, 0.9, 2.4)
wallZ('L1-musala-timur', 'L1', MUSALA.maxX, MUSALA.minZ, MUSALA.maxZ, 0, 0.9)
glassZ('L1-musala-timur-kaca', 'L1', MUSALA.maxX, MUSALA.minZ, MUSALA.maxZ, 0.9, 2.4)
// Game room (9.5..15.5, -5.2..0.6)
wallX('L1-game-utara', 'L1', GAME_ROOM.minZ, GAME_ROOM.minX, GAME_ROOM.maxX, 0, H)
wallZ('L1-game-timur', 'L1', GAME_ROOM.maxX, GAME_ROOM.minZ, GAME_ROOM.maxZ, 0, H)
wallX('L1-game-selatan', 'L1', GAME_ROOM.maxZ, GAME_ROOM.minX, GAME_ROOM.maxX, 0, 0.55)
// Shaft lift (semua lantai; y diisi per lantai di bawah)
const liftShaftWalls = (floor: string, baseY: number) => {
  addWall(`shaft-barat-seg1`, floor, LIFT.minX - 0.06, LIFT.minX + 0.06, baseY, baseY + H, LIFT.minZ, 3.1, 'x')
  addWall(`shaft-barat-seg2`, floor, LIFT.minX - 0.06, LIFT.minX + 0.06, baseY, baseY + H, 4.0, LIFT.maxZ, 'x')
  addWall(`shaft-barat-ambang`, floor, LIFT.minX - 0.06, LIFT.minX + 0.06, baseY + 2.1, baseY + H, 3.1, 4.0, 'x')
  addWall(`shaft-timur`, floor, LIFT.maxX - 0.12, LIFT.maxX, baseY, baseY + H, LIFT.minZ, LIFT.maxZ, 'x')
  addWall(`shaft-utara`, floor, LIFT.minX, LIFT.maxX, baseY, baseY + H, LIFT.minZ, LIFT.minZ + 0.12, 'z')
  addWall(`shaft-selatan`, floor, LIFT.minX, LIFT.maxX, baseY, baseY + H, LIFT.maxZ - 0.12, LIFT.maxZ, 'z')
}
liftShaftWalls('L1', 0)

// ----- Lantai 2 (y 2.8..5.4) -----
wallX('L2-utara', 'L2', B.minZ, B.minX, B.maxX, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('L2-barat', 'L2', B.minX, B.minZ, B.maxZ, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('L2-timur', 'L2', B.maxX, B.minZ, B.maxZ, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('L2-depan', 'L2', B.maxZ, B.minX, B.maxX, FLOOR_HEIGHT, FLOOR_HEIGHT + 0.55)
glassX('L2-depan-kaca', 'L2', B.maxZ, B.minX, B.maxX, FLOOR_HEIGHT + 0.55, FLOOR_HEIGHT + 2.2)
liftShaftWalls('L2', FLOOR_HEIGHT)

// ----- Lantai 3 (y 5.6..8.2) -----
const F3 = 2 * FLOOR_HEIGHT
wallX('L3-utara', 'L3', B.minZ, B.minX, B.maxX, F3, F3 + H)
wallZ('L3-barat', 'L3', B.minX, B.minZ, B.maxZ, F3, F3 + H)
wallZ('L3-timur', 'L3', B.maxX, B.minZ, B.maxZ, F3, F3 + H)
wallX('L3-depan-seg1', 'L3', B.maxZ, B.minX, 6.2, F3, F3 + 0.3)
wallX('L3-depan-seg2', 'L3', B.maxZ, 7.4, B.maxX, F3, F3 + 0.3)
glassX('L3-depan-kaca1', 'L3', B.maxZ, B.minX, 6.2, F3 + 0.3, F3 + 2.2)
glassX('L3-depan-kaca2', 'L3', B.maxZ, 7.4, B.maxX, F3 + 0.3, F3 + 2.2)
liftShaftWalls('L3', F3)
// Dinding timur Creative Lounge / dorm (x 0.4, z -5.2..-0.3)
wallZ('L3-lounge-timur', 'L3', PARTITION_X, B.minZ, -0.3, F3, F3 + 0.9)
glassZ('L3-lounge-timur-kaca', 'L3', PARTITION_X, B.minZ, -0.3, F3 + 0.9, F3 + 2.4)
// Kamar mandi L3 (7.6..9.5, -5.2..-2.6)
wallZ('L3-bathroom-barat', 'L3', BATHROOM.minX, BATHROOM.minZ, BATHROOM.maxZ, F3, F3 + 1.9)
wallX('L3-bathroom-selatan-seg1', 'L3', BATHROOM.maxZ, BATHROOM.minX, 8.0, F3, F3 + 1)
wallX('L3-bathroom-selatan-seg2', 'L3', BATHROOM.maxZ, 8.9, BATHROOM.maxX, F3, F3 + 1)
// Ruang eksekutif: DoorWall z 0.4 + pemisah
const doorWallZ = (id: string, x1: number, x2: number, doorCx: number) => {
  wallX(`${id}-seg1`, 'L3', 0.4, x1, doorCx - 0.45, F3, F3 + H)
  wallX(`${id}-seg2`, 'L3', 0.4, doorCx + 0.45, x2, F3, F3 + H)
}
doorWallZ('L3-cc-utara', -22.5, -14.943, -18.7215)
doorWallZ('L3-ceo-utara', -14.943, -7.615, -11.279)
doorWallZ('L3-spm-utara', -7.615, 0.4, -3.6075)
doorWallZ('L3-legal-utara', 0.4, 4.2, 2.3)
wallZ('L3-pemisah-cc-ceo', 'L3', -14.943, 0.4, 4.2, F3, F3 + H)
wallZ('L3-pemisah-ceo-spm', 'L3', -7.615, 0.4, 4.2, F3, F3 + H)
wallZ('L3-pemisah-spm-legal', 'L3', 0.4, 0.4, 4.2, F3, F3 + H)
wallZ('L3-legal-timur', 'L3', 4.2, 0.4, 2.95, F3, F3 + H)
wallX('L3-legal-selatan', 'L3', 2.95, 0.4, 4.2, F3, F3 + H)
// Executive meeting room (5.4..9.5, 0.4..2.95) — diperlebar ke timur
// 2026-12-10: sisi timur = dinding luar gedung (x 9,5), kaca timur lama
// (x 8,5) dihapus; perabot ikut geser +0,5 m ke timur.
wallX('L3-meeting-utara-seg1', 'L3', 0.4, 5.4, 6.5, F3, F3 + 0.9)
wallX('L3-meeting-utara-seg2', 'L3', 0.4, 7.4, 9.5, F3, F3 + 0.9)
glassX('L3-meeting-utara-kaca1', 'L3', 0.4, 5.4, 6.5, F3 + 0.9, F3 + 2.4)
glassX('L3-meeting-utara-kaca2', 'L3', 0.4, 7.4, 9.5, F3 + 0.9, F3 + 2.4)
wallZ('L3-meeting-barat', 'L3', 5.4, 0.4, 2.95, F3, F3 + 0.9)
glassZ('L3-meeting-barat-kaca', 'L3', 5.4, 0.4, 2.95, F3 + 0.9, F3 + 2.4)
wallX('L3-meeting-selatan', 'L3', 2.95, 5.4, 9.5, F3, F3 + 0.9)
glassX('L3-meeting-selatan-kaca', 'L3', 2.95, 5.4, 9.5, F3 + 0.9, F3 + 2.4)

// ----- Mess / Staff Residence (22..36, -5.2..2) -----
const R = RESIDENCE
// L1
wallX('RES-L1-utara', 'RES-L1', R.minZ, R.minX, R.maxX, 0, H)
wallZ('RES-L1-barat', 'RES-L1', R.minX, R.minZ, R.maxZ, 0, H)
wallZ('RES-L1-timur', 'RES-L1', R.maxX, R.minZ, R.maxZ, 0, H)
wallZ('RES-L1-partisi-x28.5-seg1', 'RES-L1', 28.5, R.minZ, 0.55, 0, H)
wallZ('RES-L1-partisi-x28.5-seg2', 'RES-L1', 28.5, 1.45, R.maxZ, 0, H)
wallX('RES-L1-partisi-z-0.5-seg1', 'RES-L1', -0.5, R.minX, 25.05, 0, H)
wallX('RES-L1-partisi-z-0.5-seg2', 'RES-L1', -0.5, 25.95, 28.5, 0, H)
wallX('RES-L1-partisi-z-0.5-seg3', 'RES-L1', -0.5, 28.5, 30.55, 0, H)
wallX('RES-L1-partisi-z-0.5-seg4', 'RES-L1', -0.5, 31.45, R.maxX, 0, H)
wallZ('RES-L1-partisi-x32.5-seg1', 'RES-L1', 32.5, -0.5, 0.3, 0, H)
wallZ('RES-L1-partisi-x32.5-seg2', 'RES-L1', 32.5, 1.2, R.maxZ, 0, H)
// L2
wallX('RES-L2-utara', 'RES-L2', R.minZ, R.minX, R.maxX, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-barat', 'RES-L2', R.minX, R.minZ, R.maxZ, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-timur', 'RES-L2', R.maxX, R.minZ, R.maxZ, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-partisi-25.5', 'RES-L2', 25.5, R.minZ, -0.8, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-partisi-29', 'RES-L2', 29, R.minZ, -0.8, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-partisi-32.5', 'RES-L2', 32.5, R.minZ, -0.8, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('RES-L2-koridor-seg1', 'RES-L2', -0.8, R.minX, 23.3, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('RES-L2-koridor-seg2', 'RES-L2', -0.8, 24.2, 26.8, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('RES-L2-koridor-seg3', 'RES-L2', -0.8, 27.7, 30.3, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('RES-L2-koridor-seg4', 'RES-L2', -0.8, 31.2, 33.8, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallX('RES-L2-koridor-seg5', 'RES-L2', -0.8, 34.7, R.maxX, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-bathroom-barat-seg1', 'RES-L2', 34.7, -0.8, 0.6, FLOOR_HEIGHT, FLOOR_HEIGHT + H)
wallZ('RES-L2-bathroom-barat-seg2', 'RES-L2', 34.7, 1.5, R.maxZ, FLOOR_HEIGHT, FLOOR_HEIGHT + H)

// ---------------------------------------------------------------------------
// Model furnitur: tiap kotak lokal [dx, dz, hx, hz, y0, y1] (y relatif
// yBase). Rotasi kelipatan 90° saja.
// ---------------------------------------------------------------------------
type LocalBox = [number, number, number, number, number, number]
interface Item {
  id: string
  name: string
  room: string
  floor: string
  yBase: number
  x: number
  z: number
  rot: 0 | 90 | -90 | 180
  boxes: LocalBox[]
  wallMounted?: boolean // menempel dinding: lewati cek melayang
  skipFloat?: boolean // sub-bagian (tangki, gayung): ditopang furnitur lain
}
const items: Item[] = []
const add = (id: string, name: string, room: string, floor: string, yBase: number, x: number, z: number, rot: 0 | 90 | -90 | 180, boxes: LocalBox[], wallMounted = false, skipFloat = false) => {
  items.push({ id, name, room, floor, yBase, x, z, rot, boxes, wallMounted, skipFloat })
}
// Kotak-kotak komponen (ukuran dari props.tsx / branding.tsx).
// Bookshelf: RBox [1,4 × 2 × 0,4] di [0,1,0] + buku menonjol ke z 0,21 —
// kedalaman penuh lokal z −0,2..0,21 (model lama 0,21 saja melewatkan
// punggung rak sehingga tembus dinding di sisi punggung tidak terdeteksi).
const BOOKSHELF: LocalBox[] = [[0, 0, 0.7, 0.21, 0, 1.8]]
const plantBoxes = (s: number): LocalBox[] => [
  [0, 0, 0.26 * s, 0.26 * s, 0, 0.44 * s], // pot
  [0, 0, 0.36 * s, 0.36 * s, 0.68 * s, 1.3 * s], // daun
]
const SOFA: LocalBox[] = [[0, 0, 1.2, 0.45, 0, 1.05]]
const ARMCHAIR: LocalBox[] = [[0, 0, 0.45, 0.42, 0, 1.05]]
const COFFEE_TABLE: LocalBox[] = [[0, 0, 0.65, 0.35, 0, 0.65]]
const CHAIR: LocalBox[] = [[0, 0, 0.3, 0.3, 0, 1.15]]
const TV_BOX = (y: number): LocalBox[] => [[0, 0, 1.0, 0.04, y - 0.575, y + 0.575]]
const WHITEBOARD: LocalBox[] = [
  [-0.82, 0, 0.025, 0.025, 0, 1.7], // tiang kiri
  [0.82, 0, 0.025, 0.025, 0, 1.7], // tiang kanan
  [-0.82, 0, 0.03, 0.25, 0.02, 0.06], // kaki kiri
  [0.82, 0, 0.03, 0.25, 0.02, 0.06], // kaki kanan
  [0, 0.03, 0.8, 0.02, 0.8, 1.8], // papan
]
const WORKDESK: LocalBox[] = [
  [0, 0, 0.95, 0.475, 0.74, 0.78], // desktop
  [-0.9, 0, 0.03, 0.425, 0.01, 0.73], // panel samping barat
  [0.9, 0, 0.03, 0.425, 0.01, 0.73], // panel samping timur
  [0.55, 0.02, 0.21, 0.4, 0.32, 0.72], // laci
  [0, 0.22, 0.43, 0.015, 0.95, 1.31], // monitor
]
const LONGTABLE = (len: number): LocalBox[] => [
  [0, 0, len / 2, 0.55, 0.7, 0.78], // top
  [-len / 2 + 0.05, -0.35, 0.05, 0.075, 0, 0.7],
  [-len / 2 + 0.05, 0.35, 0.05, 0.075, 0, 0.7],
  [len / 2 - 0.05, -0.35, 0.05, 0.075, 0, 0.7],
  [len / 2 - 0.05, 0.35, 0.05, 0.075, 0, 0.7],
]
const AC_BOX: LocalBox[] = [[0, 0.13, 0.5, 0.12, -0.12, 0.12]]
const PLATE = (w: number): LocalBox[] => [[0, 0.02, w / 2, 0.02, -0.17, 0.17]]
const NEON_BOX = (w: number): LocalBox[] => [[0, 0.025, w / 2, 0.025, -w * 0.18, w * 0.18]]

// ---------------------------------------------------------------------------
// Daftar furnitur (mencerminkan environment.tsx / residence.tsx).
// ---------------------------------------------------------------------------
const layout: OfficeLayout = createLayout(16)
const rooms3 = floor3Rooms(layout.building)
const lounge = creativeLoungeGeometry(layout.building, layout.restSpots)

// ===== LANTAI 1 =====
add('L1-bookshelf', 'Rak buku', 'Ruang Kerja', 'L1', 0, B.minX + 0.35, -0.9, 90, BOOKSHELF)
add('L1-plant-barat', 'Tanaman', 'Ruang Kerja', 'L1', 0, B.minX + 0.5, -4.6, 0, plantBoxes(1))
add('L1-plant-tengah', 'Tanaman', 'Ruang Kerja', 'L1', 0, -0.4, -4.7, 0, plantBoxes(0.9))
add('L1-plant-lounge', 'Tanaman', 'Lounge', 'L1', 0, 2.1, -4.6, 0, plantBoxes(1))
add('L1-plant-partisi-1', 'Tanaman', 'Lounge', 'L1', 0, 0.9, 1.3, 0, plantBoxes(0.8))
add('L1-plant-partisi-2', 'Tanaman', 'Lounge', 'L1', 0, 0.9, 2.3, 0, plantBoxes(0.8))
add('L1-plant-partisi-3', 'Tanaman', 'Lounge', 'L1', 0, 0.9, 3.3, 0, plantBoxes(0.8))
add('L1-jam', 'Jam dinding', 'Ruang Kerja', 'L1', 2.35, -3.6, B.minZ + 0.14, 0, [[0, 0, 0.3, 0.025, -0.3, 0.3]], true)
add('L1-tv', 'TV lounge', 'Lounge', 'L1', 1.35, 4.6, B.minZ + 0.17, 0, TV_BOX(0), true)
add('L1-tv-stand', 'Meja TV', 'Lounge', 'L1', 0, 4.6, -4.8, 0, [[0, 0, 0.9, 0.225, 0, 0.6]])
add('L1-sofa', 'Sofa', 'Lounge', 'L1', 0, 4.6, -1.3, 180, SOFA)
add('L1-armchair-1', 'Kursi santai', 'Lounge', 'L1', 0, 2.1, -2.9, 90, ARMCHAIR)
add('L1-armchair-2', 'Kursi santai', 'Lounge', 'L1', 0, 7.1, -2.9, -90, ARMCHAIR)
add('L1-coffee', 'Meja kopi', 'Lounge', 'L1', 0, 4.6, -2.9, 0, COFFEE_TABLE)
add('L1-galon', 'Galon dispenser', 'Pantry', 'L1', 0, B.maxX - 0.45, -0.4, -90, [[0, 0, 0.21, 0.21, 0, 0.6]])
add('L1-fridge', 'Kulkas', 'Pantry', 'L1', 0, B.maxX - 0.5, 0.45, -90, [[0, 0, 0.35, 0.35, 0, 1.8]])
// Counter pantry (props.tsx): badan [2 × 0,9 × 0,6] + countertop
// [2,05 × 0,05 × 0,65] + rice cooker/jar/ketel di atasnya (TIDAK ada
// wastafel/keran — model lama salah). Posisi baru: z 1,85 (dulu 2,6),
// ujung selatan tidak lagi masuk shaft lift.
add('L1-counter', 'Counter pantry', 'Pantry', 'L1', 0, B.maxX - 0.5, 1.85, -90, [
  [0, 0, 1.0, 0.3, 0, 0.9], // badan
  [0, 0, 1.025, 0.325, 0.895, 0.945], // countertop
  [-0.6, 0, 0.16, 0.16, 0.95, 1.19], // rice cooker
  [0.1, 0, 0.1, 0.1, 0.95, 1.15], // jar kopi
  [0.62, 0, 0.12, 0.12, 0.95, 1.17], // ketel
])
add('L1-ac-1', 'AC', 'Ruang Kerja', 'L1', 2.3, -5.3, B.minZ + 0.125, 0, AC_BOX, true)
add('L1-ac-2', 'AC', 'Lounge', 'L1', 2.3, 4.6, B.minZ + 0.125, 0, AC_BOX, true)
add('L1-ac-3', 'AC', 'Ruang Kerja', 'L1', 2.3, B.minX + 0.125, 2.6, 90, AC_BOX, true)
add('L1-neon', 'Neon WOORK.ID', 'Lounge', 'L1', 1.6, 8.5, B.minZ + 0.125, 0, NEON_BOX(1.6), true)
// Meja kerja L1 (hot desking) + kursi — dari layout (posisi turunan).
for (const [i, d] of layout.desks.entries()) {
  const row = i < Math.ceil(layout.desks.length / 2) ? 0 : 1
  const rot = row === 0 ? 0 : 180
  add(`L1-desk-${i + 1}`, `Meja kerja L1 #${i + 1}`, 'Ruang Kerja', 'L1', 0, d[0], d[2], rot as 0 | 180, WORKDESK)
  const chair = { x: d[0] - Math.sin((rot * Math.PI) / 180) * 0.75, z: d[2] - Math.cos((rot * Math.PI) / 180) * 0.75 }
  add(`L1-chair-${i + 1}`, `Kursi L1 #${i + 1}`, 'Ruang Kerja', 'L1', 0, chair.x, chair.z, rot as 0 | 180, CHAIR)
}
// Ruang meeting L1
const mr = layout.meetingRoom
add('L1-meeting-table', 'Meja meeting', 'Ruang Meeting', 'L1', 0, (mr.table.x1 + mr.table.x2) / 2, mr.table.z, 0, LONGTABLE(mr.table.x2 - mr.table.x1))
for (const [i, s] of mr.seats.filter((s) => s.seated).entries()) {
  add(`L1-meeting-chair-${i + 1}`, 'Kursi meeting', 'Ruang Meeting', 'L1', 0, s.position[0], s.position[2], 0, CHAIR)
}
add('L1-meeting-tv-stand', 'Stand TV meeting', 'Ruang Meeting', 'L1', 0, mr.tv[0], mr.tv[2], 90, [
  [0, 0, 0.45, 0.25, 0.005, 0.055], // alas
  [0, -0.08, 0.05, 0.04, 0.025, 1.475], // tiang
  [0, 0.05, 1.0, 0.04, 0.875, 2.025], // TV (Television 2x1.15 di y 1.45)
])
add('L1-meeting-whiteboard', 'Whiteboard', 'Ruang Meeting', 'L1', 0, mr.whiteboard[0], mr.whiteboard[2], -90, WHITEBOARD)
add('L1-meeting-plant', 'Tanaman', 'Ruang Meeting', 'L1', 0, mr.maxX - 0.4, mr.maxZ - 0.45, 0, plantBoxes(0.8))
// Musala L1
add('L1-musala-bookshelf', 'Rak Al-Qur’an', 'Musala', 'L1', 0, MUSALA.maxX - 0.36, 2.9, -90, BOOKSHELF)
add('L1-musala-lemari', 'Lemari perlengkapan', 'Musala', 'L1', 0, MUSALA.minX + 0.4, MUSALA.maxZ - 0.45, 0, [[0, 0, 0.25, 0.3, 0, 1.2]])
add('L1-musala-plant', 'Tanaman', 'Musala', 'L1', 0, MUSALA.minX + 0.5, MUSALA.minZ + 0.42, 0, plantBoxes(0.7))
// Game room
add('L1-pingpong', 'Meja pingpong', 'Game Room', 'L1', 0, 12.6, -1.4, 0, [[0, 0, 1.37, 0.76, 0, 0.79]])
add('L1-arcade-1', 'Arcade', 'Game Room', 'L1', 0, 10.6, -4.75, 0, [[0, 0, 0.36, 0.31, 0, 1.7]])
add('L1-arcade-2', 'Arcade', 'Game Room', 'L1', 0, 11.6, -4.75, 0, [[0, 0, 0.36, 0.31, 0, 1.7]])
add('L1-gametv-stand', 'Meja TV game', 'Game Room', 'L1', 0, 14.2, -4.85, 0, [[0, 0, 0.9, 0.2, 0, 0.5]])
add('L1-gametv', 'TV game', 'Game Room', 'L1', 1.35, 14.2, -5.03, 0, TV_BOX(0), true)
add('L1-beanbag-1', 'Beanbag', 'Game Room', 'L1', 0, 13.7, -4.35, 0, [[0, 0, 0.42, 0.42, 0, 0.5]])
add('L1-beanbag-2', 'Beanbag', 'Game Room', 'L1', 0, 14.7, -4.35, 0, [[0, 0, 0.42, 0.42, 0, 0.5]])
add('L1-carrom', 'Meja karambol', 'Game Room', 'L1', 0, CARROM[0], CARROM[2], 0, [
  [0, 0, 0.25, 0.25, 0, 0.6], // kaki
  [0, 0, 0.45, 0.45, 0.6, 0.66], // papan
  [0, 0.75, 0.19, 0.19, 0, 0.44], // bangku selatan
  [0, -0.75, 0.19, 0.19, 0, 0.44], // bangku utara
])
add('L1-game-plant', 'Tanaman', 'Game Room', 'L1', 0, GAME_ROOM.maxX - 0.5, GAME_ROOM.maxZ - 0.5, 0, plantBoxes(0.9))
add('L1-game-ac', 'AC', 'Game Room', 'L1', 2.3, (GAME_ROOM.minX + GAME_ROOM.maxX) / 2 - 0.6, GAME_ROOM.minZ + 0.125, 0, AC_BOX, true)

// ===== LANTAI 2 (klaster Tech) =====
for (const cluster of layout.techClusters) {
  for (const d of cluster.desks) {
    add(`L2-desk-${d.id}`, `Meja ${cluster.name}`, 'Lantai 2', 'L2', FLOOR_HEIGHT, d.desk[0], d.desk[2], (d.rotation === 0 ? 0 : d.rotation === Math.PI ? 180 : d.rotation === Math.PI / 2 ? 90 : -90) as 0 | 90 | -90 | 180, WORKDESK)
    const rotRad = d.rotation
    const cx = d.desk[0] - Math.sin(rotRad) * 0.75
    const cz = d.desk[2] - Math.cos(rotRad) * 0.75
    add(`L2-chair-${d.id}`, `Kursi ${cluster.name}`, 'Lantai 2', 'L2', FLOOR_HEIGHT, cx, cz, (d.rotation === 0 ? 0 : d.rotation === Math.PI ? 180 : d.rotation === Math.PI / 2 ? 90 : -90) as 0 | 90 | -90 | 180, CHAIR)
  }
  add(`L2-totem-${cluster.key}`, `Totem ${cluster.short}`, 'Lantai 2', 'L2', FLOOR_HEIGHT, cluster.totem[0], cluster.totem[2], 0, [
    [-cluster.totemWidth / 2 + 0.08, 0, 0.04, 0.04, 0, 0.84],
    [cluster.totemWidth / 2 - 0.08, 0, 0.04, 0.04, 0, 0.84],
    [0, 0, cluster.totemWidth / 2, 0.02, 0.83, 1.17], // plang
  ])
}

// ===== LANTAI 3 =====
// Creative Lounge
add('L3-sofa', 'Sofa', 'Creative Lounge', 'L3', F3, -0.35, -2.4, -90, SOFA)
add('L3-tv-idea', 'TV idea', 'Creative Lounge', 'L3', F3 + 1.5, B.minX + 0.17, -2.4, 90, TV_BOX(0), true)
add('L3-bookshelf-barat', 'Rak buku barat', 'Creative Lounge', 'L3', F3, B.minX + 0.36, -4.35, 90, BOOKSHELF)
add('L3-whiteboard', 'Whiteboard', 'Creative Lounge', 'L3', F3, -0.7, B.minZ + 0.4, 0, WHITEBOARD)
add('L3-ac-lounge', 'AC', 'Creative Lounge', 'L3', F3 + 2.3, (B.minX + PARTITION_X) / 2, B.minZ + 0.125, 0, AC_BOX, true)
add('L3-armchair-1', 'Kursi santai', 'Creative Lounge', 'L3', F3, B.minX + 1.1, -1.6, -90, ARMCHAIR)
add('L3-armchair-2', 'Kursi santai', 'Creative Lounge', 'L3', F3, B.minX + 1.1, -3.2, -90, ARMCHAIR)
add('L3-sidetable-1', 'Meja samping', 'Creative Lounge', 'L3', F3, B.minX + 1.1, -2.4, 0, [[0, 0, 0.32, 0.32, 0, 0.54]])
add('L3-plant-barat', 'Tanaman', 'Creative Lounge', 'L3', F3, B.minX + 0.6, -0.7, 0, plantBoxes(0.8))
add('L3-sidetable-2', 'Meja samping', 'Creative Lounge', 'L3', F3, -0.35, -3.55, 0, [[0, 0, 0.32, 0.32, 0, 0.54]])
add('L3-sidetable-3', 'Meja samping', 'Creative Lounge', 'L3', F3, -0.35, -1.25, 0, [[0, 0, 0.32, 0.32, 0, 0.54]])
add('L3-plant-timur', 'Tanaman', 'Creative Lounge', 'L3', F3, -0.15, -0.65, 0, plantBoxes(0.8))
add('L3-cushion', 'Bantal lantai', 'Creative Lounge', 'L3', F3, -0.5, -4.25, 0, [[0, 0, 0.275, 0.275, 0, 0.12]])
for (const [i, x] of lounge.beanColumns.entries()) {
  add(`L3-beanbag-${i + 1}`, 'Beanbag', 'Creative Lounge', 'L3', F3, x, -2.75, 0, [[0, 0, 0.42, 0.42, 0, 0.5]])
}
for (const x of lounge.northPlantXs) {
  add(`L3-northplant-${x}`, 'Tanaman utara', 'Creative Lounge', 'L3', F3, x, -4.75, 0, plantBoxes(0.8))
}
// Lesehan
add('L3-lowtable', 'Meja lesehan', 'Lesehan', 'L3', F3, LESEHAN_TABLE[0], LESEHAN_TABLE[2], 0, [[0, 0, 0.65, 0.4, 0, 0.33]])
for (const [i, [dx, dz]] of [[-1, 0], [1, 0], [0, -0.85], [0, 0.85]].entries()) {
  add(`L3-lesehan-cushion-${i + 1}`, 'Bantal lesehan', 'Lesehan', 'L3', F3, LESEHAN_TABLE[0] + dx, LESEHAN_TABLE[2] + dz, 0, [[0, 0, 0.275, 0.275, 0, 0.12]])
}
add('L3-bookshelf-lesehan', 'Rak buku lesehan', 'Lesehan', 'L3', F3, 6.5, B.minZ + 0.36, 0, BOOKSHELF)
add('L3-plant-lesehan', 'Tanaman', 'Lesehan', 'L3', F3, 1.1, B.minZ + 0.5, 0, plantBoxes(0.9))
add('L3-plant-balkon-timur', 'Tanaman', 'Balkon', 'L3', F3, 7.6, 1.4, 0, plantBoxes(1))
// Kamar mandi L3
add('L3-bathroom-bak', 'Bak mandi', 'Kamar Mandi L3', 'L3', F3, 8.29 + 0.6, -2.6 - 1.75, 0, [[0, 0, 0.425, 0.35, 0, 0.8]])
add('L3-bathroom-toilet', 'Toilet', 'Kamar Mandi L3', 'L3', F3, 8.29 - 0.3, -2.6 - 1.8, 0, [[0, 0, 0.21, 0.275, 0, 0.4]])
add('L3-bathroom-tank', 'Tangki toilet', 'Kamar Mandi L3', 'L3', F3, 8.29 - 0.3, -2.6 - 2.05, 0, [[0, 0, 0.21, 0.08, 0.375, 0.825]], false, true)
add('L3-bathroom-gayung', 'Gayung', 'Kamar Mandi L3', 'L3', F3, 8.29 + 0.4, -2.6 - 1.6, 0, [[0, 0, 0.09, 0.09, 0.8, 0.92]], false, true)
// Ruang eksekutif
add('L3-cc-tv', 'TV Command Center', 'AI Command Center', 'L3', F3 + 1.5, rooms3.commandCenter.minX + 0.17, 2.3, 90, TV_BOX(0), true)
add('L3-cc-panel-1', 'Panel CC', 'AI Command Center', 'L3', F3 + 1.5, rooms3.commandCenter.minX + 0.16, 1.4, 0, [[0, 0, 0.03, 0.25, -0.35, 0.35]], true)
add('L3-cc-panel-2', 'Panel CC', 'AI Command Center', 'L3', F3 + 1.5, rooms3.commandCenter.minX + 0.16, 3.2, 0, [[0, 0, 0.03, 0.25, -0.35, 0.35]], true)
for (const d of layout.execDesks) {
  const rot = d.rotation === 0 ? 0 : d.rotation === -Math.PI / 2 ? -90 : d.rotation === Math.PI ? 180 : 90
  add(`L3-desk-${d.id}`, `Meja ${d.id}`, 'Ruang Eksekutif', 'L3', F3, d.desk[0], d.desk[2], rot as 0 | 90 | -90 | 180, WORKDESK)
  const cx = d.desk[0] - Math.sin(d.rotation) * 0.75
  const cz = d.desk[2] - Math.cos(d.rotation) * 0.75
  add(`L3-chair-${d.id}`, `Kursi ${d.id}`, 'Ruang Eksekutif', 'L3', F3, cx, cz, rot as 0 | 90 | -90 | 180, CHAIR)
}
add('L3-ceo-bookshelf', 'Rak buku CEO', 'CEO Office', 'L3', F3, rooms3.ceoOffice.maxX - 0.95, 0.76, 0, BOOKSHELF)
add('L3-ceo-plant', 'Tanaman', 'CEO Office', 'L3', F3, rooms3.commandCenter.maxX + 0.5, 3.7, 0, plantBoxes(1))
add('L3-ceo-ac', 'AC', 'CEO Office', 'L3', F3 + 2.3, (rooms3.ceoOffice.minX + rooms3.ceoOffice.maxX) / 2, 0.525, 0, AC_BOX, true)
add('L3-spm-whiteboard', 'Whiteboard', 'Strategy & PM', 'L3', F3, -1.5, 0.8, 0, WHITEBOARD)
add('L3-spm-plant', 'Tanaman', 'Strategy & PM', 'L3', F3, rooms3.ceoOffice.maxX + 0.5, 3.7, 0, plantBoxes(1))
add('L3-spm-ac', 'AC', 'Strategy & PM', 'L3', F3 + 2.3, rooms3.strategyPm.minX + 1.1, 0.525, 0, AC_BOX, true)
add('L3-legal-bookshelf', 'Rak buku Legal', 'Legal', 'L3', F3, rooms3.legal.minX + 0.36, (rooms3.legal.minZ + rooms3.legal.maxZ) / 2, 90, BOOKSHELF)
add('L3-legal-plant', 'Tanaman', 'Legal', 'L3', F3, rooms3.legal.maxX - 0.5, rooms3.legal.maxZ - 0.5, 0, plantBoxes(1))
add('L3-legal-ac', 'AC', 'Legal', 'L3', F3 + 2.3, 2.3, rooms3.legal.minZ + 0.125, 0, AC_BOX, true)
// Executive meeting room L3
add('L3-exec-table', 'Meja meeting eksekutif', 'Meeting Eksekutif', 'L3', F3, 7.45, 1.7, 0, LONGTABLE(2.8))
add('L3-exec-chair-1', 'Kursi meeting', 'Meeting Eksekutif', 'L3', F3, 6.8, 1.0, 180, CHAIR)
add('L3-exec-chair-2', 'Kursi meeting', 'Meeting Eksekutif', 'L3', F3, 8.1, 1.0, 180, CHAIR)
add('L3-exec-chair-3', 'Kursi meeting', 'Meeting Eksekutif', 'L3', F3, 6.8, 2.4, 0, CHAIR)
add('L3-exec-chair-4', 'Kursi meeting', 'Meeting Eksekutif', 'L3', F3, 8.1, 2.4, 0, CHAIR)
add('L3-exec-whiteboard', 'Whiteboard', 'Meeting Eksekutif', 'L3', F3, 9.05, 1.7, -90, WHITEBOARD)
// Balkon L3
add('L3-balcony-sofa', 'Sofa balkon', 'Balkon', 'L3', F3, B.minX + 4.1, 5.9, 180, SOFA)
add('L3-balcony-coffee', 'Meja kopi balkon', 'Balkon', 'L3', F3, B.minX + 4.1, 5.0, 0, COFFEE_TABLE)
add('L3-balcony-armchair-1', 'Kursi balkon', 'Balkon', 'L3', F3, B.minX + 2.5, 5.0, 90, ARMCHAIR)
add('L3-balcony-armchair-2', 'Kursi balkon', 'Balkon', 'L3', F3, B.minX + 5.7, 5.0, -90, ARMCHAIR)
add('L3-balcony-sidetable', 'Meja balkon', 'Balkon', 'L3', F3, BALCONY3_TABLE[0], BALCONY3_TABLE[2], 0, [[0, 0, 0.32, 0.32, 0, 0.54]])
add('L3-balcony-rattan-1', 'Kursi rotan', 'Balkon', 'L3', F3, BALCONY3_TABLE[0] - 0.85, BALCONY3_TABLE[2], 90, [[0, 0, 0.3, 0.3, 0, 1.11]])
add('L3-balcony-rattan-2', 'Kursi rotan', 'Balkon', 'L3', F3, BALCONY3_TABLE[0] + 0.85, BALCONY3_TABLE[2], -90, [[0, 0, 0.3, 0.3, 0, 1.11]])
add('L3-hammock', 'Hammock', 'Balkon', 'L3', F3, HAMMOCK3[0], HAMMOCK3[2], 0, [[0, 0, 1.15, 0.38, 0, 1.5]])
add('L3-clothesline', 'Jemuran', 'Balkon', 'L3', F3, Math.max(B.minX + 1.6, -3.2), 6.15, 0, [[0, 0, 1.2, 0.05, 0, 1.7]])
add('L3-balcony-plant-1', 'Tanaman', 'Balkon', 'L3', F3, B.maxX - 0.5, BALCONY.minZ + 0.5, 0, plantBoxes(0.9))
add('L3-balcony-plant-2', 'Tanaman', 'Balkon', 'L3', F3, B.minX + 0.5, BALCONY.minZ + 0.5, 0, plantBoxes(0.9))
// Plang nama ruangan L3 (menempel dinding — harus lolos sebagai "menempel")
add('L3-plate-lounge', 'Plang Creative Lounge', 'Creative Lounge', 'L3', F3 + 2.35, -4.2, B.minZ + 0.125, 0, PLATE(2.4), true)
add('L3-plate-lesehan', 'Plang Lesehan', 'Lesehan', 'L3', F3 + 2.35, 4.5, B.minZ + 0.125, 0, PLATE(1.5), true)
add('L3-plate-bathroom', 'Plang Kamar Mandi', 'Kamar Mandi L3', 'L3', F3 + 1.5, BATHROOM.minX - 0.125, -3.9, -90, PLATE(1.4), true)
add('L3-plate-ceo', 'Plang CEO Office', 'CEO Office', 'L3', F3 + 1.6, rooms3.ceoOffice.maxX - 0.125, 2.3, -90, PLATE(1.6), true)
add('L3-plate-spm', 'Plang Strategy & PM', 'Strategy & PM', 'L3', F3 + 1.6, rooms3.strategyPm.maxX - 0.125, 3.2, -90, PLATE(1.6), true)
add('L3-plate-legal', 'Plang Legal', 'Legal', 'L3', F3 + 1.6, 3.4, 0.53, 0, PLATE(1.2), true)
add('L3-plate-cc', 'Plang AI Command Center', 'AI Command Center', 'L3', F3 + 1.6, rooms3.commandCenter.maxX - 0.125, 2.3, -90, PLATE(1.6), true)
add('L3-plate-meeting', 'Plang Meeting Eksekutif', 'Meeting Eksekutif', 'L3', F3 + 1.6, 6.95, 3.01, 0, PLATE(2.0), true)
add('L3-plate-exec-lounge', 'Plang Executive Lounge', 'Balkon', 'L3', F3 + 1.6, B.minX + 4.1, B.maxZ + 0.06, 0, PLATE(1.8), true)
add('L3-plate-balkon', 'Plang Balkon', 'Balkon', 'L3', F3 + 1.6, 8.0, B.maxZ + 0.06, 0, PLATE(1.2), true)

// ===== MESS / STAFF RESIDENCE =====
// L1: ruang keluarga
add('RES-sofa', 'Sofa', 'Mess L1 Ruang Keluarga', 'RES-L1', 0, R.minX + 3.5, -4.5, 0, SOFA)
add('RES-coffee', 'Meja kopi', 'Mess L1 Ruang Keluarga', 'RES-L1', 0, R.minX + 3.5, -3.3, 0, COFFEE_TABLE)
add('RES-bookshelf', 'Rak buku', 'Mess L1 Ruang Keluarga', 'RES-L1', 0, R.minX + 0.5, -2.5, 90, BOOKSHELF)
add('RES-plant-keluarga', 'Tanaman', 'Mess L1 Ruang Keluarga', 'RES-L1', 0, R.minX + 5.9, -4.6, 0, plantBoxes(1))
// L1: ruang makan (meja + kursi)
add('RES-dining-table', 'Meja makan', 'Mess L1 Ruang Makan', 'RES-L1', 0, R.minX + 3.5, 0.3, 0, [
  [0, 0, 0.9, 0.5, 0.705, 0.775],
  [-0.7, -0.4, 0.04, 0.04, 0.01, 0.73],
  [0.7, -0.4, 0.04, 0.04, 0.01, 0.73],
  [-0.7, 0.4, 0.04, 0.04, 0.01, 0.73],
  [0.7, 0.4, 0.04, 0.04, 0.01, 0.73],
])
add('RES-dining-chair-barat', 'Kursi makan barat', 'Mess L1 Ruang Makan', 'RES-L1', 0, R.minX + 2.4, 0.3, 0, [
  [0, 0, 0.225, 0.225, 0.41, 0.49],
  [-0.2, 0, 0.03, 0.225, 0.5, 1.0],
  [-0.18, -0.18, 0.025, 0.025, 0, 0.41],
  [0.18, -0.18, 0.025, 0.025, 0, 0.41],
  [-0.18, 0.18, 0.025, 0.025, 0, 0.41],
  [0.18, 0.18, 0.025, 0.025, 0, 0.41],
])
add('RES-dining-chair-timur', 'Kursi makan timur', 'Mess L1 Ruang Makan', 'RES-L1', 0, R.minX + 4.6, 0.3, 0, [
  [0, 0, 0.225, 0.225, 0.41, 0.49],
  [0.2, 0, 0.03, 0.225, 0.5, 1.0],
  [-0.18, -0.18, 0.025, 0.025, 0, 0.41],
  [0.18, -0.18, 0.025, 0.025, 0, 0.41],
  [-0.18, 0.18, 0.025, 0.025, 0, 0.41],
  [0.18, 0.18, 0.025, 0.025, 0, 0.41],
])
for (const [i, x] of [R.minX + 2.9, R.minX + 4.1].entries()) {
  add(`RES-dining-chair-selatan-${i + 1}`, 'Kursi makan selatan', 'Mess L1 Ruang Makan', 'RES-L1', 0, x, -0.11, 0, [
    [0, 0, 0.225, 0.225, 0.41, 0.49],
    [0, -0.2, 0.225, 0.03, 0.5, 1.0], // sandaran di z -0,65
    [-0.18, -0.18, 0.025, 0.025, 0, 0.41],
    [0.18, -0.18, 0.025, 0.025, 0, 0.41],
    [-0.18, 0.18, 0.025, 0.025, 0, 0.41],
    [0.18, 0.18, 0.025, 0.025, 0, 0.41],
  ])
}
// L1: dapur
add('RES-kitchen-counter', 'Counter dapur', 'Mess L1 Dapur', 'RES-L1', 0, R.minX + 10.5, -4.75, 0, [
  [0, 0, 2.3, 0.3, 0, 0.85],
  [0, 0, 2.35, 0.34, 0.85, 0.91],
])
add('RES-kitchen-fridge', 'Kulkas', 'Mess L1 Dapur', 'RES-L1', 0, R.minX + 13.3, -3.5, -90, [[0, 0, 0.35, 0.35, 0, 1.8]])
// L1: laundry
for (const [i, x] of [R.minX + 7.55, R.minX + 8.2].entries()) {
  add(`RES-laundry-${i + 1}`, 'Mesin cuci', 'Mess L1 Laundry', 'RES-L1', 0, x, -0.05, 0, [[0, 0, 0.3, 0.32, 0, 0.88]])
}
// L1: kamar mandi
add('RES-bath-toilet', 'Toilet', 'Mess L1 Kamar Mandi', 'RES-L1', 0, R.maxX - 0.68, 0.0, 0, [[0, 0, 0.225, 0.25, 0, 0.4]])
add('RES-bath-tank', 'Tangki toilet', 'Mess L1 Kamar Mandi', 'RES-L1', 0, R.maxX - 0.38, 0.0, 0, [[0, 0, 0.08, 0.25, 0.1, 0.8]], false, true)
add('RES-bath-sink', 'Wastafel', 'Mess L1 Kamar Mandi', 'RES-L1', 0, R.minX + 12.3, -0.12, 0, [[0, 0, 0.35, 0.225, 0, 0.6]])
// L1: lobi
add('RES-lobi-bench', 'Bangku lobi', 'Mess L1 Lobi', 'RES-L1', 0, R.minX + 9.3, 1.6, 0, [[0, 0, 0.7, 0.235, 0, 1.0]])
add('RES-lobi-table', 'Meja lobi', 'Mess L1 Lobi', 'RES-L1', 0, R.minX + 8.9, 0.7, 0, [[0, 0, 0.35, 0.35, 0, 0.65]])
add('RES-lobi-plant', 'Tanaman', 'Mess L1 Lobi', 'RES-L1', 0, R.minX + 5.3, 1.6, 0, plantBoxes(1))
// L2: kasur (dari residenceBeds — posisi turunan)
for (const [i, bed] of residenceBeds().entries()) {
  add(`RES-bed-${i + 1}`, 'Kasur', 'Mess L2 Kamar', 'RES-L2', FLOOR_HEIGHT, bed[0], bed[2], 0, [
    [0, 0, 0.425, 1.0, 0.19, 0.49],
    [-0.38, -0.925, 0.025, 0.025, 0, 0.19],
    [0.38, -0.925, 0.025, 0.025, 0, 0.19],
    [-0.38, 0.925, 0.025, 0.025, 0, 0.19],
    [0.38, 0.925, 0.025, 0.025, 0, 0.19],
  ])
}
// L2: kamar mandi
add('RES-L2-bath-toilet', 'Toilet', 'Mess L2 Kamar Mandi', 'RES-L2', FLOOR_HEIGHT, R.maxX - 0.68, -0.3, 0, [[0, 0, 0.225, 0.25, 0, 0.4]])
add('RES-L2-bath-tank', 'Tangki toilet', 'Mess L2 Kamar Mandi', 'RES-L2', FLOOR_HEIGHT, R.maxX - 0.38, -0.3, 0, [[0, 0, 0.08, 0.25, 0.1, 0.8]], false, true)
add('RES-L2-bath-sink', 'Wastafel', 'Mess L2 Kamar Mandi', 'RES-L2', FLOOR_HEIGHT, R.maxX - 0.7, 1.55, 0, [[0, 0, 0.35, 0.225, 0, 0.6]])

// Spot salat musala + spot kamar mandi L3 (posisi agent — dicek sebagai
// "badan" 0,48 m, hanya untuk memastikan furnitur tidak menabrak spot;
// TIDAK dihitung sebagai tembus tembok bila spot menyentuh dinding).
const agentSpots: { id: string; x: number; z: number; floor: string; yBase: number }[] = []
for (const [i, s] of restroomSpots().entries()) {
  agentSpots.push({ id: `restroom-${i + 1}`, x: s.position[0], z: s.position[2], floor: 'L3', yBase: F3 })
}

// ---------------------------------------------------------------------------
// Pemeriksaan.
// ---------------------------------------------------------------------------
interface WorldBox { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
const toWorld = (item: Item, b: LocalBox): WorldBox => {
  const [dx, dz, hx, hz, y0, y1] = b
  let wx: number; let wz: number; let whx: number; let whz: number
  if (item.rot === 0) { wx = dx; wz = dz; whx = hx; whz = hz }
  else if (item.rot === 90) { wx = dz; wz = -dx; whx = hz; whz = hx }
  else if (item.rot === -90) { wx = -dz; wz = dx; whx = hz; whz = hx }
  else { wx = -dx; wz = -dz; whx = hx; whz = hz }
  return {
    x0: item.x + wx - whx, x1: item.x + wx + whx,
    y0: item.yBase + y0, y1: item.yBase + y1,
    z0: item.z + wz - whz, z1: item.z + wz + whz,
  }
}
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0)

const pierceReports: string[] = []
const floatReports: string[] = []
let checkedBoxes = 0

for (const item of items) {
  // Cek melayang: tidak ada kotak yang menyentuh lantai (kecuali
  // wall-mounted / sub-bagian yang ditopang furnitur lain).
  if (!item.wallMounted && !item.skipFloat) {
    const minY = Math.min(...item.boxes.map((b) => item.yBase + b[4]))
    const floorBase = item.floor === 'L1' || item.floor === 'RES-L1' ? 0 : item.floor === 'L2' || item.floor === 'RES-L2' ? FLOOR_HEIGHT : F3
    if (minY - floorBase > TOL_M) {
      floatReports.push(`${item.name} (${item.room}, ${item.floor}) melayang ${(minY - floorBase).toFixed(2)} m di atas lantai`)
    }
  }
  for (const b of item.boxes) {
    const w = toWorld(item, b)
    checkedBoxes += 1
    for (const wall of walls) {
      if (wall.floor !== item.floor) continue
      // Tumpang tindih di sumbu non-tipis + y?
      if (wall.thin === 'x') {
        if (overlap(w.z0, w.z1, wall.z0, wall.z1) <= 0.001) continue
      } else {
        if (overlap(w.x0, w.x1, wall.x0, wall.x1) <= 0.001) continue
      }
      if (overlap(w.y0, w.y1, wall.y0, wall.y1) <= 0.001) continue
      // Tumpang tindih di sumbu tipis?
      const thinOverlap = wall.thin === 'x'
        ? overlap(w.x0, w.x1, wall.x0, wall.x1)
        : overlap(w.z0, w.z1, wall.z0, wall.z1)
      if (thinOverlap <= 0.001) continue
      // Seberapa dalam masuk dari sisi ruangan (sisi pusat furnitur).
      let depth: number
      if (wall.thin === 'x') {
        const wc = (wall.x0 + wall.x1) / 2
        const fc = (w.x0 + w.x1) / 2
        depth = fc < wc ? w.x1 - wall.x0 : wall.x1 - w.x0
      } else {
        const wc = (wall.z0 + wall.z1) / 2
        const fc = (w.z0 + w.z1) / 2
        depth = fc < wc ? w.z1 - wall.z0 : wall.z1 - w.z0
      }
      if (depth > TOL_M) {
        pierceReports.push(
          `${item.name} (${item.room}, ${item.floor}) tembus ${wall.id} sedalam ${(depth * 100).toFixed(1)} cm ` +
          `[kotak x ${w.x0.toFixed(2)}..${w.x1.toFixed(2)} y ${w.y0.toFixed(2)}..${w.y1.toFixed(2)} z ${w.z0.toFixed(2)}..${w.z1.toFixed(2)}]`,
        )
      }
    }
  }
}

// Spot kamar mandi L3 (badan agent 0,48 m) vs furnitur kamar mandi.
for (const s of agentSpots) {
  for (const item of items) {
    if (item.floor !== s.floor || !item.room.startsWith('Kamar Mandi')) continue
    for (const b of item.boxes) {
      const w = toWorld(item, b)
      if (s.x + 0.24 > w.x0 && s.x - 0.24 < w.x1 && s.z + 0.24 > w.z0 && s.z - 0.24 < w.z1 && s.yBase < w.y1 && s.yBase + 1.8 > w.y0) {
        fail(`Spot ${s.id} (${s.x}, ${s.z}) berdiri di dalam ${item.name} (${item.room})`)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Laporan.
// ---------------------------------------------------------------------------
// eslint-disable-next-line no-console
console.log(`\nDinding dimodelkan: ${walls.length}, furnitur: ${items.length}, kotak dicek: ${checkedBoxes}\n`)
if (pierceReports.length === 0) {
  pass('0 furnitur tembus tembok (> 2 cm)')
} else {
  // eslint-disable-next-line no-console
  console.log(`TEMBUS TEMBOK (${pierceReports.length}):`)
  for (const r of pierceReports) fail(r)
}
if (floatReports.length === 0) {
  pass('0 furnitur melayang')
} else {
  // eslint-disable-next-line no-console
  console.log(`MELAYANG (${floatReports.length}):`)
  for (const r of floatReports) fail(r)
}
// eslint-disable-next-line no-console
console.log(`\n${failures === 0 ? 'SEMUA LOLOS' : `${failures} TEMUAN`}`)
process.exit(failures === 0 ? 0 : 1)
