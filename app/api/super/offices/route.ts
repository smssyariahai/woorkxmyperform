// Rute super-admin / platform (P2-2 Phase 4): baca data platform dan legacy eksplisit.
// JANGAN pakai proxy `prisma` — rapuh bila super admin suatu hari punya sesi tenant.
import { passwordPolicyError } from '@/lib/password-policy'; // K-33
import { hashToken } from '@/lib/token-hash';
import { legacyPrisma as prisma } from '@/lib/db';
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { slugify } from '@/lib/utils';
import { randomUUID } from 'node:crypto';
import { ensureOfficeDns } from '@/lib/cloudflare';
import { OFFICE_DOMAIN } from '@/lib/office-domain';
import { masterPrisma } from '@/lib/tenant/master';
import { registerCompany } from '@/lib/tenant/registration';
import { syncPackageModulesToTenant } from '@/lib/tenant/package-sync';
import { changePackage } from '@/lib/tenant/subscription-lifecycle';
import { getBillingSettings, validatePackageSelection } from '@/lib/pricing-catalog';
import { LEGACY_TO_MODULAR, PAID_MODULE_KEYS } from '@/lib/modular';
import { normalizeLegalEntityType } from '@/lib/tenant/legal-entity';
import {
  normalizeSocialLinks,
  normalizeWebsite,
  socialLinksToJson,
} from '@/lib/perusahaan/company-fields';

export const dynamic = 'force-dynamic';

/** GET /api/super/offices — daftar seluruh kantor + statistik + langganan. */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TENANTS_VIEW', req);
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const where: any = {};
    if (q) where.name = { contains: q, mode: 'insensitive' };
    const orgs = await prisma.organization.findMany({
      where,
      include: {
        _count: { select: { memberships: true, customers: true } },
        memberships: {
          where: { role: { name: 'OWNER' }, status: 'ACTIVE' },
          include: { user: { select: { name: true, email: true } } },
          take: 3,
        },
        subscription: { include: { modules: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return apiOk(
      orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        subdomain: o.subdomain,
        siteUrl: o.subdomain ? `https://${o.subdomain}.${OFFICE_DOMAIN}` : null,
        isActive: o.isActive,
        modules: JSON.parse(o.modules || '[]'),
        userCount: o._count.memberships,
        customerCount: o._count.customers,
        owners: o.memberships.map((m) => m.user),
        createdAt: o.createdAt,
        subscription: o.subscription
          ? {
              status: o.subscription.status,
              billingCycle: o.subscription.billingCycle,
              userQuota: o.subscription.userQuota,
              startDate: o.subscription.startDate,
              endDate: o.subscription.endDate,
              modules: o.subscription.modules.map((m) => m.moduleKey),
            }
          : null,
      }))
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat daftar kantor.', 500);
  }
}

/**
 * POST /api/super/offices — buat kantor baru via provisioning engine
 * (database-per-tenant). Body: { name, description?, phone?, email?,
 * address?, adminName, adminEmail, adminPassword, modules?, userQuota?,
 * billingCycle?, startDate? }
 *
 * LAPISAN B: TIDAK ADA lagi pembuatan org/subscription/invoice/seed/
 * membership di woork_saas. Tenant baru dibuat lewat registerCompany:
 * PlatformUser + Tenant + ProvisioningJob + Membership OWNER +
 * Subscription FREE trial 14 hari di master DB, lalu provisioning database
 * tenant dipicu async.
 *
 * PENYIMPANGAN dari perilaku lama (dicatat untuk koordinator):
 * - TIDAK ADA lagi Invoice PENDING_PAYMENT: trial FREE 14 hari langsung
 *   ACTIVE (bila sistem trial dimatikan di Pengaturan: langsung AKTIF).
 * - Paket wizard (userTierId/storageTierId/modules/billingCycle) DITERAPKAN
 *   via changePackage (validasi + snapshot + sinkronisasi modul eksplisit);
 *   userQuota/startDate masih DIABAIKAN (trial selalu kuota 10, mulai saat dibuat).
 * - description kantor DIABAIKAN (tidak ada kolomnya; wizard Phase 3
 *   tidak lagi mengirimnya). Field profil perusahaan (Phase 3: jenis
 *   usaha, PIC, telepon/alamat, wilayah, pajak, logo, dokumen) DISIMPAN
 *   ke TenantRegistration berstatus APPROVED yang tertaut ke tenant baru
 *   (lihat blok Phase 3 di bawah) — bukan ke Tenant master (tidak punya
 *   kolomnya). Pembuatan tenant TIDAK gagal bila penyimpanan profil gagal
 *   (dilaporkan sebagai profileWarning, pola yang sama dengan
 *   packageSyncWarning).
 * - Audit CREATE_OFFICE ke log audit legacy DIHAPUS (itu tulis ke
 *   woork_saas); jejak audit kini COMPANY_REGISTERED di master DB.
 * - Subdomain DNS diturunkan dari slug tenant; keunikannya tidak lagi
 *   dicek ke registry mana pun (Organization.subdomain sudah tidak dipakai)
 *   — bila CNAME sudah ada, ensureOfficeDns mengembalikan alreadyExisted.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requirePlatformPermission('PLATFORM_TENANTS_MANAGE', req);
    const body = await req.json();
    const name = String(body?.name || '').trim();
    const adminName = String(body?.adminName || '').trim();
    const adminEmail = String(body?.adminEmail || '').toLowerCase().trim();
    const adminPassword = String(body?.adminPassword || '');
    if (!name) return apiErr('Nama kantor wajib diisi.', 422);
    if (!adminName || !adminEmail || !adminPassword) {
      return apiErr('Data admin kantor (nama, email, password) wajib diisi.', 422);
    }
    const pwErr = passwordPolicyError(adminPassword); if (pwErr) return apiErr(pwErr, 422);

    // Paket langganan (Bab 9, wizard Buat Kantor): tier pengguna + tier
    // storage + modul berbayar + siklus. Dipetakan dari kunci lama ke kunci
    // berbayar, lalu divalidasi SEBELUM tenant dibuat — paket tidak valid
    // menggagalkan pembuatan (400), bukan meninggalkan tenant tanpa paket.
    // Tanpa tier yang dipilih, tenant dibuat dengan paket bawaan trial dan
    // modul yang dipilih tetap disinkronkan eksplisit (fail-closed).
    const picked = (Array.isArray(body?.modules) ? body.modules : [])
      .map((k: unknown) => LEGACY_TO_MODULAR[String(k)] ?? String(k))
      .filter((k: string) => (PAID_MODULE_KEYS as readonly string[]).includes(k));
    const userTierId = typeof body?.userTierId === 'string' ? body.userTierId : '';
    const storageTierId = typeof body?.storageTierId === 'string' ? body.storageTierId : '';
    const billingCycle =
      body?.billingCycle === 'YEARLY' || body?.billingCycle === 'MONTHLY' ? body.billingCycle : 'MONTHLY';
    const withPackage = Boolean(userTierId || storageTierId);
    // Toggle trial (2026-11-25): bila trial dimatikan, tenant baru Jalur A
    // langsung AKTIF (berbayar) — validasi paket memakai aturan berbayar
    // (wajib ≥1 modul berbayar).
    const trialOn = (await getBillingSettings()).trialEnabled;
    if (withPackage) {
      const validation = await validatePackageSelection({
        userTierId: userTierId || null,
        storageTierId: storageTierId || null,
        moduleKeys: picked,
        isPaid: !trialOn,
      });
      if (!validation.ok) return apiErr(validation.errors.join(' '), 400);
    }

    // Slug tenant: unik di Tenant.companySlug (master). Bila bentrok,
    // tambah suffix acak seperti perilaku lama.
    const baseSlug = slugify(name) || 'kantor';
    let slug = baseSlug;
    for (let i = 0; i < 5; i++) {
      const taken = await masterPrisma.tenant.findUnique({ where: { companySlug: slug } });
      if (!taken) break;
      slug = `${baseSlug}-${randomUUID().slice(0, 6)}`;
    }

    // Bila email owner SUDAH terdaftar sebagai PlatformUser, pakai akun itu
    // sebagai OWNER tenant baru (jangan gagal) — via platformUserId.
    const existingPlatformUser = await masterPrisma.platformUser.findUnique({
      where: { email: adminEmail },
    });

    // Fase 2 Company Management 2.1: profil perusahaan dari wizard
    // diteruskan ke registerCompany -> provisioning (SEEDING) agar
    // Organization mirror lahir dengan profil terisi (termasuk
    // customIndustryName bila industry = 'LAINNYA') — sebelumnya nilai
    // ini hanya masuk wizardProfile JSON dan Organization lahir kosong.
    // Objek yang sama dipakai ulang untuk arsip wizardProfile di bawah.
    const strOrNull = (v: unknown, max = 500): string | null => {
      if (typeof v !== 'string') return null;
      const t = v.trim();
      return t ? t.slice(0, max) : null;
    };
    // Fase 7 tambahan 2: brand + website + medsos (opsional, tapi bila
    // diisi harus valid — 422 dengan pesan jelas, bukan diam-diam null).
    let website: string | null = null;
    let socialLinks: string | null = null;
    try {
      website = normalizeWebsite(
        typeof body?.website === 'string' ? body.website : null,
      );
      socialLinks = socialLinksToJson(normalizeSocialLinks(body?.socialLinks ?? null));
    } catch (e) {
      return apiErr(
        e instanceof Error ? e.message : 'Data perusahaan tidak valid.',
        422,
      );
    }
    const companyProfile = {
      businessType: strOrNull(body?.businessType, 20),
      entityForm: strOrNull(body?.entityForm, 40),
      industry: strOrNull(body?.industry, 60),
      customIndustryName: strOrNull(body?.customIndustryName, 200),
      phone: strOrNull(body?.companyPhone, 30),
      email: strOrNull(body?.companyEmail, 200),
      address: strOrNull(body?.addressRaw, 500),
      country: strOrNull(body?.country, 100),
      province: strOrNull(body?.province, 200),
      city: strOrNull(body?.city, 200),
      district: strOrNull(body?.district, 200),
      village: strOrNull(body?.village, 200),
      postalCode: strOrNull(body?.postalCode, 10),
      latitude: typeof body?.latitude === 'number' ? body.latitude : null,
      longitude: typeof body?.longitude === 'number' ? body.longitude : null,
      // Fase 7 tambahan 2: brand + website + medsos -> Organization
      // tenant via registerCompany -> provisioning (SEEDING).
      brandName: strOrNull(body?.brandName, 200),
      website,
      socialLinks,
    };

    let created: { tenantId: string; tenantCode: string; platformUserId: string };
    try {
      created = await registerCompany({
        companyName: name,
        slug,
        adminName,
        adminEmail,
        adminPassword,
        billingCycle,
        startChoice: trialOn ? 'TRIAL' : 'PAID',
        // Phase 2: wizard Jalur A saat ini BELUM mengirim jenis usaha,
        // jadi nilainya null dan Tenant lahir dengan legalEntityType/
        // businessType NULL (bukan ditebak). Bila body membawa
        // legalEntityType yang valid, nilainya diteruskan. Phase 3
        // menambahkan field jenis usaha ke wizard.
        legalEntityType:
          normalizeLegalEntityType(
            typeof body?.legalEntityType === 'string'
              ? body.legalEntityType
              : null,
          ) ?? undefined,
        // Fase 2: profil wizard -> Organization mirror saat provisioning.
        companyProfile,
        ...(existingPlatformUser ? { platformUserId: existingPlatformUser.id } : {}),
      });
    } catch (e: any) {
      const msg = String(e?.message ?? '');
      if (msg.includes('slug sudah dipakai') || msg.includes('email sudah terdaftar')) {
        return apiErr(msg, 409);
      }
      if (
        msg.startsWith('Nama perusahaan') ||
        msg.startsWith('Nama admin') ||
        msg.startsWith('format email') ||
        msg.startsWith('Password minimal') ||
        msg.startsWith('slug tidak valid')
      ) {
        return apiErr(msg, 422);
      }
      throw e;
    }

    // Subdomain otomatis dari slug tenant (unik per tenant karena slug unik).
    const RESERVED = new Set(['www', 'api', 'admin', 'app', 'mail', 'ftp', 'blog', 'shop', 'woork', 'router', 'karir']);
    let subdomain = slug.replace(/-/g, '') || 'kantor';
    if (RESERVED.has(subdomain)) subdomain = `${subdomain}-kantor`;

    // Trial FREE 14 hari bila trial aktif; bila trial dimatikan, tenant
    // langsung AKTIF dengan akhir periode berjalan (30/365 hari).
    // (registerCompany tidak mengembalikan tanggal-tanggal ini; dihitung
    // ulang di sini hanya untuk ditampilkan di respons.)
    const trialEndsAt = trialOn ? new Date(Date.now() + 14 * 24 * 3600 * 1000) : null;
    const currentPeriodEndsAt = trialOn
      ? null
      : new Date(Date.now() + (billingCycle === 'YEARLY' ? 365 : 30) * 24 * 3600 * 1000);

    // Buatkan subdomain + DNS otomatis (tidak menggagalkan pembuatan kantor bila gagal)
    let dnsOk = false;
    let dnsError: string | undefined;
    try {
      const dns = await ensureOfficeDns(subdomain);
      dnsOk = dns.ok;
      dnsError = dns.error;
    } catch (e: any) {
      dnsError = e.message;
    }

    // Terapkan paket (Bab 8 + 9, fail-closed 2026-11-25): bila Master
    // memilih tier di wizard, paket diterapkan penuh via changePackage
    // (validasi + snapshot harga + sinkronisasi modul eksplisit). Tanpa
    // tier, modul yang dipilih tetap disinkronkan eksplisit — tanpa
    // pilihan, tenant baru TIDAK mendapat modul berbayar sampai paket
    // diatur di Langganan. Kegagalan sync tidak menggagalkan pembuatan
    // kantor (peringatan dikembalikan).
    let packageSyncWarning: string | undefined;
    try {
      if (withPackage) {
        const changed = await changePackage(
          created.tenantId,
          { userTierId, storageTierId, moduleKeys: picked },
          ctx.userId,
        );
        packageSyncWarning = changed.packageSyncWarning;
      } else {
        await syncPackageModulesToTenant(created.tenantId, { moduleKeys: picked });
      }
    } catch (e: any) {
      packageSyncWarning = e?.message ?? String(e);
      console.error('[super/offices] penerapan paket gagal:', packageSyncWarning);
    }

    // Phase 3 (Master Admin / Tenant / Sidebar): simpan profil perusahaan
    // ke TenantRegistration berstatus APPROVED yang tertaut ke tenant baru,
    // agar tab Detail Tenant bisa menampilkannya (kolom yang sudah ada:
    // legalEntityType, businessField, picName, picPosition, picEmail,
    // picPhone, companyPhone, companyAddress, city, nib + paket). Hanya
    // bila pemanggil mengirim profil (wizard 3-tab selalu mengirim;
    // pemanggil lama tanpa profil dilewati). TIDAK menggagalkan pembuatan
    // kantor bila gagal — dilaporkan sebagai profileWarning.
    // Field yang tidak punya kolom khusus (businessType/entityForm,
    // wilayah detail, koordinat, pajak, logo, pilihan dokumen) diarsipkan
    // sebagai JSON namespaced `wizardPhase3` di selfAssessmentJson. Baris
    // ini APPROVED sehingga tidak pernah masuk alur review verifikasi yang
    // mem-parsing selfAssessment sebagai jawaban assessment; halaman
    // detail pendaftaran hanya membaca field yang dikenalnya.
    let registrationId: string | null = null;
    let profileWarning: string | undefined;
    const profileLegalEntity = normalizeLegalEntityType(
      typeof body?.legalEntityType === 'string' ? body.legalEntityType : null,
    );
    const hasProfile =
      profileLegalEntity !== null &&
      typeof body?.picPosition === 'string' &&
      typeof body?.picPhone === 'string';
    if (hasProfile) {
      try {
        const str = (v: unknown, max = 500): string | null => {
          if (typeof v !== 'string') return null;
          const t = v.trim();
          return t ? t.slice(0, max) : null;
        };
        const digits = (v: unknown, max: number): string | null => {
          if (typeof v !== 'string') return null;
          const d = v.replace(/[^0-9]/g, '').slice(0, max);
          return d || null;
        };
        const rawTax =
          body?.tax && typeof body.tax === 'object' ? body.tax : null;
        const wizardProfile = {
          // Fase 2: field profil dipakai ulang dari companyProfile yang
          // sama dengan yang dikirim ke provisioning (satu sumber).
          ...companyProfile,
          industryLabel: str(body?.businessField, 200),
          addressRaw: companyProfile.address,
          companyEmail: companyProfile.email,
          tax: rawTax
            ? {
                npwp15: digits(rawTax.npwp15, 15),
                npwp16: digits(rawTax.npwp16, 16),
                taxDate: str(rawTax.taxDate, 10),
                taxpayerName: str(rawTax.taxpayerName, 200),
                isTaxpayer: rawTax.isTaxpayer === true,
                // Fase 2 (Q1): taxIdNumber tidak lagi diarsipkan — npwp16
                // adalah satu-satunya nomor 16 digit.
              }
            : null,
          // Logo HANYA metadata: file fisik tidak diunggah saat create
          // (POST /api/admin/office/branding memakai sesi kantor legacy,
          // bukan super-admin). Admin tenant mengunggahnya via /perusahaan
          // setelah provisioning selesai.
          logo:
            body?.logoMeta && typeof body.logoMeta === 'object'
              ? {
                  fileName: str(body.logoMeta.fileName, 120),
                  size:
                    typeof body.logoMeta.size === 'number'
                      ? body.logoMeta.size
                      : null,
                  mimeType: str(body.logoMeta.mimeType, 100),
                }
              : null,
          // Arsip pilihan dokumen wizard. Kebenaran file fisik ada di
          // TenantRegistrationDocument (diisi endpoint upload tahap 2);
          // entri di sini ditandai uploaded:true + documentId oleh endpoint
          // itu bila berhasil.
          wizardDocuments: Array.isArray(body?.pendingDocuments)
            ? body.pendingDocuments
                .filter(
                  (d: any) =>
                    d &&
                    typeof d.docType === 'string' &&
                    typeof d.fileName === 'string' &&
                    typeof d.fileSize === 'number',
                )
                .slice(0, 30)
                .map((d: any) => ({
                  docType: String(d.docType).slice(0, 60),
                  label: typeof d.label === 'string' ? d.label.slice(0, 100) : null,
                  fileName: String(d.fileName).slice(0, 120),
                  mimeType: typeof d.mimeType === 'string' ? d.mimeType.slice(0, 100) : null,
                  fileSize: d.fileSize,
                  uploaded: false,
                  documentId: null,
                }))
            : [],
        };
        const reg = await masterPrisma.tenantRegistration.create({
          data: {
            companyName: name,
            legalEntityType: profileLegalEntity,
            businessField:
              String(body?.businessField || '').trim() ||
              String(body?.industry || '') ||
              '—',
            companyAddress:
              String(body?.companyAddress || '').trim() ||
              String(body?.city || '').trim() ||
              '-',
            city: String(body?.city || '').trim() || '-',
            companyPhone: String(body?.companyPhone || '').trim() || '-',
            picName: adminName,
            picPosition: String(body.picPosition).trim(),
            picEmail: adminEmail,
            picPhone: String(body.picPhone).trim(),
            nib:
              typeof body?.nib === 'string' && body.nib.trim()
                ? body.nib.trim()
                : null,
            // Fase 7 tambahan 2: kolom khusus (selain arsip JSON
            // wizardPhase3 di selfAssessmentJson) — konsisten dengan
            // baris Jalur B.
            brandName: companyProfile.brandName,
            website: companyProfile.website,
            socialLinksJson: companyProfile.socialLinks,
            userTierId: userTierId || null,
            storageTierId: storageTierId || null,
            moduleKeys: picked,
            billingCycle,
            startChoice: trialOn ? 'TRIAL' : 'PAID',
            packageSnapshotJson: JSON.stringify({
              userTierId: userTierId || null,
              storageTierId: storageTierId || null,
              moduleKeys: picked,
              billingCycle,
              source: 'wizard-phase3',
            }),
            selfAssessmentJson: JSON.stringify({ wizardPhase3: wizardProfile }),
            npwpStatus: 'HAS_NPWP',
            status: 'APPROVED',
            statusToken: hashToken(randomUUID()), // K-12: hash, bukan plaintext
            decidedByUserId: ctx.userId,
            decidedAt: new Date(),
            tenantId: created.tenantId,
          },
        });
        registrationId = reg.id;
      } catch (e: any) {
        profileWarning = e?.message ?? String(e);
        console.error('[super/offices] simpan profil pendaftaran gagal:', profileWarning);
      }
    }

    return apiOk(
      {
        id: created.tenantId,
        tenantCode: created.tenantCode,
        name,
        slug,
        subdomain,
        siteUrl: `https://${subdomain}.${OFFICE_DOMAIN}`,
        dnsOk,
        dnsError,
        packageSyncWarning,
        registrationId,
        profileWarning,
        subscription: {
          plan: 'FREE',
          status: 'ACTIVE',
          billingCycle,
          userQuota: 10,
          trialEndsAt,
          currentPeriodEndsAt,
        },
        // PENYIMPANGAN: tidak ada invoice untuk trial FREE.
        invoice: null,
      },
      201
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat kantor.', 500);
  }
}
