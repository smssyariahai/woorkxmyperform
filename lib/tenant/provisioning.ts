// Tenant provisioning engine — creates a real, isolated PostgreSQL
// database per tenant (woork_t_<8 hex>), runs the tenant migrations,
// seeds it, verifies it, and activates the tenant in the master DB.
//
// State machine (ProvisioningJob.step): CREATING_DB -> MIGRATING ->
// SEEDING -> VERIFYING -> LINKING_DOCS (Fase 7, hanya Jalur B) -> DONE.
// A failure marks the job FAILED and the tenant databaseStatus FAILED,
// and is recorded in the audit log. Fase 7: kegagalan juga memberi
// notifikasi in-app ke Administrator Pusat (alasan + tautan retry);
// keberhasilan memberi notifikasi ke OWNER tenant baru.
// COMPENSATION: a failed run NEVER drops the database or role
// automatically — the error message records what was already created so a
// retry can resume from the failed step.
//
// SECURITY: the tenant DB role password is generated here, stored only
// AES-256-GCM encrypted in the registry, and is NEVER logged. The admin
// password is stored only as a bcrypt hash (in PlatformUser, and in the
// job inputJson as a hash so a retry can finish seeding).
import { randomUUID } from 'node:crypto';
import type { ProvisioningJob, Tenant } from '@prisma/master-client';
import { masterPrisma } from './master';
import { generateTenantCode, validateTenantCode } from './tenant-code';
import { decryptSecret, encryptSecret } from './crypto';
import {
  adminConnectionString,
  adminConnectionStringForDb,
  adminDbUser,
  disconnectTenantClient,
  generateDbPassword,
  getTenantClient,
  latestTenantMigrationVersion,
  runPsql,
  runTenantMigrateDeploy,
  tenantConnectionString,
} from './tenant-db';
import {
  applyCompanyProfileSeed,
  expectedPermissionCount,
  seedTenantDb,
  seedTenantMirrors,
  type CompanyProfileSeed,
} from './seed-tenant';
import { invalidateTenantClient } from './resolver';
import { hashPassword } from '../password';
import {
  deriveBusinessType,
  normalizeLegalEntityType,
} from './legal-entity';
import { slugify } from '../utils';
import {
  deriveProvisioningIdempotencyKey,
  normalizeIdempotencyKey,
} from './provisioning-idempotency';
import { linkRegistrationDocumentsToTenant } from './registration-documents-link';
import {
  notifyProvisioningFailedMaster,
  notifyProvisioningSucceeded,
} from './provisioning-notifications';

export interface ProvisionInput {
  companyName: string;
  slug: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  /** Opsional — bentuk badan usaha (24 kode Fase 2, Q8). Bila tidak
   *  diberikan, Tenant lahir dengan legalEntityType/businessType NULL. */
  legalEntityType?: string;
  /**
   * Fase 7: kunci idempotency permintaan buat tenant. Dikirim client
   * (satu kunci per pengisian form) atau diturunkan dari slug + email
   * admin bila tidak dikirim. Submit kedua dengan kunci yang sama
   * mengembalikan job/tenant yang sudah ada (bukan membuat DB kedua).
   */
  idempotencyKey?: string;
  /**
   * Fase 7: id pendaftaran Jalur B (TenantRegistration) asal tenant ini.
   * Bila ada, langkah LINKING_DOCS menyalin + menghubungkan dokumen
   * pendaftaran ke CompanyDocument tenant baru. Jalur A: undefined.
   */
  registrationId?: string;
  /**
   * Opsional — profil perusahaan dari wizard (Fase 2 Company Management
   * 2.1): ditulis ke Organization mirror saat SEEDING (termasuk
   * customIndustryName bila industry = 'LAINNYA'). Tanpa ini, profil
   * hanya ada di wizardProfile JSON dan Organization lahir kosong.
   */
  companyProfile?: CompanyProfileSeed;
}

export interface ProvisionResult {
  tenantId: string;
  tenantCode: string;
  databaseName: string;
  status: string;
  jobId: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const TRIAL_DAYS = 14;
// 121 tenant models + the Prisma migrations table.
export const EXPECTED_TABLE_COUNT = 168; // Fase 5a: 122 + 6 model Residence; Website Builder 2.0 Fase 1: + 8 model Website; Fase 1 rutinitas harian: + 1 model AgentWorkstationAssignment; Fase 2 rutinitas harian: + 3 model (AgentWorkSchedule, AgentActivityState, AgentActivityLog); Fase 4 Company Management 2.1: + 1 model DocumentProcessingJob; Fase 5 Company Management 2.1: + 1 model CompanyDocumentReview; Fase 1 Inbox milestone B: + 1 model ConversationTag; Fase 2 Inbox: + 2 model (SavedView, InboxSettings); Fase 2 CRM: + 2 model (CustomerAttachment, RecordFavorite); Fase 3 CRM: + 5 model (Company, CustomerCustomFieldDef, CustomerCustomValue, CustomerImportBatch, CustomerMergeLog); Fase 4 gabungan: + 5 model (ConversationStatusEvent, CsatSurvey, CrmStageEvent, CrmAutomationRule, CrmAutomationLog); Inbox Fase 5 widget website: + 3 model (WebsiteWidgetSettings, WebsiteVisitorSession, WebsiteWidgetAbuseLog); CRM Fase 5 API+webhook: + 5 model (CrmApiKey, CrmApiAccessLog, CrmApiIdempotency, CrmWebhookSubscription, CrmWebhookDelivery)
const REQUIRED_TABLES = ['Role', 'Membership', 'Permission', 'Channel', 'LeadStage', 'DealStage', 'Subscription', 'Organization', 'User'];

function log(code: string, message: string): void {
  console.log(`[provisioning ${code}] ${message}`);
}

async function auditLog(action: string, tenantId: string | null, metadata: Record<string, unknown>): Promise<void> {
  await masterPrisma.platformAuditLog.create({
    data: { action, tenantId, metadata: JSON.stringify(metadata) },
  });
}

async function setJobStep(jobId: string, step: string, status?: string): Promise<void> {
  await masterPrisma.provisioningJob.update({
    where: { id: jobId },
    data: { step, ...(status ? { status } : {}) },
  });
}

// ---------------------------------------------------------------------------
// Validation + tenant/job record creation
// ---------------------------------------------------------------------------

/** Validate input and check uniqueness in the master DB. Throws on any
 *  problem — before anything is created. Returns the normalised slug. */
export async function validateProvisionInput(input: ProvisionInput): Promise<{ slug: string }> {
  const companyName = input.companyName.trim();
  if (companyName.length < 2) throw new Error('companyName minimal 2 karakter');
  const slug = slugify(input.slug || input.companyName);
  if (!SLUG_RE.test(slug) || slug.length < 2) {
    throw new Error(`slug tidak valid: "${input.slug}"`);
  }
  if (!input.adminName.trim()) throw new Error('adminName wajib diisi');
  const adminEmail = input.adminEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(adminEmail)) throw new Error(`adminEmail tidak valid: "${input.adminEmail}"`);
  if (input.adminPassword.length < 8) throw new Error('adminPassword minimal 8 karakter');
  const slugTaken = await masterPrisma.tenant.findUnique({ where: { companySlug: slug } });
  if (slugTaken) throw new Error(`slug sudah dipakai: "${slug}"`);
  const emailTaken = await masterPrisma.platformUser.findUnique({ where: { email: adminEmail } });
  if (emailTaken) throw new Error(`adminEmail sudah terdaftar: "${adminEmail}"`);
  return { slug };
}

export interface TenantRecord {
  tenant: Tenant;
  job: ProvisioningJob;
  adminPasswordHash: string;
  /** true bila kunci idempotency sudah ada — record dikembalikan, bukan
   *  dibuat baru. Pemanggil TIDAK boleh menjalankan ulang provisioning
   *  untuk record ini (percobaan pertama masih berjalan / sudah selesai).
   *  Ulangi eksplisit lewat retryProvisioning bila job FAILED. */
  existing: boolean;
}

/** Create the Tenant + ProvisioningJob + audit row in the master DB.
 *  The admin password is hashed here; the hash (never the plaintext) is
 *  stored in the job inputJson so a later retry can finish seeding.
 *
 *  Fase 7 — IDEMPOTENCY: kunci diperiksa SEBELUM validasi keunikan.
 *  Bila job dengan kunci itu sudah ada, record yang sama dikembalikan
 *  (existing: true). Balapan dua submit bersamaan ditangkap unique
 *  constraint (P2002) lalu dibaca ulang — tenant kedua tidak pernah
 *  dibuat. Tenant + job dibuat dalam SATU transaksi supaya kegagalan
 *  job (P2002 kunci) tidak meninggalkan tenant yatim. */
export async function createTenantRecord(input: ProvisionInput): Promise<TenantRecord> {
  // Kunci: dari client, atau diturunkan dari slug + email admin.
  const rawKey = input.idempotencyKey
    ? normalizeIdempotencyKey(input.idempotencyKey)
    : null;
  const keySlug = slugify(input.slug || input.companyName);
  const key =
    rawKey ??
    deriveProvisioningIdempotencyKey(
      keySlug,
      input.adminEmail.trim().toLowerCase(),
    );
  const existingJob = await masterPrisma.provisioningJob.findUnique({
    where: { idempotencyKey: key },
    include: { tenant: true },
  });
  if (existingJob) {
    let adminPasswordHash = '';
    try {
      adminPasswordHash =
        (JSON.parse(existingJob.inputJson) as { adminPasswordHash?: string })
          .adminPasswordHash ?? '';
    } catch {
      adminPasswordHash = '';
    }
    if (!adminPasswordHash) {
      adminPasswordHash = await hashPassword(input.adminPassword);
    }
    log(
      existingJob.tenant.tenantCode,
      `idempotency: kunci sudah ada — kembalikan job ${existingJob.id} (status ${existingJob.status})`,
    );
    return {
      tenant: existingJob.tenant,
      job: existingJob,
      adminPasswordHash,
      existing: true,
    };
  }

  const { slug } = await validateProvisionInput(input);
  const adminEmail = input.adminEmail.trim().toLowerCase();
  const adminPasswordHash = await hashPassword(input.adminPassword);

  let tenantCode = generateTenantCode();
  for (let i = 0; i < 3; i++) {
    const clash = await masterPrisma.tenant.findUnique({ where: { tenantCode } });
    if (!clash) break;
    tenantCode = generateTenantCode();
  }

  try {
    const created = await masterPrisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          tenantCode,
          companyName: input.companyName.trim(),
          companySlug: slug,
          databaseName: tenantCode,
          databaseHost: 'localhost',
          databasePort: 5432,
          databaseStatus: 'PROVISIONING',
          tenantStatus: 'PENDING_PROVISIONING',
          // Phase 2: salin jenis usaha bila pemanggil membawanya.
          legalEntityType: normalizeLegalEntityType(input.legalEntityType),
          businessType: deriveBusinessType(
            normalizeLegalEntityType(input.legalEntityType),
          ),
        },
      });
      const job = await tx.provisioningJob.create({
        data: {
          tenantId: tenant.id,
          status: 'PENDING',
          step: '',
          attempts: 0,
          idempotencyKey: key,
          inputJson: JSON.stringify({
            companyName: tenant.companyName,
            slug,
            adminName: input.adminName.trim(),
            adminEmail,
            adminPasswordHash,
            // Fase 2: profil wizard ikut tersimpan agar retryProvisioning
            // bisa menulisnya kembali ke Organization (lihat SEEDING).
            companyProfile: input.companyProfile ?? null,
            // Fase 7: id pendaftaran Jalur B agar retry bisa mengulang
            // langkah LINKING_DOCS.
            registrationId: input.registrationId ?? null,
          }),
        },
      });
      await tx.platformAuditLog.create({
        data: {
          action: 'TENANT_PROVISION_STARTED',
          tenantId: tenant.id,
          metadata: JSON.stringify({
            companyName: tenant.companyName,
            companySlug: slug,
            tenantCode,
          }),
        },
      });
      return { tenant, job };
    });
    return { ...created, adminPasswordHash, existing: false };
  } catch (e: any) {
    // Backstop balapan: dua submit bersamaan dengan kunci yang sama —
    // satunya menang insert, satunya kena P2002 (slug / email / kunci).
    // Baca ulang job berdasarkan kunci dan kembalikan record yang ada.
    if (e?.code === 'P2002') {
      const raced = await masterPrisma.provisioningJob.findUnique({
        where: { idempotencyKey: key },
        include: { tenant: true },
      });
      if (raced) {
        let racedHash = '';
        try {
          racedHash =
            (JSON.parse(raced.inputJson) as { adminPasswordHash?: string })
              .adminPasswordHash ?? '';
        } catch {
          racedHash = '';
        }
        return {
          tenant: raced.tenant,
          job: raced,
          adminPasswordHash: racedHash || adminPasswordHash,
          existing: true,
        };
      }
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Provisioning steps (shared by provisionTenant and retryProvisioning)
// ---------------------------------------------------------------------------

interface StepContext {
  adminEmail: string;
  adminName: string;
  adminPasswordHash?: string;
  /** Profil perusahaan wizard (Fase 2) — ditulis ke Organization di SEEDING. */
  companyProfile?: CompanyProfileSeed;
  /** Fase 7: id pendaftaran Jalur B — langkah LINKING_DOCS menyalin +
   *  menghubungkan dokumen pendaftaran ke CompanyDocument. Undefined =
   *  Jalur A (langkah dilewati). */
  registrationId?: string;
}

export async function runProvisioningSteps(
  tenant: Tenant,
  job: ProvisioningJob,
  ctx: StepContext,
): Promise<ProvisionResult> {
  const code = tenant.tenantCode;
  if (!validateTenantCode(code)) throw new Error(`tenantCode tidak valid: ${code}`);
  log(code, `mulai provisioning untuk "${tenant.companyName}" (tenant ${tenant.id})`);
  let dbPassword = '';
  let tenantUrl = '';
  // Fase 7: jumlah dokumen pendaftaran yang berhasil dihubungkan
  // (dipakai notifikasi sukses ke OWNER di DONE).
  let linkedDocuments = 0;

  try {
    // --- Step CREATING_DB -------------------------------------------------
    await setJobStep(job.id, 'CREATING_DB', 'RUNNING');
    log(code, 'CREATING_DB: memeriksa database & role');
    const adminConn = adminConnectionString();
    const owner = adminDbUser();
    const dbExists = (await runPsql(adminConn, `SELECT count(*) FROM pg_database WHERE datname = '${code}'`)) === '1';
    if (!dbExists) {
      await runPsql(adminConn, `CREATE DATABASE "${code}" OWNER "${owner}"`);
      log(code, 'CREATING_DB: database dibuat');
    } else {
      log(code, 'CREATING_DB: database sudah ada, dilewati');
    }

    const registry = await masterPrisma.tenantDatabaseRegistry.findUnique({ where: { tenantId: tenant.id } });
    if (registry?.secretReference) {
      dbPassword = decryptSecret(registry.secretReference);
    } else {
      dbPassword = generateDbPassword();
    }
    const roleExists = (await runPsql(adminConn, `SELECT count(*) FROM pg_roles WHERE rolname = '${code}'`)) === '1';
    if (!roleExists) {
      await runPsql(adminConn, `CREATE ROLE "${code}" LOGIN PASSWORD '${dbPassword}'`);
      log(code, 'CREATING_DB: role database dibuat');
    } else if (!registry?.secretReference) {
      // Role exists but we hold no password for it (a previous attempt
      // died between CREATE ROLE and the registry write) — reset it so
      // the stored password is the real one.
      await runPsql(adminConn, `ALTER ROLE "${code}" WITH PASSWORD '${dbPassword}'`);
      log(code, 'CREATING_DB: password role di-reset (role sudah ada)');
    } else {
      log(code, 'CREATING_DB: role sudah ada, dipakai kembali');
    }
    await runPsql(adminConn, `GRANT CONNECT ON DATABASE "${code}" TO "${code}"`);
    await runPsql(
      adminConnectionStringForDb(code),
      `GRANT USAGE, CREATE ON SCHEMA public TO "${code}"`,
    );
    // B-13: extension pg_trgm hanya bisa dibuat pemilik DB (admin);
    // migrasi tenant memakainya untuk index pencarian inbox.
    await runPsql(
      adminConnectionStringForDb(code),
      'CREATE EXTENSION IF NOT EXISTS pg_trgm',
    );
    await masterPrisma.tenantDatabaseRegistry.upsert({
      where: { tenantId: tenant.id },
      update: {
        databaseName: code,
        databaseHost: 'localhost',
        databasePort: 5432,
        databaseUserReference: code,
        secretReference: encryptSecret(dbPassword),
        databaseVersion: 'PostgreSQL 16',
        connectionStatus: 'PROVISIONING',
      },
      create: {
        tenantId: tenant.id,
        databaseName: code,
        databaseHost: 'localhost',
        databasePort: 5432,
        databaseUserReference: code,
        secretReference: encryptSecret(dbPassword),
        databaseVersion: 'PostgreSQL 16',
        migrationVersion: '',
        connectionStatus: 'PROVISIONING',
      },
    });
    tenantUrl = tenantConnectionString(code, dbPassword);

    // --- Step MIGRATING ---------------------------------------------------
    await setJobStep(job.id, 'MIGRATING');
    log(code, 'MIGRATING: menjalankan prisma migrate deploy (tenant schema)');
    await runTenantMigrateDeploy(tenantUrl);
    const migrationVersion = latestTenantMigrationVersion();
    await masterPrisma.tenantDatabaseRegistry.update({
      where: { tenantId: tenant.id },
      data: { migrationVersion },
    });
    log(code, `MIGRATING: selesai (versi ${migrationVersion})`);
    // Backup otomatis (backup-db.sh) menjalankan pg_dump sebagai `woo`
    // (pemilik database) — tetapi tabel dibuat migrate deploy sebagai role
    // tenant, jadi `woo` tidak punya hak baca dan pg_dump gagal
    // ("permission denied for table _prisma_migrations", terbukti 2026-11-23).
    // Beri `woo` SELECT atas tabel + sequence yang ada DAN yang dibuat
    // migrasi berikutnya (default privileges), dijalankan sebagai role
    // tenant (pemilik tabel). Tanpa ini backup tenant 10-menit tidak jalan.
    const backupReader = adminDbUser();
    await runPsql(tenantUrl, `GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${backupReader}"`);
    await runPsql(tenantUrl, `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO "${backupReader}"`);
    await runPsql(tenantUrl, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "${backupReader}"`);
    await runPsql(tenantUrl, `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO "${backupReader}"`);
    log(code, 'MIGRATING: hak baca backup untuk woo diberikan');
    // Fase 3 CRM: indeks unik parsial telepon/email ternormalisasi.
    // Tenant baru kosong -> selalu bersih; tenant lama lewat apply
    // script bersyarat (scripts/apply-crm-fase3-migration.ts).
    await runPsql(tenantUrl, `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_org_phoneNormalized_unique" ON "Customer"("organizationId","phoneNormalized") WHERE "phoneNormalized" IS NOT NULL`);
    await runPsql(tenantUrl, `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_org_emailNormalized_unique" ON "Customer"("organizationId","emailNormalized") WHERE "emailNormalized" IS NOT NULL`);

    // --- Step SEEDING -----------------------------------------------------
    await setJobStep(job.id, 'SEEDING');
    log(code, 'SEEDING: seed role/permission/stage/channel + admin');
    const client = getTenantClient(tenantUrl);
    const seedCounts = await seedTenantDb(client, tenant.id);
    const ownerRole = await client.role.findUniqueOrThrow({
      where: { organizationId_name: { organizationId: tenant.id, name: 'OWNER' } },
    });
    // §10 (Fase 9): cermin Subscription WAJIB mengikuti status master —
    // bukan selalu trial 14 hari. Master adalah sumber kebenaran billing:
    // Jalur B PAID sudah dikoreksi transaksi approve (lifecycleStatus
    // MENUNGGAK — bayar-dulu 2026-12-03 — trialEndsAt NULL) dan Jalur A
    // PAID lahir AKTIF dari registerCompany; SEEDING jalan jauh setelah
    // keduanya, jadi bacaan ini sudah final. Bila master masih TRIAL
    // (atau belum ada — jalur provisionTenant/migrasi tanpa Subscription
    // master), cermin tetap trial +14d seperti sebelumnya. `plan` sengaja
    // tetap 'FREE' (kosmetik/legacy; getTrialStatus hanya membaca plan +
    // trialEndsAt, dan trialEndsAt NULL saja sudah membuat tenant
    // berbayar lolos sebagai bukan trial). Skema cermin TIDAK punya
    // lifecycleStatus / currentPeriodEndsAt — hanya trialEndsAt yang bisa
    // dicerminkan. Status PENDING_PAYMENT di cermin ditulis terpisah oleh
    // syncPackageModulesToTenant saat approve (bukan SEEDING).
    const masterSubForMirror = await masterPrisma.subscription.findUnique({
      where: { tenantId: tenant.id },
      select: { lifecycleStatus: true, trialEndsAt: true },
    });
    const mirrorIsPaid =
      !!masterSubForMirror &&
      masterSubForMirror.lifecycleStatus !== 'TRIAL';
    const trialEndsAt = mirrorIsPaid
      ? null
      : new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
    await client.subscription.upsert({
      where: { organizationId: tenant.id },
      // Retry provisioning PAID yang cerminnya sempat lahir salah (kode
      // lama) ikut dikoreksi di sini; TRIAL tidak disentuh (update: {}),
      // supaya retry tidak menggeser masa trial yang sudah berjalan.
      update: mirrorIsPaid ? { trialEndsAt: null } : {},
      create: {
        organizationId: tenant.id,
        plan: 'FREE',
        status: 'ACTIVE',
        trialEndsAt,
        billingCycle: 'MONTHLY',
        userQuota: 10,
      },
    });
    // Admin OAuth tidak punya password: passwordHash boleh null
    // (PlatformUser.passwordHash nullable di master). Alur login
    // password tetap menolak akun tanpa hash di sisi auth.
    const platformUser = await masterPrisma.platformUser.upsert({
      where: { email: ctx.adminEmail },
      update: {},
      create: {
        id: randomUUID(),
        email: ctx.adminEmail,
        name: ctx.adminName,
        passwordHash: ctx.adminPasswordHash ?? null,
        status: 'ACTIVE',
      },
    });
    // Mirror Organization + User admin ke tenant DB (Lapisan E).
    await seedTenantMirrors(client, tenant, platformUser);
    // Fase 2 Company Management 2.1: tulis profil perusahaan wizard ke
    // Organization mirror (termasuk customIndustryName bila LAINNYA) —
    // sebelumnya nilai ini hanya ada di wizardProfile JSON dan Organization
    // lahir kosong.
    if (ctx.companyProfile) {
      await applyCompanyProfileSeed(client, tenant.id, ctx.companyProfile);
    }
    const ownerMembership = await client.membership.upsert({
      where: { userId_organizationId: { userId: platformUser.id, organizationId: tenant.id } },
      update: {},
      create: {
        userId: platformUser.id,
        organizationId: tenant.id,
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    // Bab 8 Fase 7: modul sensitif default NONE — OWNER tenant baru WAJIB
    // punya baris WRITE 'setting' sejak lahir, kalau tidak ia terkunci dari
    // fungsi adminnya sendiri (manajemen pengguna/role, yang permission-nya
    // digerbang modul 'setting'). Koperasi TIDAK diberi otomatis (R3 desain:
    // butuh pengaktifan eksplisit bahkan untuk OWNER). 'pusat' Master-only.
    await client.userModuleAccess.upsert({
      where: { membershipId_moduleKey: { membershipId: ownerMembership.id, moduleKey: 'setting' } },
      update: { allowed: true, access: 'WRITE' },
      create: { membershipId: ownerMembership.id, moduleKey: 'setting', allowed: true, access: 'WRITE' },
    });
    const masterSub = await masterPrisma.subscription.upsert({
      where: { tenantId: tenant.id },
      update: {},
      create: {
        tenantId: tenant.id,
        plan: 'FREE',
        status: 'ACTIVE',
        trialEndsAt,
        billingCycle: 'MONTHLY',
        userQuota: 10,
      },
    });
    await masterPrisma.tenantMembership.upsert({
      where: { userId_tenantId: { userId: platformUser.id, tenantId: tenant.id } },
      update: {},
      create: {
        userId: platformUser.id,
        tenantId: tenant.id,
        roleReference: 'OWNER',
        membershipStatus: 'ACTIVE',
      },
    });
    await masterPrisma.tenant.update({
      where: { id: tenant.id },
      data: { subscriptionId: masterSub.id },
    });
    log(code, `SEEDING: selesai ${JSON.stringify(seedCounts)}`);

    // --- Step VERIFYING ---------------------------------------------------
    await setJobStep(job.id, 'VERIFYING');
    log(code, 'VERIFYING: memeriksa tabel, seed, dan isolasi awal');
    const tables = await client.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    const tableNames = new Set(tables.map((t) => t.table_name));
    if (tableNames.size !== EXPECTED_TABLE_COUNT) {
      throw new Error(`verifikasi gagal: diharapkan ${EXPECTED_TABLE_COUNT} tabel, ditemukan ${tableNames.size}`);
    }
    const missing = REQUIRED_TABLES.filter((t) => !tableNames.has(t));
    if (missing.length) {
      throw new Error(`verifikasi gagal: tabel wajib hilang: ${missing.join(', ')}`);
    }
    const [roleCount, permCount, leadCount, dealCount, channelCount, adminMemberCount] = await Promise.all([
      client.role.count({ where: { organizationId: tenant.id } }),
      client.permission.count(),
      client.leadStage.count({ where: { organizationId: tenant.id } }),
      client.dealStage.count({ where: { organizationId: tenant.id } }),
      client.channel.count({ where: { organizationId: tenant.id } }),
      client.membership.count({ where: { organizationId: tenant.id, userId: platformUser.id } }),
    ]);
    if (roleCount !== 5) throw new Error(`verifikasi gagal: role ${roleCount}, diharapkan 5`);
    if (permCount !== expectedPermissionCount()) {
      throw new Error(`verifikasi gagal: permission ${permCount}, diharapkan ${expectedPermissionCount()}`);
    }
    if (leadCount !== 7 || dealCount !== 5 || channelCount !== 4) {
      throw new Error(`verifikasi gagal: lead ${leadCount}/7, deal ${dealCount}/5, channel ${channelCount}/4`);
    }
    if (adminMemberCount !== 1) throw new Error('verifikasi gagal: membership admin tidak ditemukan');
    const [mirrorOrgCount, mirrorUserCount] = await Promise.all([
      client.organization.count({ where: { id: tenant.id } }),
      client.user.count({ where: { id: platformUser.id } }),
    ]);
    if (mirrorOrgCount !== 1) throw new Error('verifikasi gagal: baris mirror Organization tidak ditemukan');
    if (mirrorUserCount !== 1) throw new Error('verifikasi gagal: baris mirror User admin tidak ditemukan');
    const [customerCount, conversationCount, invoiceCount] = await Promise.all([
      client.customer.count(),
      client.conversation.count(),
      client.invoice.count(),
    ]);
    if (customerCount !== 0 || conversationCount !== 0 || invoiceCount !== 0) {
      throw new Error(`verifikasi gagal: tenant DB baru tidak kosong (customer ${customerCount}, conversation ${conversationCount}, invoice ${invoiceCount})`);
    }
    const now = new Date();
    await masterPrisma.tenantDatabaseRegistry.update({
      where: { tenantId: tenant.id },
      data: { connectionStatus: 'HEALTHY', lastHealthCheck: now, provisionedAt: now },
    });
    log(code, `VERIFYING: OK (${tableNames.size} tabel, seed lengkap, data operasional kosong)`);

    // --- Step LINKING_DOCS (Fase 7) --------------------------------------
    // Hanya bila provisioning membawa registrationId (Jalur B): salin +
    // hubungkan dokumen pendaftaran ke CompanyDocument tenant baru
    // (idempotent — retry tidak menduplikasi, lihat
    // lib/tenant/registration-documents-link.ts). Jalur A (tanpa
    // registrasi) melewati langkah ini. File pendaftaran yang hilang
    // di disk menggagalkan job dengan pesan jelas (bukan diam-diam).
    if (ctx.registrationId) {
      await setJobStep(job.id, 'LINKING_DOCS');
      log(code, 'LINKING_DOCS: menghubungkan dokumen pendaftaran');
      const linkResult = await linkRegistrationDocumentsToTenant(client, {
        tenantId: tenant.id,
        registrationId: ctx.registrationId,
        uploadedById: platformUser.id,
      });
      linkedDocuments = linkResult.linked + linkResult.skipped;
      log(code, `LINKING_DOCS: ${linkResult.linked} dihubungkan, ${linkResult.skipped} sudah ada`);
    }

    // --- Step DONE --------------------------------------------------------
    await setJobStep(job.id, 'DONE', 'SUCCEEDED');
    await masterPrisma.provisioningJob.update({
      where: { id: job.id },
      data: { finishedAt: new Date() },
    });
    await masterPrisma.tenant.update({
      where: { id: tenant.id },
      data: { tenantStatus: 'ACTIVE', databaseStatus: 'ACTIVE' },
    });
    // Cache resolver bisa saja sudah mencatat status PENDING_PROVISIONING
    // (mis. sync paket saat approve me-resolve selagi provisioning jalan) —
    // tanpa invalidasi di sini, OWNER tenant baru terus ditolak "belum
    // aktif" walau master sudah ACTIVE (terbukti E2E 2026-11-25: B2 +
    // Jalur A). Gagal invalidasi tidak boleh menggagalkan provisioning
    // yang sudah selesai.
    try {
      await invalidateTenantClient(code);
    } catch (e) {
      console.error('[provisioning] invalidasi cache tenant gagal:', e);
    }
    await auditLog('TENANT_PROVISION_SUCCEEDED', tenant.id, { tenantCode: code, databaseName: code });
    // Fase 7: notifikasi in-app ke OWNER (best-effort — tidak pernah
    // menggagalkan provisioning yang sudah selesai).
    await notifyProvisioningSucceeded(client, {
      tenantId: tenant.id,
      companyName: tenant.companyName,
      ownerUserId: platformUser.id,
      linkedDocuments,
    });
    log(code, 'DONE: tenant ACTIVE');
    return { tenantId: tenant.id, tenantCode: code, databaseName: code, status: 'ACTIVE', jobId: job.id };
  } catch (e: any) {
    const message = String(e?.message ?? e).slice(0, 2000);
    const step = (await masterPrisma.provisioningJob.findUnique({ where: { id: job.id }, select: { step: true } }))?.step ?? '';
    await masterPrisma.provisioningJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', step, errorMessage: message, attempts: { increment: 1 }, finishedAt: new Date() },
    });
    await masterPrisma.tenant.update({
      where: { id: tenant.id },
      data: { databaseStatus: 'FAILED' },
    });
    await auditLog('TENANT_PROVISION_FAILED', tenant.id, {
      tenantCode: code,
      step,
      error: message,
      createdSoFar: 'database/role yang sudah dibuat TIDAK di-drop otomatis — lihat errorMessage job untuk melanjutkan retry',
    });
    // Fase 7: notifikasi in-app ke Administrator Pusat (best-effort).
    await notifyProvisioningFailedMaster({
      tenantId: tenant.id,
      tenantCode: code,
      companyName: tenant.companyName,
      step,
      error: message,
    });
    log(code, `FAILED pada step ${step}: ${message}`);
    throw e;
  } finally {
    await disconnectTenantClient(code);
  }
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/** Full provisioning run: validate -> create tenant/job -> run steps.
 *  Bila kunci idempotency sudah ada (existing: true), job/tenant yang
 *  sudah ada dikembalikan TANPA menjalankan ulang langkah-langkahnya —
 *  percobaan pertama yang memilikinya. */
export async function provisionTenant(input: ProvisionInput): Promise<ProvisionResult> {
  const { tenant, job, adminPasswordHash, existing } = await createTenantRecord(input);
  if (existing) {
    log(tenant.tenantCode, `idempotency: kembalikan job ${job.id} tanpa menjalankan ulang (status ${job.status})`);
    return {
      tenantId: tenant.id,
      tenantCode: tenant.tenantCode,
      databaseName: tenant.databaseName,
      status: job.status === 'SUCCEEDED' ? 'ACTIVE' : job.status,
      jobId: job.id,
    };
  }
  return runProvisioningSteps(tenant, job, {
    adminEmail: input.adminEmail.trim().toLowerCase(),
    adminName: input.adminName.trim(),
    adminPasswordHash,
    companyProfile: input.companyProfile,
    registrationId: input.registrationId,
  });
}

export interface RetryPreparation {
  tenant: Tenant;
  job: ProvisioningJob;
  ctx: StepContext;
}

/**
 * Fase 7: siapkan retry secara SINKRON (buat job baru + catat audit) dan
 * kembalikan job itu — supaya pemanggil (route retry) bisa mengembalikan
 * `jobId` di respons 202 SEBELUM langkah-langkah berjalan async.
 * Job retry TIDAK membawa idempotencyKey: kunci milik permintaan awal;
 * retry adalah percobaan baru atas tenant yang sama, bukan permintaan
 * buat tenant yang baru.
 */
export async function prepareRetryProvisioning(tenantId: string): Promise<RetryPreparation> {
  const tenant = await masterPrisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const lastJob = await masterPrisma.provisioningJob.findFirst({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
  });
  if (!lastJob) throw new Error(`tidak ada provisioning job untuk tenant ${tenantId}`);
  const prevInput = JSON.parse(lastJob.inputJson) as {
    companyName: string;
    slug: string;
    adminName: string;
    adminEmail: string;
    adminPasswordHash?: string;
    companyProfile?: CompanyProfileSeed | null;
    registrationId?: string | null;
  };
  const job = await masterPrisma.provisioningJob.create({
    data: {
      tenantId,
      status: 'PENDING',
      step: '',
      attempts: 0,
      inputJson: lastJob.inputJson,
    },
  });
  await masterPrisma.tenant.update({
    where: { id: tenantId },
    data: { tenantStatus: 'PENDING_PROVISIONING', databaseStatus: 'PROVISIONING' },
  });
  await auditLog('TENANT_PROVISION_RETRY', tenantId, {
    tenantCode: tenant.tenantCode,
    previousJobId: lastJob.id,
  });
  return {
    tenant,
    job,
    ctx: {
      adminEmail: prevInput.adminEmail,
      adminName: prevInput.adminName,
      adminPasswordHash: prevInput.adminPasswordHash,
      companyProfile: prevInput.companyProfile ?? undefined,
      registrationId: prevInput.registrationId ?? undefined,
    },
  };
}

/** Retry a failed provisioning. Creates a NEW job (full history kept) for
 *  the same tenant and resumes from the failed step: existing database and
 *  role are reused (password read back from the registry), migrate deploy
 *  and seed are idempotent. */
export async function retryProvisioning(tenantId: string): Promise<ProvisionResult> {
  const { tenant, job, ctx } = await prepareRetryProvisioning(tenantId);
  return runProvisioningSteps(tenant, job, ctx);
}
