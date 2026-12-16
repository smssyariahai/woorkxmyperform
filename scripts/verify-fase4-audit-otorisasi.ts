/**
 * Verifikasi Fase 4 audit 2026-12-16 — otorisasi lanjutan & input:
 * K-7 tuntas (tanda tangan HMAC header tenant) · K-30 ownership
 * E-Sign · K-31 proteksi role · K-29 paket fail-closed + flag
 * grandfathered · K-11 SSRF koperasi · K-22 magic bytes · K-20
 * escape cetak · K-21 bankCode · K-23 safeHref · K-24 batas body ·
 * K-25 penanda widget · K-28 error generik · sisa Rendah layak
 * (K-32/33/35/38/40/41/42/43/44/45/46).
 *
 *   npx tsx --env-file=.env scripts/verify-fase4-audit-otorisasi.ts
 *   BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-fase4-audit-otorisasi.ts
 *
 * Uji HTTP membuat role+user+dokumen uji sementara di tenant
 * WOORK.ID staging dan menghapusnya lagi. Data asli hanya dibaca.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyTenantHeaderSignature } from '../lib/db';
import { tenantHeaderPayload } from '../lib/tenant-header';
import { isModuleSubscribed, type SubscriptionInfo } from '../lib/subscription';
import { validUrlEntry, parsePhotoDataUrl } from '../lib/koperasi/server';
import { createPinnedHttpsTransport } from '../lib/crm/webhooks';
import { sniffDocumentExt, sniffRasterImageExt } from '../lib/file-serve';
import { escapeHtml } from '../lib/html-escape';
import { safeHref, isSafeMeetingLink } from '../lib/safe-href';
import { isBankCode } from '../lib/tenant/bank-reconciliation';
import { sanitizeApiErrorMessage } from '../lib/utils';
import { passwordPolicyError } from '../lib/password-policy';
import { toCsv } from '../lib/csv';
import { verifyWebhook } from '../lib/meta';
import { isValidCronSecret } from '../lib/cron-auth';
import { assertCanGrant } from '../lib/auth-helpers';
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}
const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

async function unit() {
  // --- K-7 tanda tangan header tenant ---
  const secret = 'secret-uji-bukan-asli';
  const code = 'woork_t_1234abcd';
  const sig = createHmac('sha256', secret).update(tenantHeaderPayload(code)).digest('hex');
  check('K-7 header bertanda tangan valid diterima', verifyTenantHeaderSignature(code, sig, secret));
  check('K-7 header mentah tanpa tanda tangan ditolak', !verifyTenantHeaderSignature(code, null, secret));
  check('K-7 tanda tangan untuk kode lain ditolak',
    !verifyTenantHeaderSignature('woork_t_9999ffff', sig, secret));
  check('K-7 tanda tangan palsu ditolak', !verifyTenantHeaderSignature(code, '0'.repeat(64), secret));
  check('K-7 tanpa secret fail-closed', !verifyTenantHeaderSignature(code, sig, ''));
  check('K-7 middleware menandatangani + strip sig di rewrite/publik',
    read('middleware.ts').includes('signTenantCode') &&
    (read('middleware.ts').match(/delete\(TENANT_HEADER_SIG\)/g) ?? []).length >= 3);
  check('K-7 proxy verifikasi sebelum percaya header',
    read('lib/db.ts').includes('verifyTenantHeaderSignature(code, h.get(TENANT_HEADER_SIG))'));

  // --- K-29 paket fail-closed ---
  const base: SubscriptionInfo = {
    id: 'x', status: 'ACTIVE', billingCycle: 'MONTHLY', userQuota: 0,
    startDate: null, endDate: null, modules: [], packageModuleKeys: [],
    grandfathered: false, isTenant: true,
  };
  check('K-29 tenant non-grandfathered moduleKeys kosong -> modul paket tertutup',
    !isModuleSubscribed(base, 'esign') && !isModuleSubscribed(base, 'pengumuman'));
  check('K-29 dashboard/setting tetap terbuka', isModuleSubscribed(base, 'dashboard') && isModuleSubscribed(base, 'setting'));
  check('K-29 grandfathered eksplisit -> modul paket aktif',
    isModuleSubscribed({ ...base, grandfathered: true }, 'esign'));
  check('K-29 error master (keys null) non-grandfathered -> tertutup',
    !isModuleSubscribed({ ...base, packageModuleKeys: null }, 'esign'));
  check('K-29 moduleKeys berisi -> hanya yang termasuk',
    isModuleSubscribed({ ...base, packageModuleKeys: ['esign'] }, 'esign') &&
    !isModuleSubscribed({ ...base, packageModuleKeys: ['esign'] }, 'meet'));
  check('K-29 legacy (sub null) tetap grandfathered', isModuleSubscribed(null, 'esign'));
  check('K-29 hadits gerbang islami + kantor level per-pengguna',
    read('app/api/hadits/list/route.ts').includes("requireModularAccess(ctx, 'islami', 'READ')") &&
    read('app/api/kantor/office/route.ts').includes("requireModularAccess(ctx, 'kantor', 'READ')") &&
    read('app/api/kantor/sleep/route.ts').includes("requireModularAccess(ctx, 'kantor', 'WRITE')"));

  // --- K-11 SSRF koperasi ---
  check('K-11 URL http ditolak', typeof validUrlEntry({ judul: 'x', url: 'http://example.com/hook' }) === 'string');
  check('K-11 URL localhost ditolak', typeof validUrlEntry({ judul: 'x', url: 'https://localhost/hook' }) === 'string');
  check('K-11 URL IP privat ditolak', typeof validUrlEntry({ judul: 'x', url: 'https://192.168.1.10/hook' }) === 'string');
  check('K-11 URL metadata ditolak', typeof validUrlEntry({ judul: 'x', url: 'https://169.254.169.254/latest' }) === 'string');
  check('K-11 URL port non-443 ditolak', typeof validUrlEntry({ judul: 'x', url: 'https://example.com:8080/hook' }) === 'string');
  check('K-11 URL https publik diterima', typeof validUrlEntry({ judul: 'x', url: 'https://example.com/hook' }) !== 'string');
  const transport = createPinnedHttpsTransport(async () => [{ address: '10.0.0.5', family: 4 }]);
  let ssrfRejected = false;
  try {
    await transport({ url: 'https://example.com/hook', body: '{}', headers: {}, timeoutMs: 1000 });
  } catch {
    ssrfRejected = true;
  }
  check('K-11 transport menolak DNS ke IP privat (rebinding)', ssrfRejected);
  check('K-11 kirim-json pakai transport pinned, respons upstream dibuang',
    read('app/api/koperasi/kirim-json/route.ts').includes('pinnedHttpsTransport') &&
    !read('app/api/koperasi/kirim-json/route.ts').includes('text.slice(0, 500)'));

  // --- K-22/K-32 magic bytes ---
  check('K-22 CV PDF asli diterima', sniffDocumentExt(Buffer.from('%PDF-1.7 isi'), 'pdf') === '.pdf');
  check('K-22 CV HTML menyamar PDF ditolak', sniffDocumentExt(Buffer.from('<html><script>'), 'pdf') === null);
  check('K-22 CV DOCX zip diterima, zip klaim pdf ditolak',
    sniffDocumentExt(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]), 'docx') === '.docx' &&
    sniffDocumentExt(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]), 'pdf') === null);
  check('K-22 poster SVG/HTML ditolak magic raster',
    sniffRasterImageExt(Buffer.from('<svg onload=alert(1)>')) === null);
  let photoRejected = false;
  try {
    parsePhotoDataUrl(`data:image/png;base64,${Buffer.from('<html>evil').toString('base64')}`);
  } catch {
    photoRejected = true;
  }
  check('K-22 foto koperasi isi bukan PNG ditolak', photoRejected);
  check('K-32 lamaran publik batas field + throttle dibersihkan',
    read('app/api/public/vacancies/[id]/apply/route.ts').includes('hits.size > 1000') &&
    read('app/api/public/vacancies/[id]/apply/route.ts').includes("field('notes', 2000)"));

  // --- K-20/K-21/K-23 ---
  check('K-20 escapeHtml menetralkan markup',
    escapeHtml('<script>alert("x")</script>') === '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  check('K-20 cetak TAL escape judul + nama',
    read('app/(dashboard)/tal/rekapitulasi/page.tsx').includes('escapeHtml(t.title)') &&
    read('components/tal/TalMonthlyTable.tsx').includes('escapeHtml(currentUserName'));
  check('K-21 bankCode traversal ditolak', !isBankCode('../../etc') && !isBankCode('') && isBankCode('BCA'));
  check('K-23 safeHref tolak javascript/data/protocol-relative',
    safeHref('javascript:alert(1)') === '#' &&
    safeHref('java\tscript:alert(1)') === '#' &&
    safeHref('data:text/html;base64,x') === '#' &&
    safeHref('//evil.example') === '#');
  check('K-23 safeHref izinkan https/mailto/anchor/relatif',
    safeHref('https://example.com') === 'https://example.com' &&
    safeHref('mailto:a@b.id') === 'mailto:a@b.id' &&
    safeHref('#tentang') === '#tentang' &&
    safeHref('/lowongan') === '/lowongan');
  check('K-23 meetingLink hanya http(s)',
    isSafeMeetingLink('https://meet.example/x') && !isSafeMeetingLink('javascript:alert(1)'));

  // --- K-24/K-25/K-28 ---
  check('K-24 batas body middleware per kelas',
    read('middleware.ts').includes('bodyTooLarge') && read('middleware.ts').includes('status: 413'));
  check('K-25 widget penanda belum terverifikasi + tidak menulis pelanggan lama',
    read('lib/inbox/website-widget.ts').includes('BELUM TERVERIFIKASI') &&
    !read('lib/inbox/website-widget.ts').includes('fill.phone'));
  check('K-28 pesan Prisma disanitasi generik',
    !sanitizeApiErrorMessage('Invalid `prisma.user.findUnique()` invocation: database does not exist', 500).includes('prisma'));
  check('K-28 pesan domain manusia diteruskan',
    sanitizeApiErrorMessage('Dokumen tidak ditemukan.', 404) === 'Dokumen tidak ditemukan.');
  check('K-28 pesan jaringan internal disanitasi',
    sanitizeApiErrorMessage('fetch failed ECONNREFUSED 127.0.0.1:5432', 502).startsWith('Terjadi kesalahan'));

  // --- K-30/K-31 statis + unit ---
  const esignRoutes = [
    'app/api/esign/documents/[id]/route.ts',
    'app/api/esign/documents/[id]/cancel/route.ts',
    'app/api/esign/documents/[id]/send/route.ts',
    'app/api/esign/documents/[id]/finalize/route.ts',
    'app/api/esign/documents/[id]/upload/route.ts',
    'app/api/esign/documents/[id]/signers/route.ts',
  ];
  check('K-30 semua mutasi E-Sign cek ownership',
    esignRoutes.every((p) => read(p).includes('assertEsignDocumentOwner')));
  let grantRejected = false;
  try {
    assertCanGrant(new Set(['TEAM_MANAGE']), ['TEAM_MANAGE', 'SETTINGS_MANAGE']);
  } catch {
    grantRejected = true;
  }
  check('K-31 assertCanGrant tolak permission melebihi pemberi', grantRejected);
  check('K-31 team + admin/users proteksi OWNER role segar',
    read('app/api/team/[id]/route.ts').includes('assertCanGrant') &&
    read('app/api/admin/users/[id]/role/route.ts').includes('getFreshMemberRoleName') &&
    read('app/api/team/create/route.ts').includes('assertCanGrant'));

  // --- Sisa Rendah ---
  check('K-33 password min 10 + umum ditolak + >72 byte ditolak',
    passwordPolicyError('pendek12') !== null &&
    passwordPolicyError('password123') !== null &&
    passwordPolicyError('a'.repeat(80)) !== null &&
    passwordPolicyError('Kuda-Baterai-99!') === null);
  check('K-35 cookie sesi eksplisit httpOnly/sameSite',
    read('lib/auth.config.ts').includes('httpOnly: true') && read('lib/auth.config.ts').includes("sameSite: 'lax'"));
  check('K-38 reset super ikut PlatformUser master',
    read('app/api/super/users/[id]/reset-password/route.ts').includes('platformUser.updateMany'));
  check('K-40 toCsv anti formula injection', toCsv([['=SUM(A1:A2)', 'nama']]).startsWith("'=SUM"));
  check('K-42 WA cek fileLength sebelum unduh',
    read('lib/wa/manager.ts').includes('media.fileLength > 10 * 1024 * 1024'));
  check('K-43 status tenant rate-limit + nama kosong saat ACTIVE',
    read('app/api/tenants/[code]/status/route.ts').includes('tenant-status-ip') &&
    read('app/api/tenants/[code]/status/route.ts').includes("status === 'ACTIVE' ? ''"));
  check('K-44 situs tenant non-aktif tidak tayang via legacy',
    read('lib/office-lookup.ts').includes("masterTenant.tenantStatus !== 'ACTIVE'"));
  const prevVerify = process.env.META_VERIFY_TOKEN;
  delete process.env.META_VERIFY_TOKEN;
  check('K-45 META_VERIFY_TOKEN tanpa fallback hardcoded',
    verifyWebhook('subscribe', 'woork-meta-webhook', 'chal') === null);
  if (prevVerify !== undefined) process.env.META_VERIFY_TOKEN = prevVerify;
  const prevCron = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'cron-uji';
  check('K-45 CRON_SECRET timing-safe helper',
    isValidCronSecret(new Request('http://x', { headers: { 'x-cron-secret': 'cron-uji' } })) &&
    !isValidCronSecret(new Request('http://x', { headers: { 'x-cron-secret': 'salah' } })));
  if (prevCron === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = prevCron;
  check('K-45 server bind loopback default',
    read('scripts/start-server.js').includes("'127.0.0.1'"));
  check('K-46 workstation hanya OWNER/ADMIN',
    read('app/api/kantor/workstations/route.ts').includes('Hanya OWNER/ADMIN'));

  // --- DB: flag grandfathered terpasang ---
  const subs = await masterPrisma.subscription.findMany({
    select: { grandfathered: true, moduleKeys: true },
  });
  check('K-29 DB master kolom grandfathered terbaca', subs.length > 0,
    `subs=${subs.length}`);
  const legacyGrandfathered = subs.filter((s) => s.moduleKeys.length === 0);
  check('K-29 backfill: moduleKeys kosong lama = grandfathered',
    legacyGrandfathered.every((s) => s.grandfathered),
    `kosong=${legacyGrandfathered.length}`);
}

async function http(base: string) {
  // K-24: JSON publik > 2 MB -> 413 dari middleware.
  let res = await fetch(`${base}/api/public/pricing`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ x: 'a'.repeat(2_200_000) }),
  });
  check('K-24 HTTP body JSON publik raksasa -> 413', res.status === 413, `dapat ${res.status}`);

  // K-7: header spoof tanpa sesi -> 401.
  res = await fetch(`${base}/api/esign/documents`, {
    headers: { 'x-tenant-code': 'woork_t_1234abcd', 'x-tenant-code-sig': '0'.repeat(64) },
  });
  check('K-7 HTTP header tenant spoof -> 401', res.status === 401, `dapat ${res.status}`);

  // --- K-30 HTTP: dua pengguna ESIGN_MANAGE, dokumen milik A ---
  const tenant = await masterPrisma.tenant.findFirst({
    where: { companyName: 'WOORK.ID', tenantStatus: 'ACTIVE' },
    select: { id: true, tenantCode: true },
  });
  if (!tenant) {
    check('K-30 HTTP tenant WOORK.ID ditemukan', false);
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = await getTenantClientForCode(tenant.tenantCode);
  const stamp = randomUUID().slice(0, 8);
  const perms = await db.permission.findMany({
    where: { key: { in: ['ESIGN_VIEW', 'ESIGN_CREATE', 'ESIGN_MANAGE'] } },
    select: { id: true, key: true },
  });
  const role = await db.role.create({
    data: { organizationId: tenant.id, name: `UJI_FASE4_${stamp}`, description: 'uji fase4' },
  });
  for (const p of perms) {
    await db.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
  }
  const mkUser = async (label: string) => {
    const user = await db.user.create({
      data: {
        name: `Uji Fase4 ${label}`,
        email: `uji-fase4-${label}-${stamp}@example.invalid`,
        status: 'ACTIVE',
      },
    });
    await masterPrisma.platformUser.create({
      data: { id: user.id, email: user.email, name: user.name, status: 'ACTIVE' },
    });
    await db.membership.create({
      data: { userId: user.id, organizationId: tenant.id, roleId: role.id, status: 'ACTIVE' },
    });
    return user;
  };
  const userA = await mkUser('a');
  const userB = await mkUser('b');
  const doc = await db.esignDocument.create({
    data: {
      organizationId: tenant.id,
      documentNumber: `UJI-F4-${stamp}`,
      title: 'Dokumen uji Fase 4',
      category: 'Uji',
      status: 'DRAFT',
      createdById: userA.id,
    },
  });
  try {
    const { encode } = await import('next-auth/jwt');
    const cookieFor = async (user: { id: string; email: string; name: string }) => {
      const token = {
        sub: user.id, email: user.email, name: user.name,
        organizationId: tenant.id, organizationName: 'WOORK.ID',
        role: role.name, isSuperAdmin: false, loginDoor: 'office',
        tenantCode: tenant.tenantCode, tenantId: tenant.id,
        tenantStatus: 'ACTIVE', _permAt: Date.now(),
      };
      const parts: string[] = [];
      for (const name of ['__Secure-authjs.session-token', 'authjs.session-token']) {
        const jwt = await encode({
          token: token as never,
          secret: process.env.AUTH_SECRET as string,
          salt: name,
        });
        parts.push(`${name}=${jwt}`);
      }
      return parts.join('; ');
    };
    const cookieA = await cookieFor(userA);
    const cookieB = await cookieFor(userB);
    const call = (path: string, cookie: string, init: RequestInit = {}) =>
      fetch(`${base}${path}`, {
        ...init, redirect: 'manual',
        headers: { cookie, 'content-type': 'application/json', ...(init.headers || {}) },
      });

    res = await call(`/api/esign/documents/${doc.id}`, cookieB, {
      method: 'PATCH', body: JSON.stringify({ title: 'Dibajak B' }),
    });
    check('K-30 HTTP ESIGN_MANAGE non-pemilik PATCH -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call(`/api/esign/documents/${doc.id}/cancel`, cookieB, { method: 'POST', body: '{}' });
    check('K-30 HTTP non-pemilik cancel -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call(`/api/esign/documents/${doc.id}`, cookieB, { method: 'DELETE' });
    check('K-30 HTTP non-pemilik DELETE -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call(`/api/esign/documents/${doc.id}`, cookieA, {
      method: 'PATCH', body: JSON.stringify({ title: 'Dokumen uji Fase 4 (diubah pemilik)' }),
    });
    check('K-30 HTTP pemilik PATCH -> 200', res.status === 200, `dapat ${res.status}`);
    // Header spoof tenant lain di sesi sah tidak mengalihkan DB:
    // dokumen tetap ditemukan di tenant sesi.
    res = await call(`/api/esign/documents/${doc.id}`, cookieA, {
      headers: { 'x-tenant-code': 'woork_t_9999ffff', 'x-tenant-code-sig': 'f'.repeat(64) },
    });
    check('K-7 HTTP sesi sah + header spoof tetap tenant sesi -> 200', res.status === 200, `dapat ${res.status}`);
  } finally {
    await db.esignDocument.deleteMany({ where: { id: doc.id } }).catch(() => {});
    for (const u of [userA, userB]) {
      await db.membership.deleteMany({ where: { userId: u.id } }).catch(() => {});
      await db.user.deleteMany({ where: { id: u.id } }).catch(() => {});
      await masterPrisma.platformUser.deleteMany({ where: { id: u.id } }).catch(() => {});
    }
    await db.rolePermission.deleteMany({ where: { roleId: role.id } }).catch(() => {});
    await db.role.deleteMany({ where: { id: role.id } }).catch(() => {});
  }
}

async function main() {
  await unit();
  const base = process.env.BASE_URL;
  if (base) await http(base.replace(/\/$/, ''));
  else console.log('SKIP  HTTP (BASE_URL tidak diisi)');
  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  await masterPrisma.$disconnect().catch(() => {});
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
