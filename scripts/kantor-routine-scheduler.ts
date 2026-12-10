/**
 * Cron: scheduler rutinitas harian Kantor Virtual (tiap 1 menit).
 *
 * Jalankan:  npx tsx scripts/kantor-routine-scheduler.ts
 * Tenant-only (model AgentWorkSchedule / AgentActivityState /
 * AgentActivityLog hanya ada di skema tenant — tidak ada pass legacy).
 * DATABASE_URL dibaca script dari .env bila belum ada di environment.
 *
 * Per tenant ACTIVE (idempotent — jalan dua kali tidak membuat sesi /
 * state / log ganda):
 *  1. Recovery: tutup state aktivitas yang sudah lewat endsAt-nya
 *     (recoverStaleActivityStates — rehidrasi setelah VM reset; TANPA
 *     timer in-memory, pola yang sama dengan prayer/briefing).
 *  1b. Fase 4 delegasi — coba-ulang pengantaran hasil yang ditunda
 *     (retryDeferredDeliveries): subtask DELIVERED <30 menit yang
 *     atasannya sedang tidak di meja saat diserahkan, dicoba lagi
 *     tiap tick sampai atasan kembali ke mejanya.
 *  1c. Terima otomatis hasil subtask (keputusan user 2026-12-10 —
 *     autoAcceptExpiredDeliveries): subtask DELIVERED yang sudah lewat
 *     deliveredAt + 3 menit dan belum diputuskan user diterima otomatis
 *     supaya rantai tidak menunggu klik Terima di tiap level. Pemicu
 *     deliveredAt (bukan sesi) — pengantaran yang ditunda pun tidak
 *     macet. Idempotent + klaim atomik; Minta revisi dalam jendela
 *     membatalkan (status sudah QUEUED lagi).
 *  2. Tidur/bangun terjadwal (22:00 / 06:00 waktu lokal tenant):
 *     jam tidur -> startScheduledSleep (agent ber-kasur, TANPA tugas
 *     RUNNING — agent sibuk menyelesaikan tugas dulu, tick berikutnya
 *     memulai sesinya saat menjadi Idle); jam bangun -> endScheduledSleep.
 *     Logika berbasis JENDELA (bukan "tepat menit 22:00") supaya tick
 *     yang terlewat karena VM reset pulih sendiri di tick berikutnya.
 *     Sesi MANUAL tidak pernah disentuh.
 *  3. Persistensi aktivitas: tiap agent aktif -> turunkan aktivitas
 *     yang diharapkan (routine-engine, murni dari jam + jadwal):
 *       - sesi salat/briefing -> state Praying/Briefing (sesi menang);
 *       - tugas aktif -> HAPUS baris state rutinitas (state tugas
 *         dilacak scheduler task, bukan di sini — dan tugas RUNNING
 *         tidak pernah diganggu);
 *       - selain itu -> state rutinitas via transitionActivity, dengan
 *         guard prioritas (priority.ts: jangan interupsi aktivitas
 *         yang masih berjalan oleh aktivitas berprioritas lebih rendah;
 *         pergantian setelah endsAt = suksesi, selalu diizinkan) +
 *         guard transisi (activity-state.ts). Transisi ilegal dicatat,
 *         tidak menghentikan tenant lain.
 *
 * Kegagalan satu tenant tidak menghentikan tenant lain: error dicatat,
 * lanjut ke tenant berikutnya.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { prisma } from '../lib/db';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { getRestingAgents, startScheduledSleep, endScheduledSleep } from '../lib/kantor/rest';
import { getPrayerState, assignPrayerGroups, prayerGroupOf, prayerGroupTurnIndex } from '../lib/kantor/prayer-session';
import { getBriefingState } from '../lib/kantor/briefing-session';
import {
  getRoutineSettings,
  resolveRoutineActivity,
  hhmmToMinutes,
  minutesOfDay,
} from '../lib/kantor/routine-engine';
import {
  clearActivityState,
  getCurrentActivityStates,
  recoverStaleActivityStates,
  transitionActivity,
} from '../lib/kantor/activity-state';
import { retryDeferredDeliveries } from '../lib/kantor/delivery';
import { autoAcceptExpiredDeliveries, drainStuckQueuedTasks } from '../lib/agents/scheduler';
import { kindOfState, resolveSwitch } from '../lib/kantor/priority';
import type { KantorStationState } from '../lib/kantor/types';
import { listActiveTenants, withTenant, type ActiveTenant } from './tenant-cron';

const tprisma = prisma as unknown as TenantPrismaClient;

function loadEnv(): void {
  if (process.env.DATABASE_URL) return;
  try {
    const envPath = join(process.cwd(), '.env');
    const lines = readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const m = line.match(/^DATABASE_URL=(.*)$/);
      if (m) {
        process.env.DATABASE_URL = m[1].trim();
        return;
      }
    }
  } catch {
    // .env tidak ada — Prisma akan error dengan pesan yang jelas.
  }
}

interface RoutineStats {
  tenants: number;
  sleepStarted: number;
  sleepEnded: number;
  transitions: number;
  cleared: number;
  kept: number;
  deferred: number;
  blocked: number;
  deliveriesStarted: number;
  deliveriesDeferred: number;
  autoAccepted: number;
  queueDrained: number;
}

async function processRoutineTenant(tenant: ActiveTenant, stats: RoutineStats, label: string): Promise<void> {
  const now = new Date();
  const settings = await getRoutineSettings(tprisma, tenant.id);
  const tz = settings.schedule.timezone;

  // 1. Recovery state basi (restart / VM reset).
  const rec = await recoverStaleActivityStates(tprisma, now);
  if (rec.statesClosed > 0 || rec.logsClosed > 0) {
    console.log(`[routine] ${label}: recovery: ${rec.statesClosed} state basi ditutup, ${rec.logsClosed} log yatim ditutup`);
  }

  // 1b. Fase 4 delegasi — coba-ulang pengantaran yang ditunda (atasan
  // sedang salat/briefing/istirahat saat subtask DELIVERED): subtask
  // yang masih DELIVERED dalam 30 menit terakhir dan belum punya sesi
  // berjalan dicoba lagi sekarang; atasan yang sudah kembali ke mejanya
  // langsung didatangi. Idempotent — sesi berjalan tidak dibuat ganda.
  try {
    const del = await retryDeferredDeliveries(tprisma, tenant.id, now);
    stats.deliveriesStarted += del.started;
    stats.deliveriesDeferred += del.deferred;
    if (del.started > 0) {
      console.log(`[routine] ${label}: pengantaran ditunda dimulai — ${del.started} agent mengantar hasil`);
    }
  } catch (e) {
    console.error(`[routine] ${label}: retry pengantaran gagal — ${(e as Error).message}`);
  }

  // 1c. Terima otomatis hasil subtask (keputusan user 2026-12-10):
  // subtask DELIVERED yang sudah lewat deliveredAt + 3 menit dan belum
  // diputuskan user (Terima/Minta revisi) diterima otomatis supaya
  // rantai tidak macet menunggu klik di tiap level. Minta revisi dalam
  // jendela sudah mengubah status jadi QUEUED, jadi tidak ikut diterima.
  try {
    const acc = await autoAcceptExpiredDeliveries(tenant.id, now);
    stats.autoAccepted += acc.accepted;
    if (acc.accepted > 0) {
      console.log(`[routine] ${label}: terima otomatis — ${acc.accepted} hasil subtask diterima (sesi antar selesai)`);
    }
  } catch (e) {
    console.error(`[routine] ${label}: terima otomatis gagal — ${(e as Error).message}`);
  }

  // 1d. Drain antrean macet (pelengkap wajib 1c — 2026-12-10): finalize
  // induk yang diantrekan ulang maybeCompleteParent TIDAK PERNAH jalan
  // bila hanya dipicu setImmediate dari proses tick (process.exit(0)
  // menggugurkan worker) — jadi tick mengeksekusi langsung tugas QUEUED
  // yang sudah >2 menit. Tanpa ini rantai berhenti di finalize induk
  // meski semua subtask sudah diterima. Hanya tugas macet yang disentuh;
  // tugas QUEUED segar tetap urusan server. Finalize dilewati tick
  // (skipFinalize) — sintesis AI-nya panjang dan tick pernah mati di
  // tengahnya (Citra yatim RUNNING); finalize dikerjakan interval drain
  // server (instrumentation.ts).
  try {
    const drained = await drainStuckQueuedTasks(tenant.id, now, 3, { skipFinalize: true });
    stats.queueDrained += drained.processed;
    if (drained.processed > 0) {
      console.log(`[routine] ${label}: antrean macet — ${drained.processed} tugas QUEUED dijalankan`);
    }
  } catch (e) {
    console.error(`[routine] ${label}: drain antrean gagal — ${(e as Error).message}`);
  }

  // 2. Tidur/bangun terjadwal (jendela, bukan menit tepat).
  const minute = minutesOfDay(now, tz);
  const sleepMin = hhmmToMinutes(settings.schedule.sleepTime) ?? 1320;
  const wakeMin = hhmmToMinutes(settings.schedule.wakeTime) ?? 360;
  const inSleepWindow = minute >= sleepMin || minute < wakeMin;
  if (inSleepWindow) {
    const r = await startScheduledSleep(tprisma);
    if (r.started.length > 0) {
      stats.sleepStarted += r.started.length;
      console.log(`[routine] ${label}: tidur terjadwal dimulai — ${r.started.length} agent (${r.started.map((s) => s.name).join(', ')})`);
    }
    if (r.skippedBusy > 0) {
      console.log(`[routine] ${label}: ${r.skippedBusy} agent belum tidur (tugas RUNNING — tidak diganggu)`);
    }
  } else {
    const r = await endScheduledSleep(tprisma);
    if (r.ended.length > 0) {
      stats.sleepEnded += r.ended.length;
      console.log(`[routine] ${label}: tidur terjadwal diakhiri — ${r.ended.length} agent bangun`);
    }
  }

  // 3. Persistensi aktivitas berjalan.
  const [agents, activeTasks, prayerState, briefingState, resting, currentStates] = await Promise.all([
    tprisma.agent.findMany({
      where: { isEnabled: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, currentStatus: true },
    }),
    prisma.agentTask.findMany({
      where: { status: { in: ['QUEUED', 'RUNNING', 'WAITING_APPROVAL'] } },
      select: { agentId: true, status: true },
    }),
    getPrayerState(tenant.id),
    getBriefingState(tenant.id),
    getRestingAgents(tprisma),
    getCurrentActivityStates(tprisma, tenant.id),
  ]);

  const taskByAgent = new Map<string, string>();
  for (const t of activeTasks) {
    if (t.agentId && !taskByAgent.has(t.agentId)) taskByAgent.set(t.agentId, t.status);
  }

  const [prayerParts, briefingParts, prayerSettingsRow] = await Promise.all([
    prayerState.active && prayerState.sessionId
      ? prisma.prayerSessionParticipant.findMany({
          where: { sessionId: prayerState.sessionId, status: { not: 'SKIPPED' } },
          select: { agentId: true, agentName: true },
        })
      : Promise.resolve([] as { agentId: string; agentName: string | null }[]),
    briefingState.active && briefingState.sessionId && ['PREPARING', 'AGENTS_MOVING', 'GATHERING', 'IN_PROGRESS', 'CLOSING'].includes(briefingState.phase ?? '')
      ? prisma.briefingParticipant.findMany({
          where: { sessionId: briefingState.sessionId, status: { not: 'SKIPPED' } },
          select: { agentId: true },
        })
      : Promise.resolve([] as { agentId: string }[]),
    tprisma.prayerTimeSettings.findUnique({
      where: { organizationId: tenant.id },
      select: { sessionDurationMinutes: true },
    }),
  ]);
  const prayerIds = new Set(prayerParts.map((p) => p.agentId));
  const briefingIds = new Set(briefingParts.map((p) => p.agentId));
  const prayerOrder = [...prayerParts]
    .sort((a, b) => (a.agentName ?? a.agentId).localeCompare(b.agentName ?? b.agentId))
    .map((p) => p.agentId);
  const prayerGroups = assignPrayerGroups(prayerOrder, settings.prayer.groupCount, settings.prayer.groupSize);
  const prayerTurn =
    prayerState.active && prayerState.startedAt
      ? prayerGroupTurnIndex(new Date(prayerState.startedAt), prayerSettingsRow?.sessionDurationMinutes ?? 10, prayerGroups.length, now)
      : 0;

  for (const agent of agents) {
    const inPrayer = prayerIds.has(agent.id);
    const inBriefing = briefingIds.has(agent.id);
    const taskStatus = taskByAgent.get(agent.id) ?? null;
    const current = currentStates.get(agent.id);
    const currentActivity = (current?.activity as KantorStationState | undefined) ?? null;

    try {
      // Domain tugas: hapus baris state rutinitas/sesi yang tertinggal
      // (tugas tidak diganggu — hanya jejak rutinitasnya yang dibersihkan).
      if (taskStatus && !inPrayer && !inBriefing) {
        if (current && (await clearActivityState(tprisma, agent.id, now))) {
          stats.cleared++;
        }
        continue;
      }

      // Fase 4 delegasi — pengantaran yang masih berjalan (endsAt belum
      // lewat) TIDAK diganggu rutinitas: agent tetap di meja atasan
      // sampai sesi berakhir (atau review menutupnya). Sesi basi sudah
      // dihapus langkah 1, jadi yang masih ada di sini pasti berlaku.
      // Salat/briefing di bawah tetap menang (cabang sesi berikutnya).
      if (
        currentActivity === 'Delivering' &&
        current?.endsAt &&
        now < current.endsAt &&
        !inPrayer &&
        !inBriefing
      ) {
        stats.kept++;
        continue;
      }

      // Domain sesi salat (kelompok SEQUENTIAL: giliran berjalan di saf,
      // giliran berikut menunggu di musala).
      if (inPrayer) {
        const group = prayerGroupOf(agent.id, prayerGroups);
        const waiting = group > prayerTurn;
        const res = await transitionActivity(tprisma, tenant.id, agent.id, {
          activity: 'Praying',
          room: 'Musala',
          roomPosition: waiting ? 'musala-wait' : 'musala-saf',
          endsAt: prayerState.endsAt ? new Date(prayerState.endsAt) : null,
          source: 'session',
        }, now);
        if (res.changed) stats.transitions++;
        else if (res.reason?.startsWith('blocked')) stats.blocked++;
        continue;
      }

      // Domain sesi briefing.
      if (inBriefing) {
        const res = await transitionActivity(tprisma, tenant.id, agent.id, {
          activity: 'Briefing',
          room: 'Meeting Room',
          roomPosition: 'meeting-area',
          endsAt: briefingState.endsAt ? new Date(briefingState.endsAt) : null,
          source: 'session',
        }, now);
        if (res.changed) stats.transitions++;
        else if (res.reason?.startsWith('blocked')) stats.blocked++;
        continue;
      }

      // Domain rutinitas.
      const resolved = resolveRoutineActivity({
        now,
        agentId: agent.id,
        schedule: settings,
        hasActiveTask: taskStatus !== null,
        inPrayerSession: false,
        inBriefingSession: false,
        hasRestSession: resting.has(agent.id),
      });
      if (!resolved) {
        // Tidak ada aktivitas rutinitas yang diharapkan (tidak mungkin
        // di sini — tugas/sesi sudah ditangani di atas) — bersihkan
        // baris basi bila ada.
        if (current && (await clearActivityState(tprisma, agent.id, now))) stats.cleared++;
        continue;
      }

      // Sesi sudah berakhir tapi baris Praying/Briefing masih tersimpan:
      // itu suksesi (bukan interupsi) — hapus dulu, lalu transisi.
      let freshActivity = currentActivity;
      let freshEndsAt = current?.endsAt ?? null;
      if (currentActivity === 'Praying' || currentActivity === 'Briefing') {
        await clearActivityState(tprisma, agent.id, now);
        stats.cleared++;
        freshActivity = null;
        freshEndsAt = null;
      }
      if (freshActivity === resolved.state) continue;

      // Guard prioritas: aktivitas yang masih berjalan (endsAt belum
      // lewat) hanya boleh diinterupsi aktivitas berprioritas lebih
      // tinggi; setelah endsAt, pergantian = suksesi (selalu boleh).
      // Transit lift (WaitingElevator/InElevator) selalu di-defer.
      const stillRunning = !!freshEndsAt && now < freshEndsAt;
      if (freshActivity && stillRunning) {
        const decision = resolveSwitch(freshActivity, kindOfState(resolved.state), {
          hasRunningTask: taskStatus === 'RUNNING',
        });
        if (decision === 'defer') {
          stats.deferred++;
          continue;
        }
        if (decision === 'keep') {
          stats.kept++;
          continue;
        }
      }
      const res = await transitionActivity(tprisma, tenant.id, agent.id, {
        activity: resolved.state,
        room: resolved.room,
        roomPosition: resolved.roomPosition,
        endsAt: resolved.endsAt,
        source: 'routine',
        metadata: { reason: resolved.reason },
      }, now);
      if (res.changed) stats.transitions++;
      else if (res.reason?.startsWith('blocked')) {
        stats.blocked++;
        console.log(`[routine] ${label} ${agent.name}: transisi diblokir — ${res.reason}`);
      }
    } catch (e) {
      console.error(`[routine] ${label} ${agent.name}: gagal — ${(e as Error).message}`);
      continue;
    }
  }
}

async function main(): Promise<void> {
  loadEnv();
  const stats: RoutineStats = {
    tenants: 0,
    sleepStarted: 0,
    sleepEnded: 0,
    transitions: 0,
    cleared: 0,
    kept: 0,
    deferred: 0,
    blocked: 0,
    deliveriesStarted: 0,
    deliveriesDeferred: 0,
    autoAccepted: 0,
    queueDrained: 0,
  };

  const tenants = await listActiveTenants().catch((e: unknown) => {
    console.error(`[routine] gagal membaca daftar tenant: ${(e as Error).message}`);
    return [];
  });
  for (const tenant of tenants) {
    try {
      await withTenant(tenant, async () => {
        await processRoutineTenant(tenant, stats, `tenant ${tenant.tenantCode}`);
      });
      stats.tenants++;
    } catch (e) {
      console.error(`[routine] tenant ${tenant.tenantCode}: gagal — ${(e as Error).message}`);
      continue;
    }
  }

  console.log(
    `[routine] selesai: ${stats.tenants} tenant, tidur dimulai ${stats.sleepStarted}, tidur diakhiri ${stats.sleepEnded}, transisi ${stats.transitions}, dibersihkan ${stats.cleared}, dipertahankan ${stats.kept}, ditunda ${stats.deferred}, diblokir ${stats.blocked}, pengantaran dimulai ${stats.deliveriesStarted}, pengantaran masih ditunda ${stats.deliveriesDeferred}, terima otomatis ${stats.autoAccepted}, antrean macet dijalankan ${stats.queueDrained}.`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('[routine] fatal:', (e as Error).message);
    process.exit(1);
  });
