// Sesi istirahat per-agent di DB tenant — Staff Residence Fase 5b.
//
// Pengganti state tidur org-wide in-memory (`lib/kantor/sleep.ts`, Wave 11 —
// DIHAPUS): tidur kini sesi per agent (`AgentRestSession`, status RESTING)
// dengan kasur assignment-nya sendiri (`AgentResidenceAssignment`).
// Dipakai tiga tempat: snapshot GET /api/kantor/office (computeSleepers),
// POST /api/kantor/sleep + perintah "tidur"/"bangun" di /api/agent-tasks
// (setManualRest). Semua state hidup di DB tenant — restart server /
// VM reset tidak menghilangkan sesi (Fase 2: scheduler
// scripts/kantor-routine-scheduler.ts membaca dari sini + menulis sesi
// SCHEDULE 22:00/06:00 via startScheduledSleep/endScheduledSleep).
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { residenceBeds, residenceBedSpot, type Placement } from '@/components/kantor/scene/office3d-layout';

/** Agent yang sedang beristirahat (sesi RESTING) + kasurnya. */
export interface RestingAgent {
  agentId: string;
  bedId: string;
  /** Kunci ke geometri `residenceBeds()` (0–15). */
  bedIndex: number;
  source: 'SCHEDULE' | 'MANUAL';
}

/** Agent yang dibuat/diakhiri sesinya (untuk respons API). */
export interface RestAgentRef {
  agentId: string;
  name: string;
  bedCode: string;
  sessionId: string;
}

/** Semua sesi RESTING di tenant ini (agentId -> sesi + bedIndex kasurnya). */
export async function getRestingAgents(client: TenantPrismaClient): Promise<Map<string, RestingAgent>> {
  const sessions = await client.agentRestSession.findMany({
    where: { status: 'RESTING' },
    select: { agentId: true, bedId: true, source: true, bed: { select: { bedIndex: true } } },
  });
  const map = new Map<string, RestingAgent>();
  for (const s of sessions) {
    map.set(s.agentId, {
      agentId: s.agentId,
      bedId: s.bedId,
      bedIndex: s.bed.bedIndex,
      source: s.source === 'MANUAL' ? 'MANUAL' : 'SCHEDULE',
    });
  }
  return map;
}

export interface SleepPlacement {
  /** Kursi (seat) agent Idle yang harus dikirim tidur. */
  sleepers: number[];
  /** Placement kasur mess per kursi (hanya sleeper yang punya assignment). */
  sleeperBeds: Map<number, Placement>;
  /** Ada ≥1 sesi MANUAL berstatus RESTING — state tombol Tidur di snapshot. */
  sleep: boolean;
}

/**
 * Turunkan sleepers + placement kasur dari daftar station snapshot.
 * Murni (tanpa DB) supaya bisa diuji langsung dari skrip verify.
 *
 * - Hanya station Idle di Lounge + station Sleeping di Residence yang
 *   dikirim tidur: agent WORKING (tugas RUNNING/QUEUED) TIDAK diganggu —
 *   ia menyelesaikan tugas dulu, lalu berjalan ke mess saat menjadi Idle
 *   (§7 langkah 2–3). Station Praying/Briefing juga tidak masuk
 *   (override sesi didahulukan — state mereka bukan Idle).
 * - `sleep` dihitung dari SEMUA sesi MANUAL yang RESTING (bukan hanya yang
 *   Idle): tombol Tidur harus menyala selama rest manual aktif, termasuk
 *   saat agent yang bersangkutan masih menyelesaikan tugas.
 * - Sleeper tanpa kasur di map (tanpa assignment / bedIndex di luar
 *   jangkauan) TIDAK dapat placement kasur — ia TIDAK tidur di lounge
 *   (dilarang 2026-12-06, perintah user): idlePlan menaruhnya di tur
 *   rekreasi biasa, dan placementFor fallback ke kasur mess
 *   deterministik (residenceBeds()[seat-1]) bila roomPosition-nya
 *   residence-bed.
 */
export function computeSleepers(
  stations: { id: string; seat: number; state: string; room: string }[],
  resting: Map<string, RestingAgent>,
): SleepPlacement {
  const beds = residenceBeds();
  const sleepers: number[] = [];
  const sleeperBeds = new Map<number, Placement>();
  const sleep = [...resting.values()].some((r) => r.source === 'MANUAL');
  for (const station of stations) {
    // Fase 2: Sleeping (jadwal 22:00-06:00, sesi SCHEDULE) ikut ke kasur
    // — dulu hanya Idle di Lounge yang bisa jadi sleeper.
    const isSleeper =
      (station.state === 'Idle' && station.room === 'Lounge') ||
      (station.state === 'Sleeping' && station.room === 'Residence');
    if (!isSleeper) continue;
    const rest = resting.get(station.id);
    if (!rest) continue;
    sleepers.push(station.seat);
    const bed = beds[rest.bedIndex];
    if (bed) sleeperBeds.set(station.seat, residenceBedSpot(bed, 'Sleeping in the mess'));
  }
  return { sleepers, sleeperBeds, sleep };
}

/**
 * Nyalakan/matikan rest MANUAL untuk seluruh kantor (tombol Tidur +
 * perintah "tidur"/"bangun").
 *
 * - `wanted === true`: buat sesi MANUAL untuk semua agent yang punya
 *   assignment ACTIVE dan belum punya sesi RESTING (idempotent — panggilan
 *   kedua tidak membuat sesi ganda; partial unique index di DB juga
 *   menolaknya, P2002 ditangkap per agent). Agent tanpa assignment di-skip.
 * - `wanted === false`: akhiri (COMPLETED + endedAt) semua sesi MANUAL
 *   yang RESTING. Sesi SCHEDULE TIDAK disentuh (hanya scheduler Fase 2
 *   yang mengakhirinya — scripts/kantor-routine-scheduler.ts).
 * - `wanted` kosong: toggle dari state DB (ada sesi MANUAL RESTING ->
 *   matikan, bila tidak -> nyalakan).
 */
export async function setManualRest(
  client: TenantPrismaClient,
  wanted?: boolean,
): Promise<{ sleeping: boolean; started: RestAgentRef[]; ended: RestAgentRef[] }> {
  const resting = await getRestingAgents(client);
  const hasManual = [...resting.values()].some((r) => r.source === 'MANUAL');
  const target = wanted ?? !hasManual;
  if (!target) {
    const manual = await client.agentRestSession.findMany({
      where: { status: 'RESTING', source: 'MANUAL' },
      select: { id: true, agentId: true, bed: { select: { bedCode: true } }, agent: { select: { name: true } } },
    });
    if (manual.length > 0) {
      await client.agentRestSession.updateMany({
        where: { id: { in: manual.map((m) => m.id) } },
        data: { status: 'COMPLETED', endedAt: new Date() },
      });
    }
    return {
      sleeping: false,
      started: [],
      ended: manual.map((m) => ({ agentId: m.agentId, name: m.agent.name, bedCode: m.bed.bedCode, sessionId: m.id })),
    };
  }
  const assignments = await client.agentResidenceAssignment.findMany({
    where: { status: 'ACTIVE' },
    select: { agentId: true, bedId: true, bed: { select: { bedCode: true } }, agent: { select: { name: true } } },
    orderBy: { agent: { name: 'asc' } },
  });
  const started: RestAgentRef[] = [];
  for (const a of assignments) {
    if (resting.has(a.agentId)) continue;
    try {
      const s = await client.agentRestSession.create({
        data: { agentId: a.agentId, bedId: a.bedId, status: 'RESTING', source: 'MANUAL' },
        select: { id: true },
      });
      started.push({ agentId: a.agentId, name: a.agent.name, bedCode: a.bed.bedCode, sessionId: s.id });
    } catch {
      // P2002 dari partial unique index: request lain membuat sesi duluan
      // (race) — agent itu sudah beristirahat, bukan kegagalan.
    }
  }
  return { sleeping: true, started, ended: [] };
}

// ---------------------------------------------------------------------------
// Tidur OTOMATIS terjadwal (Fase 2, gap 2.8 — scheduler 22:00 / 06:00).
//
// Dipakai scripts/kantor-routine-scheduler.ts (tiap 1 menit, idempotent):
// jam tidur -> startScheduledSleep, jam bangun -> endScheduledSleep.
// Beda dengan setManualRest: sumber SCHEDULE (bukan MANUAL), dan agent
// yang sedang menjalankan AgentTask RUNNING TIDAK diganggu — ia
// menyelesaikan tugas dulu, lalu tick berikutnya (masih jam tidur)
// memulai sesinya saat menjadi Idle. Sesi MANUAL tidak pernah disentuh.
// ---------------------------------------------------------------------------

/**
 * Mulai tidur terjadwal untuk semua agent yang punya assignment kasur
 * ACTIVE, belum punya sesi RESTING, dan TIDAK sedang menjalankan tugas
 * RUNNING. Idempotent — panggilan kedua tidak membuat sesi ganda.
 */
export async function startScheduledSleep(
  client: TenantPrismaClient,
): Promise<{ started: RestAgentRef[]; skippedNoBed: number; skippedBusy: number }> {
  const resting = await getRestingAgents(client);
  const assignments = await client.agentResidenceAssignment.findMany({
    where: { status: 'ACTIVE' },
    select: { agentId: true, bedId: true, bed: { select: { bedCode: true } }, agent: { select: { name: true } } },
    orderBy: { agent: { name: 'asc' } },
  });
  const assignedIds = new Set(assignments.map((a) => a.agentId));
  const enabledAgents = await client.agent.findMany({
    where: { isEnabled: true },
    select: { id: true },
  });
  const running = await client.agentTask.findMany({
    where: { status: 'RUNNING' },
    select: { agentId: true },
  });
  const runningIds = new Set(running.map((t) => t.agentId).filter((x): x is string => !!x));
  const skippedNoBed = enabledAgents.filter((a) => !assignedIds.has(a.id)).length;

  let skippedBusy = 0;
  const started: RestAgentRef[] = [];
  for (const a of assignments) {
    if (resting.has(a.agentId)) continue;
    if (runningIds.has(a.agentId)) {
      skippedBusy++;
      continue;
    }
    try {
      const s = await client.agentRestSession.create({
        data: { agentId: a.agentId, bedId: a.bedId, status: 'RESTING', source: 'SCHEDULE' },
        select: { id: true },
      });
      started.push({ agentId: a.agentId, name: a.agent.name, bedCode: a.bed.bedCode, sessionId: s.id });
    } catch {
      // P2002 (race) — agent itu sudah beristirahat, bukan kegagalan.
    }
  }
  return { started, skippedNoBed, skippedBusy };
}

/** Akhiri semua sesi tidur TERJADWAL (SCHEDULE) yang masih RESTING. */
export async function endScheduledSleep(
  client: TenantPrismaClient,
): Promise<{ ended: RestAgentRef[] }> {
  const sessions = await client.agentRestSession.findMany({
    where: { status: 'RESTING', source: 'SCHEDULE' },
    select: { id: true, agentId: true, bed: { select: { bedCode: true } }, agent: { select: { name: true } } },
  });
  if (sessions.length > 0) {
    await client.agentRestSession.updateMany({
      where: { id: { in: sessions.map((s) => s.id) } },
      data: { status: 'COMPLETED', endedAt: new Date() },
    });
  }
  return {
    ended: sessions.map((s) => ({ agentId: s.agentId, name: s.agent.name, bedCode: s.bed.bedCode, sessionId: s.id })),
  };
}
