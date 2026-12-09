/**
 * Transparansi oklusi kamera (2026-12-09, permintaan user): objek yang
 * berada di antara kamera dan titik fokus orbit (tembok, pelat lantai,
 * furnitur) memudar transparan supaya interior + agent di baliknya tetap
 * terlihat dari sudut mana pun; kembali opak saat tidak lagi menghalangi.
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
 * Isi `out` dengan mesh kandidat yang memotong segmen kamera -> target.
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
  raycaster.far = distance - TARGET_EPSILON
  for (const hit of raycaster.intersectObjects(meshes, false)) {
    if (!isVisibleInChain(hit.object)) continue
    out.add(hit.object as THREE.Mesh)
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
}

/** Lerp opacity semua entry menuju targetnya (menghalangi -> 0,18, bebas -> opacity penuh). */
export function applyFade(entries: Map<THREE.Mesh, OccluderEntry>, blocking: Set<THREE.Mesh>, delta: number): void {
  const step = Math.min(1, delta * FADE_RATE)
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
