import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  defaultInboxSettings,
  settingsFromRow,
  validateInboxSettings,
} from '@/lib/inbox/business-hours';
import {
  csatSettingsFromRow,
  defaultCsatSettings,
  validateCsatSettings,
} from '@/lib/inbox/csat-meta';

export const dynamic = 'force-dynamic';

/**
 * GET/PUT /api/inbox/settings — jam kerja + auto-responder per kantor
 * (Fase 2 Inbox). Izin SETTINGS_MANAGE + gating modul chat (pola
 * /api/channels: requireModule 'channels' -> modular 'chat').
 * Baris belum ada = default MATI. Tabel hanya ada di skema tenant.
 */
export async function GET() {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) return apiOk({ ...defaultInboxSettings(), ...defaultCsatSettings() });
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const row = await client.inboxSettings.findUnique({
      where: { organizationId: ctx.organizationId },
    });
    return apiOk({ ...settingsFromRow(row), ...csatSettingsFromRow(row) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengaturan jam kerja.', 500);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) {
      return apiErr('Jam kerja hanya tersedia untuk kantor tenant.', 400);
    }
    const body = await req.json().catch(() => null);
    // Kartu CSAT mengirim field CSAT saja: gabung dengan setting jam
    // kerja tersimpan agar tidak ter-reset ke default.
    const client0: any = await getTenantClientForCode(ctx.tenantCode);
    const existingRow = await client0.inboxSettings.findUnique({
      where: { organizationId: ctx.organizationId },
    });
    const value = validateInboxSettings(
      body && typeof body === 'object'
        ? { ...settingsFromRow(existingRow), ...body }
        : body,
    );
    if (!value) {
      return apiErr(
        'Pengaturan tidak valid. Periksa zona waktu, jam (HH:MM, mulai tidak sama dengan selesai), pesan (maks 1000 karakter), dan jeda (60-10080 menit).',
        422,
      );
    }
    // Fase 4 CSAT: hanya diubah bila field csatEnabled dikirim;
    // PUT lama (jam kerja saja) tidak mereset setting CSAT.
    let csatData: Record<string, unknown> = {};
    if (body && typeof body === 'object' && 'csatEnabled' in body) {
      const csat = validateCsatSettings(body);
      if (!csat) {
        return apiErr(
          'Pengaturan CSAT tidak valid. Periksa pertanyaan (maks 1000 karakter), cooldown (1-90 hari), dan jendela jawab (1-720 jam).',
          422,
        );
      }
      csatData = { ...csat };
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const data = {
      ...csatData,
      enabled: value.enabled,
      timezone: value.timezone,
      schedule: value.schedule,
      welcomeEnabled: value.welcomeEnabled,
      welcomeMessage: value.welcomeMessage,
      awayEnabled: value.awayEnabled,
      awayMessage: value.awayMessage,
      cooldownMinutes: value.cooldownMinutes,
    };
    const row = await client.inboxSettings.upsert({
      where: { organizationId: ctx.organizationId },
      update: data,
      create: { organizationId: ctx.organizationId, ...data },
    });
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_INBOX_SETTINGS',
      module: 'INBOX',
      description: `Mengubah jam kerja Inbox (${value.enabled ? 'aktif' : 'nonaktif'}, ${value.timezone})`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    return apiOk({ ...settingsFromRow(row), ...csatSettingsFromRow(row) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan pengaturan jam kerja.', 500);
  }
}
