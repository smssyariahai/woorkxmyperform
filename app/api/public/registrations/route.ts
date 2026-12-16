import { apiOk, apiErr } from '@/lib/utils';
import { getClientIpFromRequest } from '@/lib/client-ip';
import { hitRateLimits } from '@/lib/auth-rate-limit';
import {
  createTenantRegistration,
  RegistrationError,
  type CreateRegistrationInput,
  type RegistrationFiles,
} from '@/lib/tenant/tenant-registration';

export const dynamic = 'force-dynamic';

function str(fd: FormData, key: string): string | null {
  const v = fd.get(key);
  return typeof v === 'string' ? v : null;
}

function parseJsonField<T>(raw: string | null, label: string): T {
  if (!raw) throw new RegistrationError(`${label} wajib diisi.`);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new RegistrationError(`${label} tidak valid.`);
  }
}

/**
 * POST /api/public/registrations — pendaftaran tenant baru (Jalur B).
 * multipart/form-data. 201 { registrationId, statusToken, status };
 * 400 pesan Indonesia yang jelas; 409 bila trial NIB sudah dipakai.
 * TIDAK membuat tenant/akun — hanya catatan di master DB (Fase 3 yang
 * memproses verifikasi + provisioning).
 */
export async function POST(req: Request) {
  try {
    const fd = await req.formData();
    const input: CreateRegistrationInput = {
      companyName: str(fd, 'companyName') ?? '',
      businessType: (str(fd, 'businessType') ?? '') as 'UMKM' | 'BADAN_USAHA' | '',
      legalEntityType: str(fd, 'legalEntityType') ?? '',
      businessField: str(fd, 'businessField') ?? '',
      companyAddress: str(fd, 'companyAddress') ?? '',
      city: str(fd, 'city') ?? '',
      companyPhone: str(fd, 'companyPhone') ?? '',
      picName: str(fd, 'picName') ?? '',
      picPosition: str(fd, 'picPosition') ?? '',
      picEmail: str(fd, 'picEmail') ?? '',
      picPhone: str(fd, 'picPhone') ?? '',
      nib: str(fd, 'nib'),
      // Fase 7 tambahan 2: brand + website + medsos (opsional).
      brandName: str(fd, 'brandName'),
      website: str(fd, 'website'),
      socialLinks: str(fd, 'socialLinks'),
      userTierId: str(fd, 'userTierId') ?? '',
      storageTierId: str(fd, 'storageTierId') ?? '',
      moduleKeys: parseJsonField<string[]>(str(fd, 'moduleKeys'), 'Pilihan modul'),
      billingCycle: (str(fd, 'billingCycle') ?? 'MONTHLY') as 'MONTHLY' | 'YEARLY',
      startChoice: (str(fd, 'startChoice') ?? 'TRIAL') as 'TRIAL' | 'PAID',
      npwpStatus: (str(fd, 'npwpStatus') ?? 'HAS_NPWP') as 'HAS_NPWP' | 'NO_NPWP',
      npwpStatement: str(fd, 'npwpStatement'),
      selfAssessment: parseJsonField(
        str(fd, 'selfAssessment'),
        'Self assessment',
      ),
      identityDocType: (str(fd, 'identityDocType') ?? '') as
        | 'NIB'
        | 'AKTA'
        | 'SK_KEMENKUMHAM',
      cooperativeDocType: (str(fd, 'cooperativeDocType') || null) as
        | 'SK_KOPERASI'
        | 'AKTA_KOPERASI'
        | null,
      turnstileToken: str(fd, 'turnstileToken'),
      // Fase 6 (Q9 + consent terpisah): kata sandi Akun Master (WAJIB —
      // dipakai untuk masuk setelah pendaftaran disetujui) + tiga
      // persetujuan.
      adminPassword: str(fd, 'adminPassword'),
      consents: parseJsonField(
        str(fd, 'consents'),
        'Persetujuan',
      ),
      // Fase 7: kunci idempotency submit (satu kunci per pengisian form;
      // bila tidak dikirim, server menurunkannya dari data pendaftaran).
      idempotencyKey: str(fd, 'idempotencyKey'),
    };
    const fileOf = (key: string): File | null => {
      const v = fd.get(key);
      return v instanceof File ? v : null;
    };
    const files: RegistrationFiles = {
      identityDoc: fileOf('identityDoc'),
      ktpDoc: fileOf('ktpDoc'),
      npwpDoc: fileOf('npwpDoc'),
      cooperativeDoc: fileOf('cooperativeDoc'),
      powerOfAttorneyDoc: fileOf('powerOfAttorneyDoc'),
      supportingDocs: fd
        .getAll('supportingDocs')
        .filter((v): v is File => v instanceof File),
    };
    // K-3: batasi spam pendaftaran per IP + email PIC sebelum diproses.
    const rl = await hitRateLimits([
      ['registration-ip', getClientIpFromRequest(req)],
      ['registration-email', input.picEmail.toLowerCase().trim()],
    ]);
    if (!rl.allowed) {
      return apiErr(
        `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${Math.ceil(rl.retryAfterSec / 60)} menit.`,
        429,
      );
    }
    const { id, statusToken, status, deduped } = await createTenantRegistration(input, files);
    return apiOk(
      { registrationId: id, statusToken, status, deduped },
      201,
    );
  } catch (e) {
    if (e instanceof RegistrationError) {
      return apiErr(e.message, e.status);
    }
    console.error('[public/registrations] POST gagal:', e);
    return apiErr('Pendaftaran gagal diproses. Silakan coba lagi.', 500);
  }
}
