'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiJson } from '@/lib/api-client'

/**
 * Panel "Rutinitas & Aktivitas Agent" — bagian Fase 2 (Daily Routine Engine)
 * di dalam drawer Musala & Morning Briefing (KantorActivityPanels).
 *
 * Hanya OWNER/ADMIN (canManage) — dipasang di dalam blok canManage drawer.
 * Semua nilai per tenant, dibaca via GET /api/kantor/routine dan disimpan
 * via PUT /api/kantor/routine (kontrak API Fase 2, dibangun agen backend
 * paralel — komponen ini HANYA memakai bentuk kontrak itu).
 *
 * Jadwal harian default §5 (dikunci user 2026-12-02) ditampilkan sebagai
 * referensi read-only di bawah form; angka yang bisa diubah adalah yang
 * ada di kontrak API. Lokasi salat TIDAK diatur di sini — tetap dari
 * Pengaturan Musala di atas (default Jakarta BELUM terkonfirmasi admin).
 *
 * Kapasitas musala 9 saf (1 imam + 4 + 4, audit Fase 0 §5.3) ditampilkan
 * read-only: peserta salat ke-10 s.d. ke-16 menumpuk bila tanpa kelompok.
 */

export interface RoutineSettings {
  schedule: {
    workDays: number[]
    workStart: string
    workEnd: string
    breakStart: string
    breakEnd: string
    briefingTime: string
    briefingDurationMin: number
    sleepTime: string
    wakeTime: string
    timezone: string
  }
  behavior: {
    workstationFirst: boolean
    allowPersonalBreak: boolean
    allowWaterBreak: boolean
    allowRandomRecreationWorkHours: boolean
    restroomPerDayMin: number
    restroomPerDayMax: number
    restroomDurationMin: number
    restroomDurationMax: number
    waterBreakDurationMin: number
    waterBreakDurationMax: number
  }
  prayer: {
    enabled: boolean
    groupCount: number
    groupSize: number
    fridayPrayer: boolean
  }
  afterWork: {
    residenceRoutine: boolean
    recreation: boolean
  }
}

export const ROUTINE_DEFAULTS: RoutineSettings = {
  schedule: {
    workDays: [1, 2, 3, 4, 5],
    workStart: '08:10',
    workEnd: '17:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    briefingTime: '08:00',
    briefingDurationMin: 10,
    sleepTime: '22:00',
    wakeTime: '06:00',
    timezone: 'Asia/Jakarta',
  },
  behavior: {
    workstationFirst: true,
    allowPersonalBreak: true,
    allowWaterBreak: true,
    allowRandomRecreationWorkHours: false,
    restroomPerDayMin: 1,
    restroomPerDayMax: 3,
    restroomDurationMin: 2,
    restroomDurationMax: 5,
    waterBreakDurationMin: 1,
    waterBreakDurationMax: 3,
  },
  prayer: {
    enabled: true,
    groupCount: 2,
    groupSize: 8,
    fridayPrayer: false,
  },
  afterWork: {
    residenceRoutine: true,
    recreation: true,
  },
}

/** Kapasitas musala (read-only, audit Fase 0 §5.3): 1 imam + 4 + 4 saf. */
export const MUSALA_CAPACITY = 9

const TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura']

const DAY_LABELS: { day: number; label: string }[] = [
  { day: 1, label: 'Sen' },
  { day: 2, label: 'Sel' },
  { day: 3, label: 'Rab' },
  { day: 4, label: 'Kam' },
  { day: 5, label: 'Jum' },
  { day: 6, label: 'Sab' },
  { day: 0, label: 'Min' },
]

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function toMinutes(t: string): number | null {
  if (!TIME_RE.test(t)) return null
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

function fmtMinutes(total: number): string {
  const h = Math.floor(total / 60) % 24
  const m = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function inputCls(extra = '') {
  return `w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink dark:bg-slate-900 ${extra}`
}

function errCls(hasError: boolean) {
  return hasError ? 'border-danger' : ''
}

type Errors = Record<string, string>

function validate(v: RoutineSettings): Errors {
  const e: Errors = {}
  const s = v.schedule
  const b = v.behavior
  const p = v.prayer

  for (const [key, val] of [
    ['workStart', s.workStart],
    ['workEnd', s.workEnd],
    ['breakStart', s.breakStart],
    ['breakEnd', s.breakEnd],
    ['briefingTime', s.briefingTime],
    ['sleepTime', s.sleepTime],
    ['wakeTime', s.wakeTime],
  ] as const) {
    if (!TIME_RE.test(val)) e[key] = 'Format jam harus HH:MM (00:00–23:59).'
  }
  if (s.workDays.length === 0) e.workDays = 'Pilih minimal satu hari kerja.'
  const ws = toMinutes(s.workStart)
  const we = toMinutes(s.workEnd)
  const bs = toMinutes(s.breakStart)
  const be = toMinutes(s.breakEnd)
  const bt = toMinutes(s.briefingTime)
  if (ws !== null && we !== null && ws >= we) e.workEnd = 'Jam selesai kerja harus setelah jam mulai kerja.'
  if (bs !== null && be !== null && bs >= be) e.breakEnd = 'Jam selesai istirahat harus setelah jam mulai istirahat.'
  if (ws !== null && we !== null && bs !== null && be !== null && (bs < ws || be > we)) {
    e.breakStart = 'Istirahat harus berada di dalam jam kerja.'
  }
  if (bt !== null && ws !== null && bt >= ws) {
    e.briefingTime = 'Briefing harus dimulai sebelum jam kerja (default 08:00, kerja 08:10).'
  }
  if (bt !== null && ws !== null && s.briefingDurationMin > 0 && bt + s.briefingDurationMin > ws) {
    e.briefingDurationMin = `Briefing harus selesai sebelum jam kerja dimulai (${fmtMinutes(ws)}).`
  }
  if (s.sleepTime === s.wakeTime && TIME_RE.test(s.sleepTime)) {
    e.sleepTime = 'Jam tidur dan jam bangun tidak boleh sama.'
  }
  if (!Number.isInteger(s.briefingDurationMin) || s.briefingDurationMin < 1 || s.briefingDurationMin > 60) {
    e.briefingDurationMin = 'Durasi briefing 1–60 menit.'
  }
  const num = (key: string, val: number, min: number, max: number, label: string) => {
    if (!Number.isInteger(val) || val < min || val > max) e[key] = `${label} harus ${min}–${max}.`
  }
  num('restroomPerDayMin', b.restroomPerDayMin, 0, 10, 'Min. ke toilet/hari')
  num('restroomPerDayMax', b.restroomPerDayMax, 0, 10, 'Maks. ke toilet/hari')
  num('restroomDurationMin', b.restroomDurationMin, 1, 30, 'Min. durasi toilet')
  num('restroomDurationMax', b.restroomDurationMax, 1, 30, 'Maks. durasi toilet')
  num('waterBreakDurationMin', b.waterBreakDurationMin, 1, 10, 'Min. durasi minum')
  num('waterBreakDurationMax', b.waterBreakDurationMax, 1, 10, 'Maks. durasi minum')
  if (b.restroomPerDayMin > b.restroomPerDayMax) e.restroomPerDayMax = 'Maks. harus ≥ min.'
  if (b.restroomDurationMin > b.restroomDurationMax) e.restroomDurationMax = 'Maks. harus ≥ min.'
  if (b.waterBreakDurationMin > b.waterBreakDurationMax) e.waterBreakDurationMax = 'Maks. harus ≥ min.'
  num('groupCount', p.groupCount, 1, 4, 'Jumlah kelompok salat')
  num('groupSize', p.groupSize, 1, 16, 'Ukuran kelompok salat')
  return e
}

function mergeWithDefaults(raw: unknown): RoutineSettings {
  const d = ROUTINE_DEFAULTS
  if (!raw || typeof raw !== 'object') return structuredClone(d)
  const r = raw as Partial<RoutineSettings>
  return {
    schedule: { ...d.schedule, ...(r.schedule ?? {}) },
    behavior: { ...d.behavior, ...(r.behavior ?? {}) },
    prayer: { ...d.prayer, ...(r.prayer ?? {}) },
    afterWork: { ...d.afterWork, ...(r.afterWork ?? {}) },
  }
}

export function RoutineSettingsPanel() {
  const [form, setForm] = useState<RoutineSettings>(() => structuredClone(ROUTINE_DEFAULTS))
  const [saved, setSaved] = useState<RoutineSettings>(() => structuredClone(ROUTINE_DEFAULTS))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await apiJson<RoutineSettings>('/api/kantor/routine', { cache: 'no-store' })
      const merged = mergeWithDefaults(data)
      setForm(merged)
      setSaved(structuredClone(merged))
      setErrors(validate(merged))
    } catch (err) {
      // API routine (agen backend paralel) mungkin belum aktif: tetap tampilkan
      // default agar form bisa dilihat; simpan akan menampilkan error yang sama.
      setLoadError(err instanceof Error ? err.message : 'Gagal memuat pengaturan rutinitas.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved])
  const liveErrors = useMemo(() => validate(form), [form])
  const shownErrors = touched ? liveErrors : errors
  const hasErrors = Object.keys(liveErrors).length > 0

  const setSchedule = (patch: Partial<RoutineSettings['schedule']>) =>
    setForm((f) => ({ ...f, schedule: { ...f.schedule, ...patch } }))
  const setBehavior = (patch: Partial<RoutineSettings['behavior']>) =>
    setForm((f) => ({ ...f, behavior: { ...f.behavior, ...patch } }))
  const setPrayer = (patch: Partial<RoutineSettings['prayer']>) =>
    setForm((f) => ({ ...f, prayer: { ...f.prayer, ...patch } }))
  const setAfterWork = (patch: Partial<RoutineSettings['afterWork']>) =>
    setForm((f) => ({ ...f, afterWork: { ...f.afterWork, ...patch } }))

  const toggleDay = (day: number) => {
    const days = form.schedule.workDays.includes(day)
      ? form.schedule.workDays.filter((d) => d !== day)
      : [...form.schedule.workDays, day].sort((a, b) => a - b)
    setSchedule({ workDays: days })
  }

  const save = async () => {
    setTouched(true)
    setNotice(null)
    setSaveError(null)
    const errs = validate(form)
    setErrors(errs)
    if (Object.keys(errs).length > 0) {
      setSaveError('Periksa kembali isian yang ditandai — masih ada yang tidak valid.')
      return
    }
    setSaving(true)
    try {
      const data = await apiJson<RoutineSettings>('/api/kantor/routine', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const merged = mergeWithDefaults(data)
      setForm(merged)
      setSaved(structuredClone(merged))
      setNotice('Pengaturan rutinitas tersimpan.')
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan rutinitas.')
    } finally {
      setSaving(false)
    }
  }

  const resetDefaults = () => {
    setForm(structuredClone(ROUTINE_DEFAULTS))
    setTouched(true)
    setErrors(validate(ROUTINE_DEFAULTS))
    setNotice(null)
    setSaveError(null)
  }

  const groupTotal = form.prayer.groupCount * form.prayer.groupSize
  const groupFits = form.prayer.groupSize <= MUSALA_CAPACITY

  return (
    <section aria-label="Rutinitas dan aktivitas agent">
      <h3 className="text-sm font-semibold text-ink">Rutinitas &amp; Aktivitas Agent</h3>
      <p className="mt-1 text-xs text-muted">
        Jadwal harian, perilaku workstation, salat, dan aktivitas setelah kerja — berlaku per tenant (kantor ini).
      </p>

      {loading && <p className="mt-2 text-sm text-muted">Memuat pengaturan rutinitas…</p>}
      {loadError && (
        <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          Pengaturan rutinitas belum termuat ({loadError}). Nilai di bawah ini adalah default — simpan akan dicoba lagi ke API.
        </p>
      )}
      {notice && (
        <p className="mt-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>
      )}
      {saveError && (
        <p className="mt-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{saveError}</p>
      )}

      <div className="mt-3 flex flex-col gap-4 text-sm">
        {/* --- (a) Jadwal kerja --- */}
        <fieldset>
          <legend className="font-medium text-ink">Jadwal Kerja</legend>
          <div className="mt-2 flex flex-col gap-3">
            <div>
              <span className="text-muted">Hari kerja</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {DAY_LABELS.map(({ day, label }) => {
                  const active = form.schedule.workDays.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDay(day)}
                      className={`rounded-full border px-2.5 py-1 text-xs ${active ? 'border-brand bg-brand/10 font-medium text-ink' : 'text-muted hover:text-ink'}`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {shownErrors.workDays && <p className="mt-1 text-xs text-danger">{shownErrors.workDays}</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-muted">Mulai kerja
                <input type="time" value={form.schedule.workStart} onChange={(e) => setSchedule({ workStart: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.workStart)}`)} />
                {shownErrors.workStart && <span className="mt-1 block text-xs text-danger">{shownErrors.workStart}</span>}
              </label>
              <label className="text-muted">Selesai kerja
                <input type="time" value={form.schedule.workEnd} onChange={(e) => setSchedule({ workEnd: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.workEnd)}`)} />
                {shownErrors.workEnd && <span className="mt-1 block text-xs text-danger">{shownErrors.workEnd}</span>}
              </label>
              <label className="text-muted">Mulai istirahat
                <input type="time" value={form.schedule.breakStart} onChange={(e) => setSchedule({ breakStart: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.breakStart)}`)} />
                {shownErrors.breakStart && <span className="mt-1 block text-xs text-danger">{shownErrors.breakStart}</span>}
              </label>
              <label className="text-muted">Selesai istirahat
                <input type="time" value={form.schedule.breakEnd} onChange={(e) => setSchedule({ breakEnd: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.breakEnd)}`)} />
                {shownErrors.breakEnd && <span className="mt-1 block text-xs text-danger">{shownErrors.breakEnd}</span>}
              </label>
              <label className="text-muted">Jam briefing
                <input type="time" value={form.schedule.briefingTime} onChange={(e) => setSchedule({ briefingTime: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.briefingTime)}`)} />
                {shownErrors.briefingTime && <span className="mt-1 block text-xs text-danger">{shownErrors.briefingTime}</span>}
              </label>
              <label className="text-muted">Durasi briefing (mnt, 1–60)
                <input type="number" min={1} max={60} value={form.schedule.briefingDurationMin} onChange={(e) => setSchedule({ briefingDurationMin: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.briefingDurationMin)}`)} />
                {shownErrors.briefingDurationMin && <span className="mt-1 block text-xs text-danger">{shownErrors.briefingDurationMin}</span>}
              </label>
              <label className="text-muted">Jam tidur
                <input type="time" value={form.schedule.sleepTime} onChange={(e) => setSchedule({ sleepTime: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.sleepTime)}`)} />
                {shownErrors.sleepTime && <span className="mt-1 block text-xs text-danger">{shownErrors.sleepTime}</span>}
              </label>
              <label className="text-muted">Jam bangun
                <input type="time" value={form.schedule.wakeTime} onChange={(e) => setSchedule({ wakeTime: e.target.value })} className={inputCls(`mt-1 ${errCls(!!shownErrors.wakeTime)}`)} />
                {shownErrors.wakeTime && <span className="mt-1 block text-xs text-danger">{shownErrors.wakeTime}</span>}
              </label>
              <label className="text-muted">Zona waktu
                <select value={form.schedule.timezone} onChange={(e) => setSchedule({ timezone: e.target.value })} className={inputCls('mt-1')}>
                  {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs text-muted">
              Jadwal harian §5 (dikunci): 06:00–07:30 aktivitas pagi di Residence · 07:30–07:55 persiapan/perjalanan · 07:55–08:00 kumpul · 08:00–08:10 briefing · 08:10–12:00 kerja · 12:00–13:00 istirahat + salat · 13:00–17:00 kerja · 17:00–17:15 persiapan pulang · 17:15–22:00 bebas · 22:00–06:00 istirahat di Residence.
            </p>
          </div>
        </fieldset>

        {/* --- (b) Perilaku workstation --- */}
        <fieldset>
          <legend className="font-medium text-ink">Perilaku Workstation</legend>
          <div className="mt-2 flex flex-col gap-3">
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.behavior.workstationFirst} onChange={(e) => setBehavior({ workstationFirst: e.target.checked })} />
              Workstation-first — agent tanpa tugas standby di workstation saat jam kerja
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.behavior.allowPersonalBreak} onChange={(e) => setBehavior({ allowPersonalBreak: e.target.checked })} />
              Izinkan personal break (ke toilet)
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.behavior.allowWaterBreak} onChange={(e) => setBehavior({ allowWaterBreak: e.target.checked })} />
              Izinkan water break (minum di pantry/dispenser)
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.behavior.allowRandomRecreationWorkHours} onChange={(e) => setBehavior({ allowRandomRecreationWorkHours: e.target.checked })} />
              Izinkan rekreasi acak saat jam kerja
              <span className="text-xs text-muted">(default OFF — Fase 1: agent standby di meja, bukan tur lounge)</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-muted">Ke toilet/hari — min. (0–10)
                <input type="number" min={0} max={10} value={form.behavior.restroomPerDayMin} onChange={(e) => setBehavior({ restroomPerDayMin: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.restroomPerDayMin)}`)} />
                {shownErrors.restroomPerDayMin && <span className="mt-1 block text-xs text-danger">{shownErrors.restroomPerDayMin}</span>}
              </label>
              <label className="text-muted">Ke toilet/hari — maks. (0–10)
                <input type="number" min={0} max={10} value={form.behavior.restroomPerDayMax} onChange={(e) => setBehavior({ restroomPerDayMax: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.restroomPerDayMax)}`)} />
                {shownErrors.restroomPerDayMax && <span className="mt-1 block text-xs text-danger">{shownErrors.restroomPerDayMax}</span>}
              </label>
              <label className="text-muted">Durasi toilet — min. (mnt, 1–30)
                <input type="number" min={1} max={30} value={form.behavior.restroomDurationMin} onChange={(e) => setBehavior({ restroomDurationMin: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.restroomDurationMin)}`)} />
                {shownErrors.restroomDurationMin && <span className="mt-1 block text-xs text-danger">{shownErrors.restroomDurationMin}</span>}
              </label>
              <label className="text-muted">Durasi toilet — maks. (mnt, 1–30)
                <input type="number" min={1} max={30} value={form.behavior.restroomDurationMax} onChange={(e) => setBehavior({ restroomDurationMax: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.restroomDurationMax)}`)} />
                {shownErrors.restroomDurationMax && <span className="mt-1 block text-xs text-danger">{shownErrors.restroomDurationMax}</span>}
              </label>
              <label className="text-muted">Durasi minum — min. (mnt, 1–10)
                <input type="number" min={1} max={10} value={form.behavior.waterBreakDurationMin} onChange={(e) => setBehavior({ waterBreakDurationMin: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.waterBreakDurationMin)}`)} />
                {shownErrors.waterBreakDurationMin && <span className="mt-1 block text-xs text-danger">{shownErrors.waterBreakDurationMin}</span>}
              </label>
              <label className="text-muted">Durasi minum — maks. (mnt, 1–10)
                <input type="number" min={1} max={10} value={form.behavior.waterBreakDurationMax} onChange={(e) => setBehavior({ waterBreakDurationMax: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.waterBreakDurationMax)}`)} />
                {shownErrors.waterBreakDurationMax && <span className="mt-1 block text-xs text-danger">{shownErrors.waterBreakDurationMax}</span>}
              </label>
            </div>
          </div>
        </fieldset>

        {/* --- (c) Salat --- */}
        <fieldset>
          <legend className="font-medium text-ink">Salat</legend>
          <div className="mt-2 flex flex-col gap-3">
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.prayer.enabled} onChange={(e) => setPrayer({ enabled: e.target.checked })} />
              Aktifkan rutinitas salat
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-muted">Jumlah kelompok (1–4)
                <input type="number" min={1} max={4} value={form.prayer.groupCount} onChange={(e) => setPrayer({ groupCount: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.groupCount)}`)} />
                {shownErrors.groupCount && <span className="mt-1 block text-xs text-danger">{shownErrors.groupCount}</span>}
              </label>
              <label className="text-muted">Ukuran kelompok (1–16)
                <input type="number" min={1} max={16} value={form.prayer.groupSize} onChange={(e) => setPrayer({ groupSize: Number(e.target.value) })} className={inputCls(`mt-1 ${errCls(!!shownErrors.groupSize)}`)} />
                {shownErrors.groupSize && <span className="mt-1 block text-xs text-danger">{shownErrors.groupSize}</span>}
              </label>
            </div>
            <p className="rounded-lg border px-3 py-2 text-xs text-muted">
              Kapasitas musala: <span className="font-medium text-ink">{MUSALA_CAPACITY} saf</span> (1 imam + 4 + 4) — read-only.
              {' '}Dengan {form.prayer.groupCount} kelompok × {form.prayer.groupSize} agent = {groupTotal} agent, tiap kelompok {form.prayer.groupSize} agent{' '}
              {groupFits ? 'muat dalam 9 saf.' : `TIDAK muat — ${form.prayer.groupSize - MUSALA_CAPACITY} agent akan menumpuk di saf yang sama.`}
            </p>
            {!groupFits && <p className="text-xs text-danger">Kurangi ukuran kelompok sampai ≤ {MUSALA_CAPACITY} agent, atau tambah kelompok.</p>}
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.prayer.fridayPrayer} onChange={(e) => setPrayer({ fridayPrayer: e.target.checked })} />
              Shalat Jumat
              <span className="text-xs text-muted">(default OFF — belum ada alur Jumat di engine)</span>
            </label>
            <p className="text-xs text-muted">
              Lokasi &amp; waktu salat tetap dari Pengaturan Musala di atas (default Jakarta — belum dikonfirmasi admin, bukan kepastian).
            </p>
          </div>
        </fieldset>

        {/* --- (d) Setelah kerja --- */}
        <fieldset>
          <legend className="font-medium text-ink">Setelah Kerja</legend>
          <div className="mt-2 flex flex-col gap-3">
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.afterWork.residenceRoutine} onChange={(e) => setAfterWork({ residenceRoutine: e.target.checked })} />
              Rutinitas Residence aktif (pulang ke mess 17:15, istirahat 22:00–06:00)
            </label>
            <label className="flex items-center gap-2 text-ink">
              <input type="checkbox" checked={form.afterWork.recreation} onChange={(e) => setAfterWork({ recreation: e.target.checked })} />
              Rekreasi aktif setelah kerja (17:15–22:00)
            </label>
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={save}
            disabled={saving || loading || !dirty || hasErrors}
            className="rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {saving ? 'Menyimpan…' : 'Simpan Pengaturan Rutinitas'}
          </button>
          <button
            type="button"
            onClick={resetDefaults}
            disabled={saving || loading}
            className="rounded-lg border px-3 py-2 text-sm text-muted hover:text-ink disabled:opacity-50"
          >
            Reset ke Default
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={saving || loading}
            className="rounded-lg border px-3 py-2 text-sm text-muted hover:text-ink disabled:opacity-50"
          >
            Muat Ulang
          </button>
        </div>
        {!dirty && !loading && <p className="text-xs text-muted">Tidak ada perubahan yang belum tersimpan.</p>}
        {hasErrors && touched && <p className="text-xs text-danger">Masih ada isian tidak valid — tombol simpan nonaktif sampai diperbaiki.</p>}
      </div>
    </section>
  )
}
