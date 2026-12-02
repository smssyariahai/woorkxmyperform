/**
 * Diadaptasi dari Ruang (yugienugraha/ruang v0.2.0, MIT © 2026 yugienugraha).
 * File asli: src/scene3d/textures.ts — dilisensikan di bawah lisensi MIT.
 * Di-port ke WOORK (Next.js 14 + React 18 + @react-three/fiber 8 + three 0.169).
 * Tidak ada perubahan kode; tekstur prosedural CanvasTexture tanpa file gambar eksternal.
 */

import * as THREE from 'three'

// Procedural canvas textures, so the 3D office ships without image or model files.
// Each texture is created once and cached.

const cache = new Map<string, THREE.Texture>()

function canvasTexture(key: string, width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.Texture {
  const cached = cache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.repeat.set(...repeat)
  }
  cache.set(key, texture)
  return texture
}

/** Deterministic pseudo-random numbers so textures look the same on every load. */
function random(seed: number) {
  let value = seed
  return () => {
    value = (value * 16807) % 2147483647
    return (value - 1) / 2147483646
  }
}

/** Warm parquet planks (like the reference office floor). */
export function woodFloor(repeat: [number, number]) {
  return canvasTexture(`wood-${repeat.join('x')}`, 512, 512, (ctx) => {
    const rand = random(7)
    const tones = ['#b98355', '#a9744a', '#c48f5f', '#b07b4f', '#9f6c43']
    const plankH = 64
    for (let row = 0; row < 512 / plankH; row += 1) {
      let x = row % 2 === 0 ? 0 : -96
      while (x < 512) {
        const width = 128 + Math.floor(rand() * 96)
        ctx.fillStyle = tones[Math.floor(rand() * tones.length)]
        ctx.fillRect(x, row * plankH, width, plankH)
        ctx.strokeStyle = 'rgba(60,35,20,0.18)'
        for (let grain = 0; grain < 5; grain += 1) {
          const y = row * plankH + 8 + rand() * (plankH - 16)
          ctx.beginPath(); ctx.moveTo(x + 4, y); ctx.bezierCurveTo(x + width / 3, y + 3, x + (2 * width) / 3, y - 3, x + width - 4, y); ctx.stroke()
        }
        ctx.fillStyle = 'rgba(50,28,15,0.55)'
        ctx.fillRect(x, row * plankH, 2, plankH)
        x += width
      }
      ctx.fillStyle = 'rgba(50,28,15,0.5)'
      ctx.fillRect(0, row * plankH, 512, 2)
    }
  }, repeat)
}

/** Light ceramic tiles for the pantry. */
export function tileFloor(repeat: [number, number]) {
  return canvasTexture(`tile-${repeat.join('x')}`, 256, 256, (ctx) => {
    ctx.fillStyle = '#e9e4da'; ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#d6cfc2'
    for (let i = 0; i <= 256; i += 64) { ctx.fillRect(i - 1, 0, 2, 256); ctx.fillRect(0, i - 1, 256, 2) }
  }, repeat)
}

export function carpet(color: string, repeat: [number, number]) {
  return canvasTexture(`carpet-${color}-${repeat.join('x')}`, 128, 128, (ctx) => {
    const rand = random(11)
    ctx.fillStyle = color; ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 900; i += 1) { ctx.fillStyle = `rgba(0,0,0,${rand() * 0.08})`; ctx.fillRect(rand() * 128, rand() * 128, 1, 1) }
  }, repeat)
}

export function grass(repeat: [number, number]) {
  return canvasTexture(`grass-${repeat.join('x')}`, 256, 256, (ctx) => {
    const rand = random(3)
    ctx.fillStyle = '#5d8f4e'; ctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 2600; i += 1) {
      const shade = 70 + Math.floor(rand() * 60)
      ctx.fillStyle = `rgb(${shade - 25},${shade + 55},${shade - 30})`
      ctx.fillRect(rand() * 256, rand() * 256, 2, 3)
    }
  }, repeat)
}

export function asphalt(repeat: [number, number]) {
  return canvasTexture(`asphalt-${repeat.join('x')}`, 256, 256, (ctx) => {
    const rand = random(5)
    ctx.fillStyle = '#3d4044'; ctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 3000; i += 1) { const g = 50 + Math.floor(rand() * 40); ctx.fillStyle = `rgb(${g},${g},${g + 4})`; ctx.fillRect(rand() * 256, rand() * 256, 1.5, 1.5) }
    ctx.fillStyle = '#e8dfa0'
    ctx.fillRect(0, 124, 110, 8); ctx.fillRect(146, 124, 110, 8)
  }, repeat)
}

export function pavingStones(repeat: [number, number]) {
  return canvasTexture(`paving-${repeat.join('x')}`, 256, 256, (ctx) => {
    ctx.fillStyle = '#b8b2a6'; ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#a19b8f'
    for (let y = 0; y < 256; y += 32) {
      ctx.fillRect(0, y, 256, 2)
      for (let x = (y / 32) % 2 === 0 ? 0 : 32; x < 256; x += 64) ctx.fillRect(x, y, 2, 32)
    }
  }, repeat)
}

/** Painted street-food sign: bold text on a coloured board. */
export function signTexture(text: string, background: string, foreground: string, subtitle?: string) {
  return canvasTexture(`sign-${text}-${background}-${subtitle ?? ''}`, 512, 160, (ctx) => {
    ctx.fillStyle = background; ctx.fillRect(0, 0, 512, 160)
    ctx.strokeStyle = foreground; ctx.lineWidth = 8; ctx.strokeRect(10, 10, 492, 140)
    ctx.fillStyle = foreground
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = 'bold 76px Georgia, "Times New Roman", serif'
    ctx.fillText(text, 256, subtitle ? 66 : 82)
    if (subtitle) { ctx.font = 'bold 30px Arial, sans-serif'; ctx.fillText(subtitle, 256, 124) }
  })
}

/**
 * Pengganti logo WOORK bila /logo.png gagal dimuat: wordmark "WOORK.id" di atas
 * putih, dengan warna yang sama seperti logo asli ("WOORK" biru tua, ".id"
 * biru muda). Dipakai LogoSign sebagai tekstur awal dan fallback.
 */
export function woorkLogoFallback() {
  return canvasTexture('woork-logo-fallback', 1024, 256, (ctx) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1024, 256)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.font = 'bold 150px Arial, sans-serif'
    const word = 'WOORK'
    const suffix = '.id'
    const startX = (1024 - ctx.measureText(word).width - ctx.measureText(suffix).width) / 2
    ctx.fillStyle = '#1d3f6e'
    ctx.fillText(word, startX, 132)
    ctx.fillStyle = '#6fb7de'
    ctx.fillText(suffix, startX + ctx.measureText(word).width, 132)
  })
}

/** The Indonesian flag: red over white. */
export function merahPutih() {
  return canvasTexture('merah-putih', 96, 64, (ctx) => {
    ctx.fillStyle = '#ce1126'; ctx.fillRect(0, 0, 96, 32)
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 32, 96, 32)
  })
}

export function screenTexture(active: boolean) {
  // Kompatibilitas: layar generik (tanpa divisi) = keluarga dashboard.
  return screenTextureForDivision(undefined, active)
}

// ---------------------------------------------------------------------------
// Monitor meja kerja — Fase 1: Workstation-First Behavior (gap 1.7).
//
// Monitor menampilkan VISUAL SIMULASI generik per divisi, BUKAN data
// pekerjaan nyata (keputusan Q3, spec §9): hanya balok, garis, dan label
// generik ("Panel", "Grafik", "Tugas", "Baris") — tidak ada angka atau nama
// yang bisa disangka data bisnis nyata. Badge "SIMULASI" selalu terlihat di
// header supaya jelas ini simulasi. Semua konten deterministik dari seed
// hash nama divisi (+ bucket waktu), jadi sama di semua load untuk divisi
// yang sama dan beda antar divisi.
// ---------------------------------------------------------------------------

/** Keluarga konten simulasi monitor, dipetakan dari nama divisi. */
export type ScreenFamily = 'finance' | 'hr' | 'engineering' | 'marketing' | 'executive' | 'customer' | 'dashboard'

const SCREEN_W = 256
const SCREEN_H = 160
const SCREEN_HEADER_H = 26
const SCREEN_CACHE_MAX = 64

/** Cache terpisah untuk layar monitor, dibatasi 64 entri (FIFO: entri terlama dihapus). */
const screenCache = new Map<string, THREE.Texture>()

function hashString(value: string): number {
  let hash = 5381
  for (let i = 0; i < value.length; i += 1) hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0
  return hash
}

/** Token kata (huruf/angka, huruf kecil) dari nama divisi — untuk keyword pendek seperti "hr", "cs", "it", "ai". */
function divisionTokens(name: string): string[] {
  return name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
}

/** Pemetaan nama divisi -> keluarga konten simulasi (pencocokan keyword case-insensitive). */
export function screenFamilyForDivision(divisionName: string | undefined): ScreenFamily {
  if (!divisionName) return 'dashboard'
  const lower = divisionName.toLowerCase()
  const tokens = divisionTokens(divisionName)
  const has = (...words: string[]) => words.some((word) => tokens.includes(word))
  if (lower.includes('finance') || lower.includes('keuangan')) return 'finance'
  if (has('hr', 'sdm') || lower.includes('human')) return 'hr'
  if (has('cs') || lower.includes('customer') || lower.includes('service') || lower.includes('support')) return 'customer'
  if (lower.includes('marketing') || lower.includes('sales') || lower.includes('promotion')) return 'marketing'
  if (has('ceo') || lower.includes('strategy') || lower.includes('legal') || lower.includes('command')) return 'executive'
  if (has('backend', 'frontend', 'devops', 'qa', 'ai', 'product', 'ui', 'ux', 'it', 'collaboration', 'engineering', 'engineer', 'automation', 'tech')) return 'engineering'
  return 'dashboard'
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Header bar gelap: nama divisi di kiri + badge amber "SIMULASI" di kanan (selalu terlihat). */
function drawScreenHeader(ctx: CanvasRenderingContext2D, label: string) {
  ctx.fillStyle = '#0e1a22'
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_HEADER_H)
  ctx.fillStyle = 'rgba(255,255,255,0.08)'
  ctx.fillRect(0, SCREEN_HEADER_H - 1, SCREEN_W, 1)
  // Badge SIMULASI (kanan) — digambar dulu supaya lebar label bisa dihitung.
  ctx.font = 'bold 11px Arial, sans-serif'
  const badgeText = 'SIMULASI'
  const badgeW = ctx.measureText(badgeText).width + 12
  const badgeH = 16
  const badgeX = SCREEN_W - badgeW - 8
  const badgeY = (SCREEN_HEADER_H - badgeH) / 2
  ctx.fillStyle = '#f5a623'
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 3)
  ctx.fill()
  ctx.fillStyle = '#1a1a1a'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5)
  // Nama divisi (kiri), dipotong dengan elipsis bila melebihi ruang sebelum badge.
  ctx.fillStyle = '#e8f0f2'
  ctx.textAlign = 'left'
  ctx.font = 'bold 12px Arial, sans-serif'
  const maxLabelW = badgeX - 16
  let text = label
  while (text.length > 1 && ctx.measureText(`${text}…`).width > maxLabelW) text = text.slice(0, -1)
  if (text !== label) text += '…'
  ctx.fillText(text, 8, SCREEN_HEADER_H / 2 + 0.5)
}

/** Label kecil bagian konten ("Panel" / "Grafik" / "Tugas" / "Baris"). */
function drawCaption(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.fillStyle = 'rgba(231,231,231,0.55)'
  ctx.font = '9px Arial, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, y)
}

const CHART_COLORS = ['#7ee0c3', '#a9d4ff', '#f2c58a']

function drawBarChart(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, h: number, count: number) {
  const barW = w / count
  for (let i = 0; i < count; i += 1) {
    const bh = h * (0.25 + rand() * 0.75)
    ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length]
    ctx.fillRect(x + i * barW + 2, y + h - bh, barW - 4, bh)
  }
  ctx.fillStyle = 'rgba(255,255,255,0.25)'
  ctx.fillRect(x, y + h, w, 1)
}

function drawLineChart(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, h: number, points: number) {
  ctx.strokeStyle = '#7ee0c3'
  ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = 0; i < points; i += 1) {
    const px = x + (i / (points - 1)) * w
    const py = y + h - h * (0.2 + rand() * 0.7)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()
  ctx.lineWidth = 1
}

function drawTableRows(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, rows: number, rowH: number) {
  for (let i = 0; i < rows; i += 1) {
    const ry = y + i * rowH
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.02)'
    ctx.fillRect(x, ry, w, rowH - 3)
    ctx.fillStyle = '#a9d4ff'
    ctx.fillRect(x + 6, ry + rowH / 2 - 2, 8 + rand() * 30, 4)
    ctx.fillStyle = '#7ee0c3'
    ctx.fillRect(x + w * 0.55, ry + rowH / 2 - 2, 20 + rand() * 40, 4)
  }
}

/** Baris daftar generik: titik + dua balok (dipakai HR dan daftar tugas). */
function drawListRows(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, rows: number, rowH: number) {
  for (let i = 0; i < rows; i += 1) {
    const ry = y + i * rowH
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fillRect(x, ry, w, rowH - 3)
    ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length]
    ctx.fillRect(x + 6, ry + rowH / 2 - 4, 8, 8)
    ctx.fillStyle = '#e7e7e7'
    ctx.fillRect(x + 20, ry + rowH / 2 - 5, 40 + rand() * 60, 4)
    ctx.fillStyle = 'rgba(231,231,231,0.4)'
    ctx.fillRect(x + 20, ry + rowH / 2 + 2, 25 + rand() * 40, 3)
  }
}

/** Baris-baris kode: garis warna dengan indentasi bervariasi. */
function drawCodeLines(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, lines: number, lineH: number) {
  const colors = ['#7ee0c3', '#f2c58a', '#a9d4ff', '#e7e7e7', '#c792ea']
  for (let i = 0; i < lines; i += 1) {
    const indent = (i % 4) * 10
    const len = 30 + rand() * Math.max(10, w - indent - 40)
    ctx.fillStyle = colors[i % colors.length]
    ctx.fillRect(x + indent, y + i * lineH, len, 4)
  }
}

/** Baris gaya chat: gelembung kiri/kanan bergantian. */
function drawChatRows(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, rows: number, rowH: number) {
  for (let i = 0; i < rows; i += 1) {
    const left = i % 2 === 0
    const bw = 60 + rand() * 70
    const bx = left ? x : x + w - bw
    ctx.fillStyle = left ? '#2a4a5a' : '#33523a'
    roundRectPath(ctx, bx, y + i * rowH, bw, rowH - 6, 6)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillRect(bx + 8, y + i * rowH + (rowH - 6) / 2 - 1.5, bw - 16, 3)
  }
}

/** Grid dashboard 2x2: tiap panel berisi balok mini. */
function drawDashboardGrid(ctx: CanvasRenderingContext2D, rand: () => number, x: number, y: number, w: number, h: number) {
  const gap = 8
  const pw = (w - gap) / 2
  const ph = (h - gap) / 2
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 2; col += 1) {
      const px = x + col * (pw + gap)
      const py = y + row * (ph + gap)
      ctx.fillStyle = 'rgba(255,255,255,0.06)'
      ctx.fillRect(px, py, pw, ph)
      drawCaption(ctx, 'Panel', px + 6, py + 12)
      for (let bar = 0; bar < 4; bar += 1) {
        const bh = (ph - 24) * (0.3 + rand() * 0.7)
        ctx.fillStyle = CHART_COLORS[bar % CHART_COLORS.length]
        ctx.fillRect(px + 8 + bar * ((pw - 16) / 4), py + ph - 6 - bh, (pw - 16) / 4 - 4, bh)
      }
    }
  }
}

/** Konten simulasi di bawah header, sesuai keluarga divisi. Area: x 8..248, y 34..152. */
function drawScreenContent(ctx: CanvasRenderingContext2D, family: ScreenFamily, rand: () => number) {
  const x = 8
  const y = SCREEN_HEADER_H + 8
  const w = SCREEN_W - 16
  switch (family) {
    case 'finance':
      drawCaption(ctx, 'Panel', x, y + 10)
      drawTableRows(ctx, rand, x, y + 14, w, 4, 16)
      drawCaption(ctx, 'Grafik', x, y + 90)
      drawBarChart(ctx, rand, x, y + 94, w, 22, 8)
      break
    case 'hr':
      drawCaption(ctx, 'Tugas', x, y + 10)
      drawListRows(ctx, rand, x, y + 14, w, 5, 20)
      break
    case 'engineering':
      drawCaption(ctx, 'Panel', x, y + 10)
      drawCodeLines(ctx, rand, x, y + 16, w, 8, 13)
      break
    case 'marketing':
      drawCaption(ctx, 'Grafik', x, y + 10)
      drawLineChart(ctx, rand, x, y + 16, w, 44, 9)
      drawCaption(ctx, 'Panel', x, y + 74)
      drawBarChart(ctx, rand, x, y + 78, w, 38, 7)
      break
    case 'executive':
      drawCaption(ctx, 'Panel', x, y + 10)
      drawTableRows(ctx, rand, x, y + 14, w, 3, 16)
      drawCaption(ctx, 'Grafik', x, y + 74)
      drawBarChart(ctx, rand, x, y + 78, w, 38, 8)
      break
    case 'customer':
      drawCaption(ctx, 'Tugas', x, y + 10)
      drawChatRows(ctx, rand, x, y + 14, w, 5, 20)
      break
    case 'dashboard':
    default:
      drawDashboardGrid(ctx, rand, x, y, w, SCREEN_H - y - 8)
      break
  }
}

/**
 * Tekstur layar monitor meja kerja per divisi (256x160).
 *
 * - Tidak aktif: layar gelap.
 * - Aktif: header berisi nama divisi + badge "SIMULASI", di bawahnya konten
 *   simulasi generik sesuai keluarga divisi — tanpa data bisnis nyata.
 * - `timeBucket` (default 0) ikut ke seed/cache key: layar berubah halus
 *   tiap bucket (pemanggil memakai bucket 60 detik). Deterministik: seed
 *   yang sama selalu menghasilkan gambar yang sama.
 */
export function screenTextureForDivision(divisionName: string | undefined, active: boolean, timeBucket = 0): THREE.Texture {
  const normalized = (divisionName ?? '').trim()
  const key = active ? `divscreen-${normalized.toLowerCase()}-${timeBucket}` : 'divscreen-off'
  const cached = screenCache.get(key)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  canvas.width = SCREEN_W
  canvas.height = SCREEN_H
  const ctx = canvas.getContext('2d')
  if (ctx) {
    if (!active) {
      ctx.fillStyle = '#0d1112'
      ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
    } else {
      ctx.fillStyle = '#15313a'
      ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
      drawScreenHeader(ctx, normalized || 'Panel')
      const seed = ((hashString(normalized.toLowerCase()) ^ Math.imul(timeBucket, 2654435761)) >>> 0) % 2147483646 + 1
      drawScreenContent(ctx, screenFamilyForDivision(normalized || undefined), random(seed))
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  screenCache.set(key, texture)
  // Batas cache 64 entri: hapus entri terlama (Map menjaga urutan sisipan).
  while (screenCache.size > SCREEN_CACHE_MAX) {
    const oldest = screenCache.keys().next().value
    if (oldest === undefined) break
    screenCache.get(oldest)?.dispose()
    screenCache.delete(oldest)
  }
  return texture
}

/** A retro game on the arcade screens: a grid of bricks, a paddle and a ball. */
export function arcadeScreen() {
  return canvasTexture('arcade-screen', 128, 100, (ctx) => {
    ctx.fillStyle = '#0b1026'; ctx.fillRect(0, 0, 128, 100)
    const colors = ['#e63946', '#f4a261', '#f4d35e', '#2a9d8f', '#3a86ff']
    colors.forEach((color, row) => { ctx.fillStyle = color; for (let col = 0; col < 8; col += 1) ctx.fillRect(6 + col * 15, 10 + row * 7, 13, 5) })
    ctx.fillStyle = '#ffffff'; ctx.fillRect(52, 88, 26, 4); ctx.fillRect(70, 64, 4, 4)
  })
}

