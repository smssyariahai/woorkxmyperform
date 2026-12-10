// WOORK VIRTUAL OFFICE — Activity Priority Engine (Fase 2, spec §17).
//
// Satu-satunya penengah konflik antar-aktivitas agent. Urutan prioritas
// (tertinggi dulu):
//   Emergency > scheduled critical > prayer > meeting > restroom/personal
//   > lunch > assigned task > standby > recreation
//
// Dua aturan keselamatan yang TIDAK boleh dilanggar oleh prioritas apa pun:
//  1. Jangan memutus task AI yang tidak aman dihentikan — agent dengan
//     AgentTask RUNNING (critical) hanya boleh diinterupsi Emergency.
//     Salat/briefing TIDAK memaksa mereka ikut (ditandai SKIPPED —
//     perilaku yang sudah ada di prayer-session/briefing-session).
//  2. Selesaikan perjalanan lift sebelum ganti tujuan — agent yang sedang
//     WaitingElevator/InElevator menuntaskan tripnya dulu; pergantian
//     tujuan di-DEFER (bukan dibatalkan), kecuali Emergency.
//
// Modul ini murni (tanpa DB, tanpa I/O): pemanggil (snapshot/scheduler)
// memutuskan `switch | keep | defer`, lalu yang mengeksekusi adalah
// state machine (lib/kantor/activity-state.ts).
import type { KantorStationState } from './types';

/** Jenis aktivitas menurut urutan prioritas spec §17. */
export type ActivityKind =
  | 'emergency'
  | 'criticalTask'
  | 'prayer'
  | 'meeting'
  | 'personal'
  | 'lunch'
  | 'assignedTask'
  | 'standby'
  | 'recreation';

/** Urutan prioritas — indeks kecil = prioritas lebih tinggi. */
export const ACTIVITY_PRIORITY: ActivityKind[] = [
  'emergency',
  'criticalTask',
  'prayer',
  'meeting',
  'personal',
  'lunch',
  'assignedTask',
  'standby',
  'recreation',
];

/** Angka prioritas (0 = tertinggi). */
export function priorityOf(kind: ActivityKind): number {
  const idx = ACTIVITY_PRIORITY.indexOf(kind);
  return idx === -1 ? ACTIVITY_PRIORITY.length : idx;
}

/** <0 bila `a` lebih tinggi dari `b`; 0 bila sama; >0 bila lebih rendah. */
export function comparePriority(a: ActivityKind, b: ActivityKind): number {
  return priorityOf(a) - priorityOf(b);
}

/** State transit lift — perjalanan harus selesai sebelum ganti tujuan. */
export function isTransitState(state: KantorStationState): boolean {
  return state === 'WaitingElevator' || state === 'InElevator';
}

export interface KindOfStateOpts {
  /** Agent sedang menjalankan AgentTask RUNNING (tugas kritis). */
  hasRunningTask?: boolean;
}

/**
 * Jenis aktivitas dari state snapshot. `Working` dengan tugas RUNNING =
 * critical (tidak aman dihentikan); `Working` dengan tugas QUEUED /
 * WAITING_APPROVAL = assigned task biasa. `Error` = critical — agent
 * yang gagal butuh perhatian manusia, rutinitas tidak boleh
 * menimpanya diam-diam.
 */
export function kindOfState(state: KantorStationState, opts: KindOfStateOpts = {}): ActivityKind {
  switch (state) {
    case 'Praying':
      return 'prayer';
    case 'Briefing':
      return 'meeting';
    case 'Restroom':
    case 'Drinking':
      return 'personal';
    case 'Lunch':
      return 'lunch';
    case 'Working':
      return opts.hasRunningTask ? 'criticalTask' : 'assignedTask';
    case 'Reviewing':
    case 'Collaborating':
    // Fase 4 delegasi — mengantar hasil = pekerjaan tugas (di atas
    // standby/rekreasi, di bawah salat/briefing): rutinitas tidak boleh
    // memutus pengantaran yang masih berjalan; salat/briefing boleh.
    case 'Delivering':
      return 'assignedTask';
    case 'Error':
      return 'criticalTask';
    case 'Available':
    case 'Returning':
      return 'standby';
    case 'Idle':
    case 'AfterWork':
    case 'Resting':
    case 'GoingHome':
    case 'AtResidence':
    case 'Sleeping':
      return 'recreation';
    case 'WaitingElevator':
    case 'InElevator':
      // Transit: bukan aktivitas yang dinilai — diperlakukan sebagai
      // standby supaya hanya Emergency/prayer/meeting yang bisa
      // menyela, DAN aturan defer di bawah tetap berlaku.
      return 'standby';
    case 'Offline':
    case 'Unknown':
    default:
      return 'standby';
  }
}

export type SwitchDecision = 'switch' | 'keep' | 'defer';

/**
 * Putuskan pergantian aktivitas `currentState` -> `nextKind`:
 * - 'switch': aktivitas baru berprioritas lebih tinggi (atau sama
 *   tinggi tapi beda jenis — mis. personal menggantikan standby).
 * - 'keep': aktivitas baru berprioritas lebih rendah — aktivitas
 *   berjalan dipertahankan (mis. lunch tidak memutus Working).
 * - 'defer': agent sedang transit lift — selesaikan trip dulu, baru
 *   ganti tujuan (kecuali Emergency yang memutus antrean).
 *
 * Catatan: 'switch' pada kind yang sama (mis. standby -> standby)
 * berarti aktivitas boleh diperbarui (mis. Available -> Returning);
 * pemanggil tetap menulis state baru lewat state machine.
 */
export function resolveSwitch(
  currentState: KantorStationState,
  nextKind: ActivityKind,
  opts: KindOfStateOpts = {},
): SwitchDecision {
  const currentKind = kindOfState(currentState, opts);
  if (isTransitState(currentState) && nextKind !== 'emergency') return 'defer';
  if (currentKind === 'criticalTask' && nextKind !== 'emergency') return 'keep';
  return comparePriority(nextKind, currentKind) <= 0 ? 'switch' : 'keep';
}

/**
 * Apakah aktivitas `nextKind` boleh menginterupsi `currentState`?
 * Jalan pintas boolean di atas resolveSwitch (tanpa kasus 'defer').
 */
export function canInterrupt(
  currentState: KantorStationState,
  nextKind: ActivityKind,
  opts: KindOfStateOpts = {},
): boolean {
  return resolveSwitch(currentState, nextKind, opts) === 'switch';
}
