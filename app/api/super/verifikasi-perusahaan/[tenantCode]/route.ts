// GET /api/super/verifikasi-perusahaan/[tenantCode] — detail verifikasi
// satu perusahaan aktif: profil + dokumen (+ verifikator) + riwayat review.
// Guard PLATFORM_REGISTRATIONS_VIEW.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  getCompanyVerification,
  getCompanyOwnerContact,
} from '@/lib/perusahaan/company-verification';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: { tenantCode: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_REGISTRATIONS_VIEW', _req);
    const tenant = await masterPrisma.tenant.findUnique({
      where: { tenantCode: params.tenantCode },
      select: { id: true, tenantCode: true, companyName: true, tenantStatus: true },
    });
    if (!tenant) return apiErr('Tenant tidak ditemukan.', 404);
    const client = await getTenantClientForCode(tenant.tenantCode);
    const [org, docs, verification, owner] = await Promise.all([
      client.organization.findUnique({ where: { id: tenant.id } }),
      client.companyDocument.findMany({
        where: { organizationId: tenant.id },
        orderBy: { uploadedAt: 'desc' },
      }),
      getCompanyVerification(client, tenant.id),
      // Email pemilik — dipakai dialog "Kirim ulang email" (Master saja).
      getCompanyOwnerContact(client, tenant.id),
    ]);
    if (!org || !verification) return apiErr('Perusahaan tidak ditemukan.', 404);
    const personIds = [
      ...new Set([
        ...docs.map((d) => d.uploadedById),
        ...docs.map((d) => d.verifiedById).filter((x): x is string => !!x),
      ]),
    ];
    const people =
      personIds.length > 0
        ? await client.user.findMany({
            where: { id: { in: personIds } },
            select: { id: true, name: true, email: true },
          })
        : [];
    const peopleById = new Map(people.map((p) => [p.id, p]));
    return apiOk({
      tenant: {
        id: tenant.id,
        tenantCode: tenant.tenantCode,
        companyName: tenant.companyName,
        tenantStatus: tenant.tenantStatus,
      },
      ownerEmail: owner?.email ?? null,
      organization: {
        id: org.id,
        name: org.name,
        businessType: org.businessType,
        entityForm: org.entityForm,
        industry: org.industry,
        customIndustryName: org.customIndustryName,
        verificationStatus: verification.status,
      },
      documents: docs.map((d) => ({
        id: d.id,
        docType: d.docType,
        label: d.label,
        originalName: d.originalName,
        mimeType: d.mimeType,
        originalSize: d.originalSize,
        compressedSize: d.compressedSize,
        status: d.status,
        documentVersion: d.documentVersion,
        checksum: d.checksum,
        securityStatus: d.securityStatus,
        uploadedByName: peopleById.get(d.uploadedById)?.name ?? 'Pengguna',
        uploadedAt: d.uploadedAt.toISOString(),
        // Penilai HANYA Master (PlatformUser admin@woork.id tidak punya
        // baris User di DB tenant) — jangan tampilkan ID mentah.
        verifiedByName: d.verifiedById
          ? (peopleById.get(d.verifiedById)?.name ?? 'Administrator Pusat')
          : null,
        verifiedAt: d.verifiedAt ? d.verifiedAt.toISOString() : null,
        verifyNote: d.verifyNote,
        previewUrl: `/api/super/verifikasi-perusahaan/${encodeURIComponent(tenant.tenantCode)}/documents/${encodeURIComponent(d.id)}?preview=1`,
        downloadUrl: `/api/super/verifikasi-perusahaan/${encodeURIComponent(tenant.tenantCode)}/documents/${encodeURIComponent(d.id)}`,
      })),
      verification,
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat detail verifikasi perusahaan.', 500);
  }
}
