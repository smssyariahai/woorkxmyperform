// GET /api/perusahaan/document-requirements — syarat dokumen perusahaan
// dari registry DB (Fase 5; fallback konstanta bila tabel kosong).
// Dipakai DocumentsTab sebagai sumber daftar dokumen (menggantikan
// docTypesFor() hardcoded di client).
import { prisma } from '@/lib/db';
import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getDocumentRequirements } from '@/lib/perusahaan/document-requirements';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const ctx = await requirePermission('PERUSAHAAN_VIEW', req);
    const org = await prisma.organization.findUnique({
      where: { id: ctx.organizationId },
      select: { businessType: true, entityForm: true },
    });
    if (!org) return apiErr('Perusahaan tidak ditemukan.', 404);
    const defs = await getDocumentRequirements(org.businessType, org.entityForm);
    return apiOk({
      businessType: org.businessType,
      entityForm: org.entityForm,
      requirements: defs.map((d) => ({
        key: d.key,
        label: d.label,
        category: d.category,
        maxBytes: d.maxBytes,
        required: d.required,
        multiple: d.multiple,
        labelPrompt: d.labelPrompt ?? null,
        labelOptions: d.labelOptions ?? null,
        hint: d.hint ?? null,
      })),
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat syarat dokumen.', 500);
  }
}
