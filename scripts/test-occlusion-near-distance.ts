/**
 * Uji headless aturan jarak dekat occlusion fade (2026-12-10, keluhan user:
 * "semua object itu transparansi jatuhnya" — fade HANYA untuk object yang
 * terlalu dekat dengan kamera; diperbarui 2026-12-11, permintaan user:
 * objek transparan hanya bila tepat di depan kamera, 0–50 cm).
 *
 * Dijalankan: `npx tsx scripts/test-occlusion-near-distance.ts` — exit 0
 * bila semua cek lolos, exit 1 bila ada yang gagal. TIDAK mengubah data /
 * DB / file lain.
 *
 * Geometri uji: kamera di (0, 1.5, 10) melihat target (0, 1.5, 0) — sinar
 * sepanjang -Z; tembok diletakkan di z = 10 - d (d = jarak dari kamera).
 * Ambang dekat: OCCLUSION_NEAR_DISTANCE_M = 0,5 m; jarak kamera-target
 * minimum orbit 5 m, waypoint demo terdekat 3,86 m.
 */
import * as THREE from 'three'
import {
  OCCLUSION_FADED_OPACITY,
  OCCLUSION_HOLD_S,
  OCCLUSION_NEAR_DISTANCE_M,
  applyFade,
  isOccluderCandidate,
  raycastOccluders,
  raycastOccludersSpread,
  updateBlocking,
  type OccluderEntry,
} from '../components/kantor/scene/occlusion-fade-logic'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++
    console.log(`  PASS ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const CAMERA_POS = new THREE.Vector3(0, 1.5, 10)
const TARGET = new THREE.Vector3(0, 1.5, 0)

function makeCamera(position: THREE.Vector3, target: THREE.Vector3): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200)
  camera.position.copy(position)
  camera.lookAt(target)
  camera.updateMatrixWorld(true)
  return camera
}

/** Tembok tipis tegak lurus sinar, berpusat `distance` meter dari kamera. */
function wallAt(distance: number, w = 4, h = 3, t = 0.05): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, t),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
  )
  mesh.position.set(0, 1.5, 10 - distance)
  mesh.castShadow = true
  mesh.updateMatrixWorld(true)
  return mesh
}

function entryFor(mesh: THREE.Mesh): OccluderEntry {
  const material = mesh.material as THREE.MeshStandardMaterial
  return {
    mesh,
    material,
    baseOpacity: material.opacity,
    baseTransparent: material.transparent,
    baseDepthWrite: material.depthWrite,
    baseCastShadow: mesh.castShadow,
    current: material.opacity,
    target: material.opacity,
    lastHitAt: -Infinity,
  }
}

function singleRayHits(meshes: THREE.Mesh[]): Set<THREE.Mesh> {
  const out = new Set<THREE.Mesh>()
  raycastOccluders(new THREE.Raycaster(), CAMERA_POS, TARGET, meshes, out)
  return out
}

function spreadHits(camera: THREE.PerspectiveCamera, meshes: THREE.Mesh[]): Set<THREE.Mesh> {
  const out = new Set<THREE.Mesh>()
  raycastOccludersSpread(new THREE.Raycaster(), camera, TARGET, meshes, out)
  return out
}

console.log(`Ambang dekat: ${OCCLUSION_NEAR_DISTANCE_M} m (hold ${OCCLUSION_HOLD_S} dtk)`)

console.log('§1 Sinar tunggal: dekat memudar, jauh tetap opak')
{
  const veryNear = wallAt(0.3)
  const justInside = wallAt(0.45) // muka dekat 0,425 m
  const justOutside = wallAt(0.55) // muka dekat 0,525 m
  const oneMeter = wallAt(1.0)
  const oldThreshold = wallAt(2.5)
  const mid = wallAt(5.0)
  const nearTarget = wallAt(9.5)
  const atTarget = wallAt(10.0)
  const offRay = wallAt(0.4)
  offRay.position.x = 3 // lebar 4 m -> rentang x [1, 5], sinar di x=0 jelas meleset
  offRay.updateMatrixWorld(true)
  const behind = wallAt(-1)
  check('tembok 0,3 m dari kamera kena sinar', singleRayHits([veryNear]).has(veryNear))
  check('tembok 0,45 m (tepat di dalam ambang) kena sinar', singleRayHits([justInside]).has(justInside))
  check('tembok 0,55 m (tepat di luar ambang) TIDAK kena sinar', !singleRayHits([justOutside]).has(justOutside))
  check('tembok 1,0 m memotong sinar tapi TIDAK kena (di luar 0,5 m)', !singleRayHits([oneMeter]).has(oneMeter))
  check('tembok 2,5 m (ambang lama) TIDAK kena sinar', !singleRayHits([oldThreshold]).has(oldThreshold))
  check('tembok 5,0 m memotong sinar tapi TIDAK kena (jauh dari kamera)', !singleRayHits([mid]).has(mid))
  check('tembok 9,5 m (di dekat target) TIDAK kena sinar', !singleRayHits([nearTarget]).has(nearTarget))
  check('mesh di titik target sendiri TIDAK kena sinar', !singleRayHits([atTarget]).has(atTarget))
  check('tembok dekat tapi tidak di jalur sinar TIDAK kena', !singleRayHits([offRay]).has(offRay))
  check('tembok di belakang kamera TIDAK kena', !singleRayHits([behind]).has(behind))
}

console.log('§2 Multi-ray: ambang dekat berlaku per sinar')
{
  const camera = makeCamera(CAMERA_POS, TARGET)
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
  // Tembok kecil tepat di jalur sinar offset +X / +Y, 0,4 m dari kamera.
  // Ukuran 0,4 m: pada jarak sedekat ini kelima sinar baru menyebar
  // ~2,4 cm, jadi kotak 0,4 m menutupi sinar tetangga. Tembok diagonal
  // (yang harus jatuh DI ANTARA sinar) dibuat 0,1 m.
  const placeOnRay = (offset: THREE.Vector3, size = 0.4): THREE.Mesh => {
    const point = TARGET.clone().add(offset)
    const dir = point.clone().sub(CAMERA_POS).normalize()
    const pos = CAMERA_POS.clone().addScaledVector(dir, 0.4)
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xffffff }),
    )
    mesh.position.copy(pos)
    mesh.updateMatrixWorld(true)
    return mesh
  }
  const onRightRay = placeOnRay(right.clone().multiplyScalar(0.6))
  const onUpRay = placeOnRay(up.clone().multiplyScalar(0.6))
  // Tembok kecil di jalur diagonal (bukan satu dari 5 sinar), 0,4 m.
  const onDiagonal = placeOnRay(right.clone().multiplyScalar(1.5).addScaledVector(up, 1.5), 0.1)
  const farCenter = wallAt(5.0)
  check('tembok dekat hanya di sinar offset +X kena via spread', spreadHits(camera, [onRightRay]).has(onRightRay))
  check('tembok dekat hanya di sinar offset +Y kena via spread', spreadHits(camera, [onUpRay]).has(onUpRay))
  check('tembok dekat di luar 5 jalur sinar TIDAK kena', !spreadHits(camera, [onDiagonal]).has(onDiagonal))
  check('tembok jauh menutupi sinar tengah tetap TIDAK kena via spread', !spreadHits(camera, [farCenter]).has(farCenter))
}

console.log('§3 Stabilitas di batas ambang: hold 0,6 dtk mencegah flicker')
{
  // Tembok tetap di z = 9,5; kamera berayun sepanjang sumbu sinar sehingga
  // jarak tembok berosilasi 0,2 <-> 0,8 m (periode 0,5 dtk, lebih cepat
  // dari hold) — lalu kamera dijauhkan sampai jarak 4 m.
  const wall = wallAt(0.5, 4, 3, 0.05)
  const entries = new Map<THREE.Mesh, OccluderEntry>([[wall, entryFor(wall)]])
  const blocking = new Set<THREE.Mesh>()
  const camera = makeCamera(CAMERA_POS, TARGET)
  const step = (t: number) => {
    camera.position.set(0, 1.5, 10 + 0.3 * Math.sin((2 * Math.PI * t) / 0.5 - Math.PI / 2))
    camera.lookAt(TARGET)
    camera.updateMatrixWorld(true)
    const hits = spreadHits(camera, [wall])
    updateBlocking(entries, hits, t, blocking)
    for (let f = 0; f < 7; f++) applyFade(entries, blocking, 1 / 60)
  }
  let flips = 0
  let reversals = 0
  let prevBlocking = false
  let prevOpacity = 1
  let prevDelta = 0
  for (let t = 0; t <= 4.0001; t += 0.12) {
    step(t)
    const nowBlocking = blocking.has(wall)
    if (nowBlocking !== prevBlocking) flips++
    prevBlocking = nowBlocking
    const entry = entries.get(wall)!
    const delta = entry.current - prevOpacity
    if (prevDelta !== 0 && delta !== 0 && Math.sign(delta) !== Math.sign(prevDelta) && Math.abs(delta) > 0.002) {
      reversals++
    }
    if (Math.abs(delta) > 0.002) prevDelta = delta
    prevOpacity = entry.current
  }
  const settled = entries.get(wall)!.current
  check('osilasi masuk-keluar ambang: blocking tidak berbolak-balik', flips === 1, `flips=${flips}`)
  check('osilasi masuk-keluar ambang: opacity tidak berbalik arah', reversals === 0, `reversals=${reversals}`)
  check('opacity menetap di 0,18 (tidak pernah 0)', Math.abs(settled - OCCLUSION_FADED_OPACITY) < 0.005, `opacity=${settled.toFixed(3)}`)
  // Kamera dijauhkan: jarak tembok 4 m — setelah hold habis, restore penuh.
  for (let t = 4.12; t <= 6.0001; t += 0.12) {
    camera.position.set(0, 1.5, 13.5)
    camera.lookAt(TARGET)
    camera.updateMatrixWorld(true)
    const hits = spreadHits(camera, [wall])
    updateBlocking(entries, hits, t, blocking)
    for (let f = 0; f < 7; f++) applyFade(entries, blocking, 1 / 60)
  }
  const entry = entries.get(wall)!
  check('setelah kamera menjauh + hold habis: blocking bersih', !blocking.has(wall))
  check('setelah kamera menjauh: opacity kembali 1,0 + material pulih', entry.current > 0.99 && !entry.material.transparent && entry.material.depthWrite && wall.castShadow, `opacity=${entry.current.toFixed(3)}`)
}

console.log('§4 Jarak demo terdekat (kamera-target 3,86 m)')
{
  const demoCam = new THREE.Vector3(0, 1.5, 3.86)
  const demoTarget = new THREE.Vector3(0, 1.5, 0)
  const midWall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 3, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
  )
  midWall.position.set(0, 1.5, 3.86 - 3.0)
  midWall.updateMatrixWorld(true)
  const nearWall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 3, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
  )
  nearWall.position.set(0, 1.5, 3.86 - 0.4)
  nearWall.updateMatrixWorld(true)
  const hits = (meshes: THREE.Mesh[]) => {
    const out = new Set<THREE.Mesh>()
    raycastOccluders(new THREE.Raycaster(), demoCam, demoTarget, meshes, out)
    return out
  }
  check('waypoint demo: tembok 3,0 m dari kamera TIDAK kena sinar', !hits([midWall]).has(midWall))
  check('waypoint demo: tembok 0,4 m dari kamera kena sinar', hits([nearWall]).has(nearWall))
}

console.log('§5 applyFade: yang menghalangi memudar, yang jauh tetap solid')
{
  const nearWall = wallAt(0.4)
  const farWall = wallAt(5.0)
  const entries = new Map<THREE.Mesh, OccluderEntry>([
    [nearWall, entryFor(nearWall)],
    [farWall, entryFor(farWall)],
  ])
  const blocking = new Set<THREE.Mesh>([nearWall])
  for (let f = 0; f < 60; f++) applyFade(entries, blocking, 1 / 60)
  const nearEntry = entries.get(nearWall)!
  const farEntry = entries.get(farWall)!
  check(
    'tembok dekat yang menghalangi: opacity -> 0,18 + transparent + tanpa depthWrite/bayangan',
    Math.abs(nearEntry.current - OCCLUSION_FADED_OPACITY) < 0.01 &&
      nearEntry.material.transparent &&
      !nearEntry.material.depthWrite &&
      !nearWall.castShadow,
    `opacity=${nearEntry.current.toFixed(3)}`,
  )
  check(
    'tembok jauh yang tidak menghalangi: opacity tetap 1,0 + material utuh',
    farEntry.current === 1 &&
      !farEntry.material.transparent &&
      farEntry.material.depthWrite &&
      farWall.castShadow,
  )
}

console.log('§6 Pengecualian kandidat tidak berubah')
{
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }),
  )
  const screen = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.05), new THREE.MeshBasicMaterial({ color: 0xffffff }))
  const flagged = wallAt(1.0)
  flagged.userData.noOcclusionFade = true
  const plain = wallAt(1.0)
  check('kaca (transparan 0,25) bukan kandidat', !isOccluderCandidate(glass))
  check('layar MeshBasicMaterial bukan kandidat', !isOccluderCandidate(screen))
  check('mesh ber-flag noOcclusionFade bukan kandidat', !isOccluderCandidate(flagged))
  check('tembok MeshStandardMaterial opak tetap kandidat', isOccluderCandidate(plain))
}

console.log(`\n${pass} PASS, ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
