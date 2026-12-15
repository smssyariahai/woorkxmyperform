import { revalidatePath } from 'next/cache';
import { requireSuperAdmin } from '@/lib/auth-helpers';
import {
  LANDING_TEMPLATES,
  isLandingTemplateKey,
  normalizeLandingTemplate,
} from '@/lib/marketing/landing-templates';
import { getBillingSettings, readJsonBody } from '@/lib/pricing-catalog';
import { masterPrisma } from '@/lib/tenant/master';
import { apiErr, apiOk } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function templatePayload(activeTemplate: string) {
  return {
    activeTemplate: normalizeLandingTemplate(activeTemplate),
    templates: LANDING_TEMPLATES.map(({ key, name, description }) => ({
      key,
      name,
      description,
    })),
  };
}

/**
 * GET /api/super/landing-template — registry + template landing aktif.
 * Khusus Administrator Pusat (halaman /admin/pengaturan).
 */
export async function GET(req: Request) {
  try {
    await requireSuperAdmin(req);
    const settings = await getBillingSettings();
    return apiOk(templatePayload(settings.landingTemplate));
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat template landing page.', 500);
  }
}

/**
 * PATCH /api/super/landing-template — aktifkan template landing page.
 * Body: { template: <key registry> }. Key tidak dikenal ditolak 400.
 * Perubahan dicatat di PlatformAuditLog dan root direvalidasi agar
 * landing woork.id langsung berganti.
 */
export async function PATCH(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = await readJsonBody(req);
    if (!isLandingTemplateKey(body.template)) {
      return apiErr('Template landing page tidak dikenal.', 400);
    }

    const before = await getBillingSettings();
    const previousTemplate = normalizeLandingTemplate(before.landingTemplate);
    const updated = await masterPrisma.billingSettings.update({
      where: { id: before.id },
      data: { landingTemplate: body.template },
    });

    await masterPrisma.platformAuditLog
      .create({
        data: {
          actorUserId: ctx.userId,
          action: 'LANDING_TEMPLATE_UPDATED',
          tenantId: null,
          metadata: JSON.stringify({
            before: previousTemplate,
            after: updated.landingTemplate,
          }),
        },
      })
      .catch(() => {});

    revalidatePath('/');
    return apiOk(templatePayload(updated.landingTemplate));
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengubah template landing page.', 500);
  }
}
