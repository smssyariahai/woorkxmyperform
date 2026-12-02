import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { createTenantRecord, runProvisioningSteps } from '@/lib/tenant/provisioning';
import { normalizeLegalEntityType } from '@/lib/tenant/legal-entity';

export const dynamic = 'force-dynamic';

/**
 * POST /api/super/tenants/provision — buat tenant baru (database-per-tenant).
 * Body: { companyName, slug, adminName, adminEmail, adminPassword,
 *   legalEntityType?, idempotencyKey? }
 * Membuat record Tenant + job di master, lalu menjalankan provisioning
 * secara ASYNC (tidak ditunggu) dan mengembalikan 202 segera.
 * Status provisioning bisa dipantau lewat GET /api/super/tenants.
 * Fase 7: submit kedua dengan idempotencyKey yang sama mengembalikan
 * job yang sudah ada (deduped: true) tanpa menjalankan ulang provisioning.
 */
export async function POST(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const body = await req.json();
    const input = {
      companyName: String(body?.companyName ?? '').trim(),
      slug: String(body?.slug ?? '').trim(),
      adminName: String(body?.adminName ?? '').trim(),
      adminEmail: String(body?.adminEmail ?? '').trim(),
      adminPassword: String(body?.adminPassword ?? ''),
      // Phase 2: jenis usaha opsional (nilai di luar yang dikenal -> null).
      legalEntityType:
        normalizeLegalEntityType(
          typeof body?.legalEntityType === 'string'
            ? body.legalEntityType
            : null,
        ) ?? undefined,
      // Fase 2 Company Management 2.1: profil perusahaan opsional —
      // ditulis ke Organization mirror saat SEEDING.
      companyProfile:
        body?.companyProfile && typeof body.companyProfile === 'object'
          ? {
              businessType:
                typeof body.companyProfile.businessType === 'string'
                  ? body.companyProfile.businessType
                  : null,
              entityForm:
                typeof body.companyProfile.entityForm === 'string'
                  ? body.companyProfile.entityForm
                  : null,
              industry:
                typeof body.companyProfile.industry === 'string'
                  ? body.companyProfile.industry
                  : null,
              customIndustryName:
                typeof body.companyProfile.customIndustryName === 'string'
                  ? body.companyProfile.customIndustryName
                  : null,
              phone:
                typeof body.companyProfile.phone === 'string'
                  ? body.companyProfile.phone
                  : null,
              email:
                typeof body.companyProfile.email === 'string'
                  ? body.companyProfile.email
                  : null,
              address:
                typeof body.companyProfile.address === 'string'
                  ? body.companyProfile.address
                  : null,
              country:
                typeof body.companyProfile.country === 'string'
                  ? body.companyProfile.country
                  : null,
              province:
                typeof body.companyProfile.province === 'string'
                  ? body.companyProfile.province
                  : null,
              city:
                typeof body.companyProfile.city === 'string'
                  ? body.companyProfile.city
                  : null,
              district:
                typeof body.companyProfile.district === 'string'
                  ? body.companyProfile.district
                  : null,
              village:
                typeof body.companyProfile.village === 'string'
                  ? body.companyProfile.village
                  : null,
              postalCode:
                typeof body.companyProfile.postalCode === 'string'
                  ? body.companyProfile.postalCode
                  : null,
              latitude:
                typeof body.companyProfile.latitude === 'number'
                  ? body.companyProfile.latitude
                  : null,
              longitude:
                typeof body.companyProfile.longitude === 'number'
                  ? body.companyProfile.longitude
                  : null,
            }
          : undefined,
      // Fase 7: kunci idempotency permintaan (opsional — bila tidak
      // dikirim, diturunkan dari slug + email admin). Submit kedua
      // dengan kunci yang sama mengembalikan job yang sudah ada.
      idempotencyKey:
        typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
    };
    if (!input.companyName || !input.slug || !input.adminName || !input.adminEmail || !input.adminPassword) {
      return apiErr('companyName, slug, adminName, adminEmail, dan adminPassword wajib diisi.', 400);
    }
    // Validasi + buat Tenant/Job. Error validasi (slug bentrok, email
    // terdaftar, password pendek) dilempar di sini -> 400, sebelum
    // provisioning async dimulai.
    let record;
    try {
      record = await createTenantRecord(input);
    } catch (e: any) {
      return apiErr(e?.message ?? 'Validasi provisioning gagal.', 400);
    }
    const { tenant, job, adminPasswordHash, existing } = record;
    // Fase 7: bila kunci idempotency sudah ada, job yang sama
    // dikembalikan TANPA menjalankan ulang provisioning (percobaan
    // pertama yang memilikinya; ulangi eksplisit via retry bila FAILED).
    if (!existing) {
      setImmediate(() => {
        runProvisioningSteps(tenant, job, {
          adminEmail: input.adminEmail.toLowerCase(),
          adminName: input.adminName,
          adminPasswordHash,
          companyProfile: input.companyProfile,
        }).catch(() => {
          // Gagal sudah dicatat di job + audit log oleh runProvisioningSteps.
        });
      });
    }
    return apiOk(
      {
        tenantId: tenant.id,
        tenantCode: tenant.tenantCode,
        jobId: job.id,
        status: existing ? job.status : 'PROVISIONING',
        deduped: existing,
      },
      202,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memulai provisioning tenant.', 500);
  }
}
