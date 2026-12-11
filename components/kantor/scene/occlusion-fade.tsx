/**
 * Komponen R3F transparansi oklusi kamera (2026-12-09) — logika murni di
 * `occlusion-fade-logic.ts`. Dipasang di dalam <Canvas> Office3D, SETELAH
 * <Controls> supaya posisi kamera sudah final di frame yang sama.
 *
 * Cara kerja tiap frame:
 * 1. Baca target orbit dari ViewHandle (fokus kamera — agent yang
 *    diikuti, ruangan demo, atau titik tengah gedung saat orbit bebas).
 * 2. Tiap 120 ms, raycast multi-ray (5 sinar: tengah + salib ±0,6 m)
 *    kamera -> target terhadap mesh kandidat di dalam grup environment.
 *    HANYA tabrakan yang lebih dekat dari 0,5 m dari kamera yang dihitung
 *    (`OCCLUSION_NEAR_DISTANCE_M`) — tembok/furnitur yang jauh dari kamera
 *    tetap opak walau memotong sinar. Hasilnya digabung ke `blocking`
 *    dengan hysteresis + hold 0,6 dtk (lihat `updateBlocking` di logika) —
 *    satu-dua check yang meleset saat kamera menyapu tepi tembok tidak
 *    membalikkan fade (anti-flicker), dan hold yang sama menstabilkan
 *    batas ambang 0,5 m saat kamera berayun masuk-keluar zona dekat.
 * 3. Tiap frame, lerp opacity mesh yang menghalangi -> 0,18 dan yang
 *    bebas -> 1 (`applyFade`).
 *
 * Kandidat dikumpulkan ulang saat lantai/gedung/layout berubah (struktur
 * scene berubah); entry yang mesh-nya bertahan (mis. dinding lantai 1)
 * mempertahankan opacity lerps-nya supaya tidak ada kedipan.
 */

'use client'

import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  OCCLUSION_CHECK_INTERVAL_S,
  applyFade,
  collectOccluders,
  raycastOccludersSpread,
  restoreEntry,
  updateBlocking,
  type OccluderEntry,
} from './occlusion-fade-logic'
import type { Building, FloorView, OfficeLayout } from './office3d-layout'

/** Subset ViewHandle Office3D yang dipakai di sini (hanya getView). */
export interface OcclusionViewHandle {
  getView: () => { position: [number, number, number]; target: [number, number, number] } | null
}

export function OcclusionFade({ envRef, view, floor, building, layout }: {
  /** Grup pembungkus <Environment> + meja lantai 1 (semua yang boleh di-fade). */
  envRef: RefObject<THREE.Group>
  view: { current: OcclusionViewHandle | null }
  /** Dipakai sebagai pemicu pengumpulan ulang saat struktur scene berubah. */
  floor: FloorView
  building: Building
  layout: OfficeLayout
}) {
  const camera = useThree((state) => state.camera)
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  const entriesRef = useRef(new Map<THREE.Mesh, OccluderEntry>())
  const blockingRef = useRef(new Set<THREE.Mesh>())
  const hitsRef = useRef(new Set<THREE.Mesh>())
  const lastCheckRef = useRef(-1)
  const targetPoint = useMemo(() => new THREE.Vector3(), [])

  // Kumpulkan kandidat tiap kali struktur scene berubah.
  useEffect(() => {
    const root = envRef.current
    if (!root) return
    const next = new Map<THREE.Mesh, OccluderEntry>()
    for (const mesh of collectOccluders(root)) {
      const prev = entriesRef.current.get(mesh)
      if (prev) {
        next.set(mesh, prev)
        continue
      }
      const material = mesh.material as THREE.MeshStandardMaterial
      next.set(mesh, {
        mesh,
        material,
        baseOpacity: material.opacity,
        baseTransparent: material.transparent,
        baseDepthWrite: material.depthWrite,
        baseCastShadow: mesh.castShadow,
        current: material.opacity,
        target: material.opacity,
        lastHitAt: -Infinity,
      })
    }
    // Mesh yang hilang dari scene: kembalikan ke keadaan semula.
    for (const [mesh, entry] of entriesRef.current) {
      if (!next.has(mesh)) restoreEntry(entry)
    }
    entriesRef.current = next
  }, [envRef, floor, building, layout])

  // Bersihkan saat unmount (ganti halaman / unmount Canvas).
  useEffect(() => () => {
    for (const entry of entriesRef.current.values()) restoreEntry(entry)
    entriesRef.current.clear()
  }, [])

  useFrame((state, delta) => {
    const currentView = view.current?.getView()
    if (!currentView) return
    targetPoint.set(currentView.target[0], currentView.target[1], currentView.target[2])
    const now = state.clock.elapsedTime
    if (now - lastCheckRef.current >= OCCLUSION_CHECK_INTERVAL_S) {
      lastCheckRef.current = now
      const hits = hitsRef.current
      hits.clear()
      raycastOccludersSpread(raycaster, camera, targetPoint, [...entriesRef.current.keys()], hits)
      // Hysteresis + hold: mesh yang sempat meleset satu-dua check tetap
      // dianggap menghalangi sampai 0,6 dtk — tidak ada bolak-balik fade.
      updateBlocking(entriesRef.current, hits, now, blockingRef.current)
    }
    applyFade(entriesRef.current, blockingRef.current, delta)
  })
  return null
}
