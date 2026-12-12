// GET/PUT /api/inbox/widget-settings — konfigurasi live chat widget
// website per kantor (Inbox Fase 5). Izin SETTINGS_MANAGE + gating
// modul chat (pola /api/inbox/settings). Baris belum ada = default
// MATI. Menonaktifkan widget menghentikan endpoint publik tanpa
// menghapus riwayat Inbox / sesi lama.
import { requireModule, requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { masterPrisma } from '@/lib/tenant/master';
import {
  defaultWidgetSettings,
  validateWidgetSettings,
  widgetAllowedOrigins,
  widgetSettingsFromRow,
} from '@/lib/inbox/website-widget-meta';
import { OFFICE_DOMAIN } from '@/lib/office-domain';

export const dynamic = 'force-dynamic';

async function widgetStatus(ctx: any, client: any) {
  const tenant = ctx.tenantCode
    ? await masterPrisma.tenant
        .findUnique({ where: { tenantCode: ctx.tenantCode }, select: { companySlug: true } })
        .catch(() => null)
    : null;
  const org = await client.organization
    .findFirst({ where: { id: ctx.organizationId }, select: { subdomain: true } })
    .catch(() => null);
  // Snippet data-site = companySlug (kunci resolusi master); situs
  // publik hidup di subdomain org yang bisa berbeda.
  const slug = (tenant?.companySlug || org?.subdomain || '').toLowerCase() || null;
  const siteSlug = (org?.subdomain || slug || '').toLowerCase() || null;
  const site = await client.websiteSite
    .findUnique({
      where: { organizationId: ctx.organizationId },
      select: { customDomain: true, isPublished: true },
    })
    .catch(() => null);
  return {
    slug,
    siteSlug,
    siteUrl: siteSlug ? `https://${siteSlug}.${OFFICE_DOMAIN}` : null,
    sitePublished: site?.isPublished === true,
    customDomain: site?.customDomain ?? null,
  };
}

export async function GET() {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) {
      return apiOk({
        ...defaultWidgetSettings(),
        slug: null,
        siteUrl: null,
        sitePublished: false,
        customDomain: null,
        derivedOrigins: [],
        tenantOnly: true,
      });
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const row = await client.websiteWidgetSettings.findUnique({
      where: { organizationId: ctx.organizationId },
    });
    const settings = widgetSettingsFromRow(row);
    const status = await widgetStatus(ctx, client);
    const derivedOrigins = status.slug
      ? widgetAllowedOrigins({
          slug: status.slug,
          extraSlugs:
            status.siteSlug && status.siteSlug !== status.slug ? [status.siteSlug] : [],
          customDomain: status.customDomain,
          extraOrigins: [],
        })
      : [];
    return apiOk({ ...settings, ...status, derivedOrigins, tenantOnly: false });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat pengaturan widget website.', 500);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE');
    await requireModule(ctx, 'channels');
    if (!ctx.tenantCode) {
      return apiErr('Widget website hanya tersedia untuk kantor tenant.', 400);
    }
    const body = await req.json().catch(() => null);
    const value = validateWidgetSettings(body);
    if (!value) {
      return apiErr(
        'Pengaturan tidak valid. Periksa judul (maks 80), sambutan (maks 300), warna (#RRGGBB), posisi, mode field pre-chat, dan origin tambahan (https, maks 20).',
        422,
      );
    }
    const client: any = await getTenantClientForCode(ctx.tenantCode);
    const data = { ...value, allowedOrigins: value.allowedOrigins as any };
    const row = await client.websiteWidgetSettings.upsert({
      where: { organizationId: ctx.organizationId },
      create: { organizationId: ctx.organizationId, ...data },
      update: data,
    });
    // Status kanal WEBSITE mengikuti toggle widget (tampilan Saluran).
    await client.channel
      .updateMany({
        where: { organizationId: ctx.organizationId, type: 'WEBSITE' },
        data: { status: value.enabled ? 'CONNECTED' : 'DISCONNECTED' },
      })
      .catch(() => {});
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'UPDATE_WEBSITE_WIDGET',
      module: 'INBOX',
      description: `Widget website ${value.enabled ? 'diaktifkan' : 'dimatikan'} (AI ${value.aiEnabled ? 'aktif' : 'mati'}, origin tambahan ${value.allowedOrigins.length})`,
      ipAddress: getClientIp(req),
    }).catch(() => {});
    const status = await widgetStatus(ctx, client);
    return apiOk({ ...widgetSettingsFromRow(row), ...status });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan pengaturan widget website.', 500);
  }
}
