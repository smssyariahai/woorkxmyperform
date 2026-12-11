/**
 * Transparansi oklusi kamera (2026-12-09, permintaan user): objek yang
 * TERLALU DEKAT dengan kamera dan berada di antara kamera dan titik fokus
 * orbit (tembok, pelat lantai, furnitur) memudar transparan supaya
 * interior + agent di baliknya tetap terlihat; kembali opak saat tidak
 * lagi menghalangi atau saat kamera menjauh.
 *
 * Aturan fade (diperbarui 2026-12-10, keluhan user: "semua object itu
 * transparansi jatuhnya"; diperbarui 2026-12-11, permintaan user: objek
 * transparan hanya bila tepat di depan kamera, 0–50 cm): sebuah mesh
 * HANYA memudar bila (a) memotong sinar kamera -> target, DAN (b) titik
 * tabrakannya lebih dekat dari `OCCLUSION_NEAR_DISTANCE_M` (0,5 m) dari
 * kamera. Tembok/furnitur yang jauh dari kamera — walau masih memotong
 * sinar — TETAP opak. Ambang 0,5 m jauh di bawah jarak kamera-target
 * minimum (orbit 5 m; waypoint demo terdekat 3,86 m), jadi titik fokus
 * sendiri tidak pernah masuk zona fade.
 * Ambang absolut (bukan fraksi jarak kamera-target): fraksi akan membuat
 * zona fade ikut membesar saat kamera menjauh (overview 48 m) dan
 * mengembalikan keluhan yang sama.
 *
 * Logika murni di file ini (tanpa React) supaya bisa diuji headless di
 * Node; komponen R3F-nya ada di `occlusion-fade.tsx`.
 *
 * Aturan kandidat (diputuskan dari cara scene dibangun):
 * - Hanya mesh dengan `MeshStandardMaterial` yang masih opak — kaca
 *   (sudah transparan 0,25), layar/plang `MeshBasicMaterial`
 *   (MeetingScreen, branding, kaligrafi) dan galon tembus pandang
 *   TIDAK disentuh. Agent tidak pernah jadi kandidat: grup `Character`
 *   dirender di luar grup environment yang diraycast.
 * - Lantai di bawah agent yang difokuskan TIDAK ikut memudar: sinar
 *   kamera -> target berakhir di atas lantai itu, jadi tidak pernah
 *   memotongnya. Meja/kursi DI ANTARA kamera dan agent ikut memudar
 *   (furnitur yang menutupi agent memang yang diminta memudar).
 * - Saat memudar: `transparent = true`, `depthWrite = false` (supaya
 *   yang di baliknya benar-benar terlihat, bukan tertutup depth),
 *   `castShadow = false` (bayangan padat dari dinding yang sudah
 *   transparan akan terlihat aneh). Semua dikembalikan saat opak lagi.
 * - **Anti-flicker (2026-12-09, laporan user: tembok kadang hilang-muncul):**
 *   keputusan fade BUKAN biner satu sinar — satu sinar ke satu titik, dicek
 *   tiap 120 ms, berbolak-balik saat kamera mengorbit menyapu tepi tembok,
 *   dan lerp mengejar target yang ikut berbolak-balik (0,18 <-> 1) sehingga
 *   tembok berdenyut. Perbaikannya dua lapis: (1) **multi-ray** — 5 sinar ke
 *   target + 4 titik offset ±0,6 m (kanan/kiri/atas/bawah dalam ruang kamera),
 *   jadi tembok tetap kena minimal satu sinar saat kamera bergerak dan
 *   tembok yang menutupi area fokus (bukan hanya titik tengah) ikut fade;
 *   (2) **hysteresis + hold 0,6 dtk** — mesh yang pernah kena sinar tetap
 *   dianggap menghalangi selama 0,6 dtk setelah terakhir kena; restore
 *   hanya bila sinar sudah meleset terus selama itu. Trade-off yang
 *   disengaja: restore merespons ~0,6 dtk lebih lambat — dipilih stabil.
 *   Hold yang sama menstabilkan batas ambang jarak dekat: tembok yang
 *   berayun masuk-keluar zona 0,5 m saat kamera bergerak tidak berdenyut.
 *   Lerp memakai `1 - exp(-rate·delta)` supaya kecepatan transisi sama di
 *   semua frame rate (sebelumnya `delta·rate`: lebih cepat di 30 fps,
 *   lebih lambat di 120 fps).
 * - `tvOccluded` (props.tsx) TIDAK diubah: iframe TV lounge tetap
 *   disembunyikan saat dinding (secara geometri) menghalangi, walau
 *   dinding itu sedang memudar — inkonsistensi kecil yang disengaja
 *   (iframe DOM tidak kena depth buffer; menampilkannya menembus
 *   pelat lebih buruk daripada menyembunyikannya).
 */

import * as THREE from 'three'

/** Opacity objek saat menghalangi pandangan (0,18 — masih terbaca sebagai dinding, tidak hilang total). */
export const OCCLUSION_FADED_OPACITY = 0.18
/** Kecepatan lerp opacity (per detik) — transisi ~0,35 dtk, bukan kedip on/off. */
const FADE_RATE = 8
/** Raycast diulang tiap 120 ms (bukan tiap frame) — cukup responsif, murah untuk ~1000 kandidat. */
export const OCCLUSION_CHECK_INTERVAL_S = 0.12
/** Sinar berhenti 0,25 m sebelum target supaya permukaan di titik fokus sendiri tidak ikut memudar. */
const TARGET_EPSILON = 0.25
/** Hold anti-flicker: mesh tetap dianggap menghalangi selama ini setelah terakhir kena sinar. */
export const OCCLUSION_HOLD_S = 0.6
/** Setengah bentang salib titik sampel multi-ray di sekitar target (meter, dalam ruang kamera). */
export const OCCLUSION_RAY_SPREAD_M = 0.6
/** Jumlah sinar per pengecekan: titik tengah + 4 offset salib. */
export const OCCLUSION_RAY_COUNT = 5
/**
 * Jarak "terlalu dekat" dari kamera (meter, konstanta bernama supaya mudah
 * di-tune): hanya tabrakan sinar yang LEBIH DEKAT dari ini yang memicu
 * fade. 0,5 m << jarak kamera-target minimum (orbit 5 m; waypoint demo
 * terdekat 3,86 m), jadi titik fokus sendiri tidak pernah masuk zona fade.
 */
export const OCCLUSION_NEAR_DISTANCE_M = 0.5

export interface OccluderEntry {
  mesh: THREE.Mesh
  material: THREE.MeshStandardMaterial
  baseOpacity: number
  baseTransparent: boolean
  baseDepthWrite: boolean
  baseCastShadow: boolean
  /** Opacity saat ini (di-lerp tiap frame menuju `target`). */
  current: number
  target: number
  /** Waktu (detik, jam clock yang sama) terakhir mesh ini kena sinar — untuk hold anti-flicker. */
  lastHitAt: number
}

/** Apakah mesh ini boleh di-fade? (Lihat aturan di header file.) */
export function isOccluderCandidate(mesh: THREE.Mesh): boolean {
  const material = mesh.material
  if (Array.isArray(material)) return false
  // Cek flag `isMeshStandardMaterial`, bukan `instanceof` — flag tetap
  // benar walau ada dua salinan modul three (mis. di uji headless).
  if ((material as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial !== true) return false
  const standard = material as THREE.MeshStandardMaterial
  // Sudah transparan dari sananya (kaca 0,25, galon, dsb.) — jangan disentuh.
  if (standard.transparent && standard.opacity < 0.99) return false
  if (mesh.userData.noOcclusionFade) return false
  return true
}

/** Kumpulkan semua mesh kandidat di bawah `root` (grup environment). */
export function collectOccluders(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = []
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && isOccluderCandidate(object as THREE.Mesh)) out.push(object as THREE.Mesh)
  })
  return out
}

function isVisibleInChain(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false
  }
  return true
}

/**
 * Isi `out` dengan mesh kandidat yang memotong segmen kamera -> target
 * DALAM zona dekat kamera (`OCCLUSION_NEAR_DISTANCE_M`): sinar berhenti
 * di ambang yang lebih dekat antara `distance - TARGET_EPSILON` dan
 * ambang dekat, jadi tembok/furnitur yang jauh dari kamera — walau masih
 * memotong sinar — tidak pernah masuk `out` dan tetap opak.
 * Raycaster three.js TIDAK melewati `visible = false`, jadi rantai
 * visibilitas dicek manual (interior mess yang disembunyikan tidak boleh
 * ikut memudar).
 */
export function raycastOccluders(
  raycaster: THREE.Raycaster,
  cameraPosition: THREE.Vector3,
  target: THREE.Vector3,
  meshes: THREE.Mesh[],
  out: Set<THREE.Mesh>,
): void {
  const direction = target.clone().sub(cameraPosition)
  const distance = direction.length()
  if (distance < 0.5) return
  direction.normalize()
  raycaster.set(cameraPosition, direction)
  // Zona dekat: sinar hanya "melihat" sampai ambang dekat — tabrakan di
  // luar zona ini tidak dihitung, betapa pun sinar memotong mesh itu.
  raycaster.far = Math.min(distance - TARGET_EPSILON, OCCLUSION_NEAR_DISTANCE_M)
  for (const hit of raycaster.intersectObjects(meshes, false)) {
    if (!isVisibleInChain(hit.object)) continue
    out.add(hit.object as THREE.Mesh)
  }
}

/**
 * Isi `out` dengan 5 titik sampel di sekitar target: titik tengah + salib
 * ±`spread` (kanan/kiri/atas/bawah dalam ruang kamera). Satu sinar ke titik
 * tengah saja membuat keputusan rapuh — saat kamera mengorbit, sinar
 * menyapu tepi tembok dan status fade berbolak-balik tiap pengecekan.
 */
export function sampleTargets(camera: THREE.Camera, target: THREE.Vector3, spread: number, out: THREE.Vector3[]): void {
  out.length = 0
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
  out.push(target.clone())
  out.push(target.clone().addScaledVector(right, spread))
  out.push(target.clone().addScaledVector(right, -spread))
  out.push(target.clone().addScaledVector(up, spread))
  out.push(target.clone().addScaledVector(up, -spread))
}

/**
 * Multi-ray: tembak satu sinar ke tiap titik sampel; mesh menghalangi bila
 * KENA sinar mana pun DALAM zona dekat kamera (aturan ambang 0,5 m
 * berlaku per sinar — lihat `raycastOccluders`). Dipakai sekali per
 * pengecekan (tiap 120 ms).
 */
export function raycastOccludersSpread(
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  target: THREE.Vector3,
  meshes: THREE.Mesh[],
  out: Set<THREE.Mesh>,
): void {
  const points: THREE.Vector3[] = []
  sampleTargets(camera, target, OCCLUSION_RAY_SPREAD_M, points)
  for (const point of points) {
    raycastOccluders(raycaster, camera.position, point, meshes, out)
  }
}

/**
 * Hysteresis anti-flicker: gabungkan hasil raycast terbaru (`hits`) ke
 * dalam `blocking` yang dipertahankan antar pengecekan. Mesh yang kena
 * sinar dicatat waktunya; mesh yang sudah tidak kena sinar TETAP di
 * `blocking` sampai `OCCLUSION_HOLD_S` berlalu sejak terakhir kena —
 * jadi satu-dua check yang meleset saat sinar menyapu tepi tembok tidak
 * membalikkan target lerp. `now` dalam detik, jam yang sama dengan
 * `lastHitAt` (clock.elapsedTime).
 */
export function updateBlocking(
  entries: Map<THREE.Mesh, OccluderEntry>,
  hits: Set<THREE.Mesh>,
  now: number,
  blocking: Set<THREE.Mesh>,
): void {
  for (const mesh of hits) {
    const entry = entries.get(mesh)
    if (entry) entry.lastHitAt = now
    blocking.add(mesh)
  }
  for (const mesh of [...blocking]) {
    if (hits.has(mesh)) continue
    const entry = entries.get(mesh)
    if (!entry || now - entry.lastHitAt > OCCLUSION_HOLD_S) blocking.delete(mesh)
  }
}

/** Kembalikan satu entry ke keadaan semula (dipakai saat unmount / mesh hilang dari scene). */
export function restoreEntry(entry: OccluderEntry): void {
  const material = entry.material
  material.opacity = entry.baseOpacity
  if (material.transparent !== entry.baseTransparent) {
    material.transparent = entry.baseTransparent
    material.needsUpdate = true
  }
  material.depthWrite = entry.baseDepthWrite
  entry.mesh.castShadow = entry.baseCastShadow
  entry.current = entry.baseOpacity
  entry.target = entry.baseOpacity
  entry.lastHitAt = -Infinity
}

/** Lerp opacity semua entry menuju targetnya (menghalangi -> 0,18, bebas -> opacity penuh). */
export function applyFade(entries: Map<THREE.Mesh, OccluderEntry>, blocking: Set<THREE.Mesh>, delta: number): void {
  // Lerp eksponensial sejati — kecepatan transisi sama di semua frame rate.
  const step = 1 - Math.exp(-FADE_RATE * delta)
  for (const [mesh, entry] of entries) {
    const want = blocking.has(mesh) ? OCCLUSION_FADED_OPACITY : entry.baseOpacity
    entry.target = want
    if (Math.abs(entry.current - want) < 0.001) entry.current = want
    else entry.current += (want - entry.current) * step
    const material = entry.material
    if (entry.current < 0.995) {
      if (!material.transparent) {
        material.transparent = true
        material.needsUpdate = true
      }
      material.depthWrite = false
      material.opacity = entry.current
      mesh.castShadow = false
    } else {
      material.opacity = entry.baseOpacity
      if (material.transparent !== entry.baseTransparent) {
        material.transparent = entry.baseTransparent
        material.needsUpdate = true
      }
      material.depthWrite = entry.baseDepthWrite
      mesh.castShadow = entry.baseCastShadow
    }
  }
}
