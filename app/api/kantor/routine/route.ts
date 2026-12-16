// GET/PUT /api/kantor/routine — jadwal + perilaku harian AI-Agent
// (Fase 2, Daily Routine Engine). Bentuk respons = kontrak Fase 2:
//   { schedule: { workDays, workStart, workEnd, breakStart, breakEnd,
//                 briefingTime, briefingDurationMin, sleepTime, wakeTime,
//                 timezone },
//     behavior: { workstationFirst, allowPersonalBreak, allowWaterBreak,
//                 allowRandomRecreationWorkHours, restroomPerDayMin,
//                 restroomPerDayMax, restroomDurationMin,
//                 restroomDurationMax, waterBreakDurationMin,
//                 waterBreakDurationMax },
//     prayer:   { enabled, groupCount, groupSize, fridayPrayer },
//     afterWork:{ residenceRoutine, recreation } }
//
// Guard: hanya OWNER / ADMIN kantor atau Super Admin (pola yang sama
// dengan pengaturan salat — canManageAgents). `prayer.enabled` dibaca
// dari / ditulis ke PrayerTimeSettings.isEnabled (bukan AgentWorkSchedule);
// lokasi salat tetap dari PrayerTimeSettings (default Jakarta BELUM
// terkonfirmasi — JANGAN hardcode di sini).
import { prisma } from '@/lib/db';
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { requireAuth, requireModularAccess } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { canManageAgents } from '@/lib/agents/manage';
import { parseHHMM } from '@/lib/kantor/briefing';
import { getPrayerSettings } from '@/lib/kantor/prayer';
import {
  getRoutineSettings,
  updateRoutineSettings,
  type RoutinePatch,
  type RoutineSettings,
} from '@/lib/kantor/routine-engine';

export const dynamic = 'force-dynamic';

const tprisma = prisma as unknown as TenantPrismaClient;

const TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'WIB', 'WITA', 'WIT'];

function isHhmm(value: unknown): value is string {
  return typeof value === 'string' && parseHHMM(value) !== null;
}

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isBool(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export async function GET() {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'READ'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh melihat pengaturan rutinitas.', 403);
    }
    const settings = await getRoutineSettings(tprisma, ctx.organizationId);
    return apiOk(settings);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengaturan rutinitas.', 500);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requireAuth();
    await requireModularAccess(ctx, 'kantor', 'WRITE'); // K-29 level per-pengguna
    if (!canManageAgents(ctx)) {
      return apiErr('Hanya OWNER / ADMIN kantor yang boleh mengubah pengaturan rutinitas.', 403);
    }

    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return apiErr('Body JSON tidak valid.', 400);
    const b = body as Record<string, unknown>;
    const errors: string[] = [];
    const patch: RoutinePatch = {};
    let prayerEnabled: boolean | undefined;

    const sc = b.schedule;
    if (sc !== undefined) {
      if (!sc || typeof sc !== 'object' || Array.isArray(sc)) {
        errors.push('schedule harus object.');
      } else {
        const s = sc as Record<string, unknown>;
        const sp: NonNullable<RoutinePatch['schedule']> = {};
        if (s.workDays !== undefined) {
          if (
            !Array.isArray(s.workDays) ||
            s.workDays.length === 0 ||
            !s.workDays.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 7)
          ) {
            errors.push('schedule.workDays harus array angka 1..7 (1=Senin..7=Minggu), tidak kosong.');
          } else {
            sp.workDays = [...new Set(s.workDays as number[])].sort((x, y) => x - y);
          }
        }
        for (const field of ['workStart', 'workEnd', 'breakStart', 'breakEnd', 'briefingTime', 'sleepTime', 'wakeTime'] as const) {
          if (s[field] !== undefined) {
            if (!isHhmm(s[field])) errors.push(`schedule.${field} harus "HH:MM".`);
            else (sp as Record<string, unknown>)[field] = s[field];
          }
        }
        if (s.briefingDurationMin !== undefined) {
          if (!isIntIn(s.briefingDurationMin, 1, 60)) errors.push('schedule.briefingDurationMin harus bilangan bulat 1..60.');
          else sp.briefingDurationMin = s.briefingDurationMin;
        }
        if (s.timezone !== undefined) {
          if (typeof s.timezone !== 'string' || !TIMEZONES.includes(s.timezone)) {
            errors.push(`schedule.timezone harus salah satu dari: ${TIMEZONES.join(', ')}.`);
          } else sp.timezone = s.timezone;
        }
        if (Object.keys(sp).length > 0) patch.schedule = sp;
      }
    }

    const bv = b.behavior;
    if (bv !== undefined) {
      if (!bv || typeof bv !== 'object' || Array.isArray(bv)) {
        errors.push('behavior harus object.');
      } else {
        const v = bv as Record<string, unknown>;
        const bp: NonNullable<RoutinePatch['behavior']> = {};
        for (const field of ['workstationFirst', 'allowPersonalBreak', 'allowWaterBreak', 'allowRandomRecreationWorkHours'] as const) {
          if (v[field] !== undefined) {
            if (!isBool(v[field])) errors.push(`behavior.${field} harus boolean.`);
            else (bp as Record<string, unknown>)[field] = v[field];
          }
        }
        const intFields: Array<[string, number, number]> = [
          ['restroomPerDayMin', 0, 10],
          ['restroomPerDayMax', 0, 10],
          ['restroomDurationMin', 1, 30],
          ['restroomDurationMax', 1, 30],
          ['waterBreakDurationMin', 1, 30],
          ['waterBreakDurationMax', 1, 30],
        ];
        for (const [field, min, max] of intFields) {
          if (v[field] !== undefined) {
            if (!isIntIn(v[field], min, max)) errors.push(`behavior.${field} harus bilangan bulat ${min}..${max}.`);
            else (bp as Record<string, unknown>)[field] = v[field];
          }
        }
        if (Object.keys(bp).length > 0) patch.behavior = bp;
      }
    }

    const pr = b.prayer;
    if (pr !== undefined) {
      if (!pr || typeof pr !== 'object' || Array.isArray(pr)) {
        errors.push('prayer harus object.');
      } else {
        const p = pr as Record<string, unknown>;
        const pp: NonNullable<RoutinePatch['prayer']> = {};
        if (p.enabled !== undefined) {
          if (!isBool(p.enabled)) errors.push('prayer.enabled harus boolean.');
          else prayerEnabled = p.enabled;
        }
        if (p.groupCount !== undefined) {
          if (!isIntIn(p.groupCount, 1, 4)) errors.push('prayer.groupCount harus bilangan bulat 1..4.');
          else pp.groupCount = p.groupCount;
        }
        if (p.groupSize !== undefined) {
          if (!isIntIn(p.groupSize, 1, 16)) errors.push('prayer.groupSize harus bilangan bulat 1..16.');
          else pp.groupSize = p.groupSize;
        }
        if (p.fridayPrayer !== undefined) {
          if (!isBool(p.fridayPrayer)) errors.push('prayer.fridayPrayer harus boolean.');
          else pp.fridayPrayer = p.fridayPrayer;
        }
        if (Object.keys(pp).length > 0) patch.prayer = pp;
      }
    }

    const aw = b.afterWork;
    if (aw !== undefined) {
      if (!aw || typeof aw !== 'object' || Array.isArray(aw)) {
        errors.push('afterWork harus object.');
      } else {
        const a = aw as Record<string, unknown>;
        const ap: NonNullable<RoutinePatch['afterWork']> = {};
        for (const field of ['residenceRoutine', 'recreation'] as const) {
          if (a[field] !== undefined) {
            if (!isBool(a[field])) errors.push(`afterWork.${field} harus boolean.`);
            else (ap as Record<string, unknown>)[field] = a[field];
          }
        }
        if (Object.keys(ap).length > 0) patch.afterWork = ap;
      }
    }

    // Validasi silang (hanya bila field terkait ikut diubah): urutan jam
    // harus workStart < breakStart < breakEnd < workEnd, dan
    // min <= max untuk pasangan restroom/water.
    if (errors.length === 0) {
      const current = await getRoutineSettings(tprisma, ctx.organizationId);
      const merged: RoutineSettings = {
        schedule: { ...current.schedule, ...(patch.schedule ?? {}) },
        behavior: { ...current.behavior, ...(patch.behavior ?? {}) },
        prayer: { ...current.prayer, ...(patch.prayer ?? {}) },
        afterWork: { ...current.afterWork, ...(patch.afterWork ?? {}) },
      };
      const toMin = (v: string) => {
        const p = parseHHMM(v);
        return p ? p.hour * 60 + p.minute : 0;
      };
      if (!(toMin(merged.schedule.workStart) < toMin(merged.schedule.breakStart))) {
        errors.push('workStart harus lebih awal dari breakStart.');
      }
      if (!(toMin(merged.schedule.breakStart) < toMin(merged.schedule.breakEnd))) {
        errors.push('breakStart harus lebih awal dari breakEnd.');
      }
      if (!(toMin(merged.schedule.breakEnd) < toMin(merged.schedule.workEnd))) {
        errors.push('breakEnd harus lebih awal dari workEnd.');
      }
      if (merged.behavior.restroomPerDayMin > merged.behavior.restroomPerDayMax) {
        errors.push('restroomPerDayMin tidak boleh lebih besar dari restroomPerDayMax.');
      }
      if (merged.behavior.restroomDurationMin > merged.behavior.restroomDurationMax) {
        errors.push('restroomDurationMin tidak boleh lebih besar dari restroomDurationMax.');
      }
      if (merged.behavior.waterBreakDurationMin > merged.behavior.waterBreakDurationMax) {
        errors.push('waterBreakDurationMin tidak boleh lebih besar dari waterBreakDurationMax.');
      }
    }

    if (errors.length > 0) return apiErr('Pengaturan tidak valid.', 422, errors);
    if (Object.keys(patch).length === 0 && prayerEnabled === undefined) {
      return apiErr('Tidak ada field yang diubah.', 400);
    }

    let settings = await updateRoutineSettings(tprisma, ctx.organizationId, patch);
    if (prayerEnabled !== undefined) {
      // prayer.enabled hidup di PrayerTimeSettings — admin mengubahnya
      // secara eksplisit di sini, jadi auto-create default (pola yang
      // sama dengan PUT /api/kantor/prayer/settings) dapat diterima.
      await getPrayerSettings(ctx.organizationId);
      await prisma.prayerTimeSettings.update({
        where: { organizationId: ctx.organizationId },
        data: { isEnabled: prayerEnabled },
      });
      settings = { ...settings, prayer: { ...settings.prayer, enabled: prayerEnabled } };
    }

    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'ROUTINE_SETTINGS_UPDATE',
      module: 'KANTOR',
      description: `Pengaturan rutinitas harian diubah (${[...Object.keys(patch), ...(prayerEnabled !== undefined ? ['prayer.enabled'] : [])].join(', ')}).`,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') ?? undefined,
    });

    return apiOk(settings);
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan pengaturan rutinitas.', 500);
  }
}
