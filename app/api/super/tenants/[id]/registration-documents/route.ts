// POST /api/super/tenants/[id]/registration-documents — unggah dokumen
// wizard "Buat Kantor" (Phase 3) SETELAH tenant dibuat.
//
// Alur dua tahap yang jujur: wizard membuat tenant dulu via
// POST /api/super/offices (yang juga membuat baris TenantRegistration
// APPROVED), lalu mengunggah file dokumen ke endpoint ini. File tersimpan
// FISIK di penyimpanan yang sama dengan Jalur B —
// uploads/registrations/<registrationId>/ — + baris
// TenantRegistrationDocument, sehingga dokumen bisa dilihat/diunduh dari
// halaman detail pendaftaran
// (GET /api/super/registrations/[id]/documents/[docId]).
//
// Validasi mengikuti Jalur B: validateRegistrationFile (PDF/JPG/PNG +
// magic bytes, maks 10 MB) + batas per jenis dokumen dari
// lib/perusahaan/constants.ts (docTypesFor mengikuti businessType tenant).
// Perhatian: WebP TIDAK diterima validator ini — picker wizard sudah
// membatasi foto ke JPG/PNG.
//
// Body multipart: registrationId, lalu per file tiga field berurutan:
//   files (File), docTypes (string, kunci DOC_TYPES_*), labels (string).
// Respons: { uploaded, failed: [{ fileName, error }], total }.
// Kegagalan per file tidak menggagalkan file lain; tenant yang sudah
// dibuat tidak pernah dibatalkan oleh endpoint ini.
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import {
  saveRegistrationFile,
  validateRegistrationFile,
} from '@/lib/tenant/tenant-registration';
import {
  DOC_TYPES_BADAN_USAHA,
  DOC_TYPES_UMKM,
  docTypesFor,
} from '@/lib/perusahaan/constants';

export const dynamic = 'force-dynamic';

const MAX_FILES = 30;

export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: params.id },
      select: { id: true, businessType: true },
    });
    if (!tenant) return apiErr('Tenant tidak ditemukan.', 404);

    const form = await req.formData();
    const registrationId = String(form.get('registrationId') || '');
    if (!registrationId) return apiErr('registrationId wajib diisi.', 422);
    const reg = await masterPrisma.tenantRegistration.findUnique({
      where: { id: registrationId },
      select: { id: true, tenantId: true, selfAssessmentJson: true },
    });
    if (!reg || reg.tenantId !== tenant.id) {
      return apiErr('Pendaftaran tidak ditemukan untuk tenant ini.', 404);
    }

    const files = form.getAll('files').filter((f): f is File => f instanceof File);
    const docTypes = form.getAll('docTypes').map(String);
    const labels = form.getAll('labels').map(String);
    if (files.length === 0) return apiErr('Tidak ada file yang diunggah.', 422);
    if (files.length > MAX_FILES) {
      return apiErr(`Maksimal ${MAX_FILES} file per unggahan.`, 422);
    }

    const defs = docTypesFor(tenant.businessType);
    const allDefs = [...DOC_TYPES_UMKM, ...DOC_TYPES_BADAN_USAHA];
    const uploaded: { docType: string; fileName: string; documentId: string }[] = [];
    const failed: { fileName: string; error: string }[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const docType = docTypes[i] ?? '';
      const label = labels[i] ?? '';
      const def = defs.find((d) => d.key === docType) ?? allDefs.find((d) => d.key === docType);
      if (!def) {
        failed.push({ fileName: file.name, error: `Jenis dokumen tidak dikenal: ${docType || '—'}.` });
        continue;
      }
      if (def.labelPrompt && def.labelOptions && !label) {
        failed.push({ fileName: file.name, error: `Pilih ${def.labelPrompt.toLowerCase()} terlebih dahulu.` });
        continue;
      }
      if (def.labelPrompt && !def.labelOptions && !label.trim()) {
        failed.push({ fileName: file.name, error: `Isi ${def.labelPrompt.toLowerCase()} terlebih dahulu.` });
        continue;
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.length > def.maxBytes) {
        failed.push({
          fileName: file.name,
          error: `Ukuran file melebihi batas ${def.label} (${(def.maxBytes / 1024 / 1024).toFixed(0)} MB).`,
        });
        continue;
      }
      const v = validateRegistrationFile(file, buffer);
      if (v.error || !v.ext || !v.mime) {
        failed.push({ fileName: file.name, error: v.error ?? 'File tidak valid.' });
        continue;
      }
      try {
        const docRow = await masterPrisma.tenantRegistrationDocument.create({
          data: {
            registrationId: reg.id,
            docType: def.key,
            docSubtype: label.trim() || null,
            fileName: file.name,
            storedPath: '',
            mimeType: v.mime,
            fileSize: buffer.length,
          },
        });
        const storedPath = await saveRegistrationFile(reg.id, docRow.id, buffer, v.ext);
        await masterPrisma.tenantRegistrationDocument.update({
          where: { id: docRow.id },
          data: { storedPath },
        });
        uploaded.push({ docType: def.key, fileName: file.name, documentId: docRow.id });
      } catch (e: any) {
        failed.push({ fileName: file.name, error: e?.message ?? 'Gagal menyimpan file.' });
      }
    }

    // Tandai entri arsip wizardDocuments di selfAssessmentJson sebagai
    // terunggah (non-fatal — kebenaran utama tetap baris
    // TenantRegistrationDocument di atas).
    if (uploaded.length > 0) {
      try {
        const parsed: any = JSON.parse(reg.selfAssessmentJson || '{}');
        const wp = parsed?.wizardPhase3;
        if (wp && Array.isArray(wp.wizardDocuments)) {
          const byKey = new Map(uploaded.map((u) => [`${u.docType}::${u.fileName}`, u.documentId]));
          wp.wizardDocuments = wp.wizardDocuments.map((d: any) => {
            const id = byKey.get(`${d.docType}::${d.fileName}`);
            return id ? { ...d, uploaded: true, documentId: id } : d;
          });
          await masterPrisma.tenantRegistration.update({
            where: { id: reg.id },
            data: { selfAssessmentJson: JSON.stringify(parsed) },
          });
        }
      } catch {
        // Abaikan — tidak memengaruhi status upload.
      }
    }

    return apiOk({ uploaded: uploaded.length, failed, total: files.length });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal mengunggah dokumen.', 500);
  }
}
