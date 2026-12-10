// WOORK VIRTUAL OFFICE — Agent Activity State Machine (Fase 2, spec §18).
//
// Transisi formal antar state aktivitas + persistensi di
// AgentActivityState (upsert idempotent) + riwayat di AgentActivityLog.
//
// ATURAN TRANSISI (didokumentasikan, bukan implisit):
// - Tugas/sesi selalu boleh masuk dari state apa pun: Working, Reviewing,
//   Praying, Briefing, Error (tugas & sesi didahulukan — prioritas di
//   lib/kantor/priority.ts; state machine hanya menegakkan legalitas).
// - State rutinitas (Available, Restroom, Drinking, Lunch, Resting,
//   AfterWork, GoingHome, AtResidence, Sleeping, Returning) boleh saling
//   berganti mengikuti jadwal — kecuali keluar dari transit lift:
//   WaitingElevator/InElevator hanya boleh ke Returning/Available/Error
//   (trip selesai dulu — lihat priority.ts aturan 2).
// - Offline/Unknown adalah state sistem: hanya dari Error/Idle/Available
//   (agent putus) dan kembali ke Available/Idle.
// - 'Unknown' menerima semua transisi (tidak ada info — jangan blokir
//   pemulihan dari state yang tidak dikenal).
// - Transisi ilegal TIDAK melempar: transitionActivity mengembalikan
//   { changed: false, blocked } supaya tick scheduler 1 menit tidak
//   mati karena satu agent; pelanggaran dicatat di log pemanggil.
//
// RESTART RECOVERY (Fase 2.11, pola prayer/briefing): TANPA timer
// in-memory. State yang sudah lewat endsAt-nya ditutup oleh
// recoverStaleActivityStates (dipanggil scheduler tiap menit); tick
// berikutnya menurunkan ulang aktivitas dari jadwal (routine-engine,
// murni dari jam) — jadi VM reset tidak merusak jadwal hari itu.
import type { Prisma, PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import type { KantorStationState } from './types';

/** Semua state yang dikenal state machine (= KantorStationState). */
export type ActivityStateName = KantorStationState;

/**
 * Transisi yang diizinkan per state asal. Daftar ini sengaja
 * permisif untuk jalur tugas/sesi (selalu boleh masuk), dan ketat
 * hanya di dua tempat: keluar dari transit lift, dan keluar dari
 * Offline/Unknown.
 */
export const ACTIVITY_TRANSITIONS: Record<ActivityStateName, ActivityStateName[]> = {
  Idle: ['Available', 'Working', 'Reviewing', 'Collaborating', 'Praying', 'Briefing', 'Restroom', 'Drinking', 'Lunch', 'Resting', 'AfterWork', 'GoingHome', 'AtResidence', 'Sleeping', 'Returning', 'WaitingElevator', 'Error', 'Offline', 'Unknown', 'Delivering'],
  Available: ['Working', 'Reviewing', 'Collaborating', 'Praying', 'Briefing', 'Restroom', 'Drinking', 'Lunch', 'Resting', 'AfterWork', 'GoingHome', 'Returning', 'WaitingElevator', 'Idle', 'Error', 'Offline', 'Delivering'],
  Working: ['Reviewing', 'Collaborating', 'Praying', 'Briefing', 'Available', 'Idle', 'Resting', 'Error', 'Offline', 'Delivering'],
  Reviewing: ['Working', 'Collaborating', 'Praying', 'Briefing', 'Available', 'Idle', 'Error', 'Offline', 'Delivering'],
  Collaborating: ['Working', 'Reviewing', 'Praying', 'Briefing', 'Available', 'Idle', 'Error', 'Offline', 'Delivering'],
  // Fase 4 delegasi — state baru `Delivering` (mengantar hasil ke meja
  // atasan, sesi singkat 3 menit, lib/kantor/delivery.ts):
  // - MASUK dari: Idle / Available / Working / Reviewing /
  //   Collaborating / Returning (pengantar baru selesai mengerjakan
  //   subtask) + Resting / Restroom / Drinking / Lunch (agent di
  //   sekitar kantor yang kebetulan sedang jeda — ia tetap bisa
  //   mengantar; pengantaran TIDAK boleh membatalkan jeda salat/
  //   briefing: Praying/Briefing TIDAK boleh ke Delivering, dan
  //   TIDAK boleh dari Sleeping/AfterWork/AtResidence/GoingHome
  //   (agent tidak di kantor) atau dari transit lift (trip dulu).
  // - KELUAR ke: Available / Working / Idle / Returning (kembali ke
  //   meja sendiri) + Praying / Briefing (sesi menang atas pengantaran,
  //   sesuai aturan "tugas/sesi selalu boleh masuk") + Error.
  // - Transisi Praying/Briefing yang sudah dilarang TIDAK disentuh.
  Delivering: ['Available', 'Working', 'Idle', 'Returning', 'Praying', 'Briefing', 'Error'],
  Praying: ['Available', 'Idle', 'Working', 'Reviewing', 'Resting', 'Lunch', 'Returning', 'Error'],
  Briefing: ['Available', 'Idle', 'Working', 'Reviewing', 'Returning', 'Error'],
  Restroom: ['Available', 'Working', 'Reviewing', 'Drinking', 'Lunch', 'Resting', 'Praying', 'Briefing', 'Returning', 'Error', 'Delivering'],
  Drinking: ['Available', 'Working', 'Reviewing', 'Restroom', 'Lunch', 'Resting', 'Praying', 'Briefing', 'Returning', 'Error', 'Delivering'],
  Lunch: ['Available', 'Working', 'Reviewing', 'Resting', 'Praying', 'Briefing', 'Returning', 'Error', 'Delivering'],
  Resting: ['Available', 'Working', 'Reviewing', 'Lunch', 'Praying', 'Briefing', 'AfterWork', 'Sleeping', 'AtResidence', 'Returning', 'Error', 'Delivering'],
  AfterWork: ['AtResidence', 'Sleeping', 'Resting', 'Available', 'Working', 'Reviewing', 'Returning', 'Error'],
  GoingHome: ['AfterWork', 'AtResidence', 'Sleeping', 'Available', 'Returning', 'Error'],
  AtResidence: ['Sleeping', 'Returning', 'AfterWork', 'Available', 'Working', 'Reviewing', 'Error'],
  Sleeping: ['AtResidence', 'Returning', 'Available', 'Working', 'Reviewing', 'Error'],
  Returning: ['Available', 'Working', 'Reviewing', 'Briefing', 'Praying', 'AtResidence', 'WaitingElevator', 'InElevator', 'Error', 'Delivering'],
  WaitingElevator: ['InElevator', 'Returning', 'Available', 'Error'],
  InElevator: ['Returning', 'Available', 'Error'],
  Error: ['Available', 'Idle', 'Working', 'Offline'],
  Offline: ['Available', 'Idle'],
  Unknown: ['Idle', 'Available', 'Working', 'Reviewing', 'Collaborating', 'Praying', 'Briefing', 'Error', 'Offline', 'Restroom', 'Drinking', 'Lunch', 'Resting', 'AfterWork', 'GoingHome', 'AtResidence', 'Sleeping', 'Returning', 'WaitingElevator', 'InElevator', 'Delivering'],
};

/** True bila transisi `from` -> `to` diizinkan (termasuk from === to). */
export function canTransition(from: ActivityStateName, to: ActivityStateName): boolean {
  if (from === to) return true;
  return (ACTIVITY_TRANSITIONS[from] ?? []).includes(to);
}

export interface TransitionTarget {
  activity: ActivityStateName;
  room?: string | null;
  roomPosition?: string | null;
  /** Kapan aktivitas ini berakhir (null bila terbuka). */
  endsAt?: Date | null;
  source?: string;
  metadata?: Prisma.InputJsonObject;
}

export interface TransitionResult {
  changed: boolean;
  /** Alasan bila tidak berubah ('same' | 'blocked: ...'). */
  reason?: string;
  previous: ActivityStateName | null;
  current: ActivityStateName;
}

/**
 * Pindah agent ke aktivitas `target` (idempotent):
 * - Sudah di aktivitas yang sama -> tidak ada tulis DB (changed: false).
 * - Transisi ilegal -> tidak ada tulis DB (changed: false, blocked).
 * - Selain itu: upsert AgentActivityState + tutup log lama (endedAt) +
 *   buka log baru. Dua tulis log + satu upsert; gagal di tengah hanya
 *   berarti jejak tidak lengkap, bukan state rusak (state di-upsert
 *   terakhir supaya selalu mencerminkan aktivitas terbaru).
 */
export async function transitionActivity(
  client: TenantPrismaClient,
  organizationId: string,
  agentId: string,
  target: TransitionTarget,
  now: Date = new Date(),
): Promise<TransitionResult> {
  const current = await client.agentActivityState.findUnique({ where: { agentId } });
  const previous = (current?.activity as ActivityStateName | undefined) ?? null;

  if (previous === target.activity) {
    return { changed: false, reason: 'same', previous, current: target.activity };
  }
  if (previous && !canTransition(previous, target.activity)) {
    return {
      changed: false,
      reason: `blocked: ${previous} -> ${target.activity} tidak diizinkan`,
      previous,
      current: previous,
    };
  }

  // Tutup log aktivitas lama yang masih terbuka.
  if (current) {
    await client.agentActivityLog.updateMany({
      where: { agentId, endedAt: null },
      data: { endedAt: now },
    });
  }
  // Buka log baru.
  await client.agentActivityLog.create({
    data: {
      organizationId,
      agentId,
      activity: target.activity,
      room: target.room ?? null,
      roomPosition: target.roomPosition ?? null,
      startedAt: now,
      endedAt: null,
      source: target.source ?? 'routine',
      metadata: target.metadata ?? {},
    },
  });
  // Upsert state berjalan (terakhir — sumber kebenaran setelah tulis ini).
  await client.agentActivityState.upsert({
    where: { agentId },
    create: {
      organizationId,
      agentId,
      activity: target.activity,
      room: target.room ?? null,
      roomPosition: target.roomPosition ?? null,
      startedAt: now,
      endsAt: target.endsAt ?? null,
      source: target.source ?? 'routine',
      metadata: target.metadata ?? {},
    },
    update: {
      organizationId,
      activity: target.activity,
      room: target.room ?? null,
      roomPosition: target.roomPosition ?? null,
      startedAt: now,
      endsAt: target.endsAt ?? null,
      source: target.source ?? 'routine',
      metadata: target.metadata ?? {},
    },
  });

  return { changed: true, previous, current: target.activity };
}

/** State berjalan semua agent di org (agentId -> baris state). */
export async function getCurrentActivityStates(
  client: TenantPrismaClient,
  organizationId: string,
): Promise<Map<string, { activity: string; room: string | null; roomPosition: string | null; startedAt: Date; endsAt: Date | null; source: string; metadata: Prisma.JsonValue }>> {
  const rows = await client.agentActivityState.findMany({
    where: { organizationId },
    select: { agentId: true, activity: true, room: true, roomPosition: true, startedAt: true, endsAt: true, source: true, metadata: true },
  });
  return new Map(rows.map((r) => [r.agentId, { activity: r.activity, room: r.room, roomPosition: r.roomPosition, startedAt: r.startedAt, endsAt: r.endsAt, source: r.source, metadata: r.metadata }]));
}

/**
 * Hapus state berjalan agent (tutup log terbukanya). Dipakai scheduler
 * bila agent keluar dari domain rutinitas/sesi — mis. mendapat tugas
 * aktif (state tugas dilacak scheduler task, bukan di sini) atau sesinya
 * berakhir. BUKAN transisi: tidak ada state baru yang ditulis.
 */
export async function clearActivityState(
  client: TenantPrismaClient,
  agentId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const current = await client.agentActivityState.findUnique({ where: { agentId } });
  if (!current) return false;
  await client.agentActivityLog.updateMany({
    where: { agentId, endedAt: null },
    data: { endedAt: now },
  });
  await client.agentActivityState.delete({ where: { agentId } });
  return true;
}

/**
 * Recovery restart: tutup state + log yang sudah lewat endsAt-nya.
 * State basi DIHAPUS (bukan diubah ke state lain) — tick scheduler
 * berikutnya menurunkan ulang aktivitas yang benar dari jadwal, jadi
 * tidak ada state basi yang tertinggal setelah reset VM.
 */
export async function recoverStaleActivityStates(
  client: TenantPrismaClient,
  now: Date = new Date(),
): Promise<{ statesClosed: number; logsClosed: number }> {
  const staleStates = await client.agentActivityState.findMany({
    where: { endsAt: { lt: now } },
    select: { id: true, agentId: true },
  });
  let statesClosed = 0;
  if (staleStates.length > 0) {
    const agentIds = staleStates.map((s) => s.agentId);
    await client.agentActivityLog.updateMany({
      where: { agentId: { in: agentIds }, endedAt: null },
      data: { endedAt: now },
    });
    await client.agentActivityState.deleteMany({
      where: { id: { in: staleStates.map((s) => s.id) } },
    });
    statesClosed = staleStates.length;
  }
  // Tutup log terbuka milik agent yang sudah tidak punya state berjalan
  // (state terhapus / agent dinonaktifkan) — log tanpa pemilik tidak
  // boleh menggantung terbuka selamanya.
  const liveAgentIds = (
    await client.agentActivityState.findMany({ select: { agentId: true } })
  ).map((r) => r.agentId);
  const orphanClosed = await client.agentActivityLog.updateMany({
    where: { endedAt: null, agentId: { notIn: liveAgentIds } },
    data: { endedAt: now },
  });
  return { statesClosed, logsClosed: orphanClosed.count };
}
