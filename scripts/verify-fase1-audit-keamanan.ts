/**
 * Verifikasi Fase 1 audit keamanan 2026-12-16:
 * K-1 signature webhook Meta · K-2 SVG · K-10 callbackUrl ·
 * K-8 gerbang pengumuman · K-9 gerbang channel · K-6 role Google
 * (unit katalog/role + inspeksi kode) · K-7 strip header/matcher
 * (inspeksi kode + HTTP bertitik) · K-3 rate-limit DB + Turnstile ·
 * K-14 CF-Connecting-IP.
 *
 * Unit + DB selalu jalan. Uji HTTP jalan bila BASE_URL diisi
 * (server staging dengan kode baru harus sudah hidup):
 *   npx tsx --env-file=.env scripts/verify-fase1-audit-keamanan.ts
 *   BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-fase1-audit-keamanan.ts
 *
 * Uji HTTP membuat user uji VIEWER + OWNER sementara di tenant
 * WOORK.ID staging (sesi JWT ditempa dengan AUTH_SECRET lokal) dan
 * menghapusnya lagi di finally. Tidak menyentuh data pengguna asli.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyMetaWebhookSignature } from '../lib/meta';
import { safeCallbackUrl, safeAuthRedirect } from '../lib/safe-redirect';
import { clientIpFromHeaders } from '../lib/client-ip';
import { uploadImageHeaders, sniffRasterImageExt } from '../lib/file-serve';
import { validateWebsiteMediaFile } from '../lib/website/media';
import { hitRateLimit, clearRateLimit } from '../lib/auth-rate-limit';
import { ROLE_PERMISSIONS } from '../lib/permissions';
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
  // --- K-1 signature ---
  const secret = 'secret-uji-bukan-asli';
  const body = JSON.stringify({ object: 'page', entry: [] });
  const sig =
    'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  check('K-1 signature benar diterima', verifyMetaWebhookSignature(body, sig, secret) === 'ok');
  check('K-1 signature salah ditolak', verifyMetaWebhookSignature(body, 'sha256=' + '0'.repeat(64), secret) === 'invalid');
  check('K-1 signature hilang ditolak', verifyMetaWebhookSignature(body, null, secret) === 'invalid');
  check('K-1 body diubah ditolak', verifyMetaWebhookSignature(body + ' ', sig, secret) === 'invalid');
  check('K-1 secret kosong = unconfigured (fail-closed)', verifyMetaWebhookSignature(body, sig, '') === 'unconfigured');
  const webhook = read('app/api/webhooks/meta/route.ts');
  check('K-1 webhook route verifikasi sebelum parse + 401', webhook.includes('verifyMetaWebhookSignature') && webhook.includes('status: 401'));

  // --- K-2 SVG ---
  const svgFile = new File(['x'], 'logo.svg', { type: 'image/svg+xml' });
  const evilSvg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><!--' + 'a'.repeat(6000) +
      '--><script>alert(1)</script></svg>',
  );
  check('K-2 website media: script sesudah 4096 byte ditolak',
    !!validateWebsiteMediaFile(svgFile, evilSvg).error);
  const cleanSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
  check('K-2 website media: SVG bersih diterima (disajikan sandbox)',
    validateWebsiteMediaFile(svgFile, cleanSvg).ext === '.svg');
  check('K-2 header SVG = CSP sandbox + nosniff',
    uploadImageHeaders('.svg')['Content-Security-Policy'] === 'sandbox' &&
    uploadImageHeaders('.svg')['X-Content-Type-Options'] === 'nosniff');
  check('K-2 sniff: SVG bukan raster', sniffRasterImageExt(cleanSvg) === null);
  check('K-2 sniff: PNG dikenali',
    sniffRasterImageExt(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])) === '.png');
  for (const f of ['app/api/settings/avatar/route.ts', 'app/api/admin/office/branding/route.ts']) {
    const s = read(f);
    check(`K-2 ${f}: SVG tidak di allowlist + magic bytes`,
      !s.includes("'image/svg+xml'") && s.includes('sniffRasterImageExt'));
  }

  // --- K-10 callbackUrl ---
  check('K-10 path internal diterima', safeCallbackUrl('/dashboard', '/x') === '/dashboard');
  check('K-10 path internal+query diterima', safeCallbackUrl('/esign/sign/abc?x=1', '/x') === '/esign/sign/abc?x=1');
  check('K-10 URL absolut ditolak', safeCallbackUrl('https://evil.example', '/x') === '/x');
  check('K-10 protocol-relative ditolak', safeCallbackUrl('//evil.example', '/x') === '/x');
  check('K-10 backslash ditolak', safeCallbackUrl('/\\evil.example', '/x') === '/x');
  check('K-10 javascript: ditolak', safeCallbackUrl('javascript:alert(1)', '/x') === '/x');
  check('K-10 kosong -> fallback', safeCallbackUrl(null, '/x') === '/x');
  check('K-10 redirect NextAuth beda origin -> base',
    safeAuthRedirect('https://evil.example/phish', 'https://woork.id') === 'https://woork.id');
  check('K-10 redirect NextAuth se-origin dipertahankan',
    safeAuthRedirect('https://woork.id/dashboard', 'https://woork.id') === 'https://woork.id/dashboard');

  // --- K-14 IP ---
  const hdr = (m: Record<string, string>) => (n: string) => m[n] ?? null;
  check('K-14 CF-Connecting-IP didahulukan',
    clientIpFromHeaders(hdr({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4, 203.0.113.7' })) === '203.0.113.7');
  check('K-14 XFF spoof entri pertama diabaikan (ambil terakhir)',
    clientIpFromHeaders(hdr({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' })) === '203.0.113.9');
  check('K-14 tanpa header -> unknown', clientIpFromHeaders(hdr({})) === 'unknown');
  check('K-14 nilai sampah ditolak',
    clientIpFromHeaders(hdr({ 'cf-connecting-ip': 'bukan ip!' })) === 'unknown');

  // --- K-8 katalog role ---
  check('K-8 OWNER/ADMIN/SUPERVISOR punya PENGUMUMAN_MANAGE',
    ['OWNER', 'ADMIN', 'SUPERVISOR'].every((r) => ROLE_PERMISSIONS[r].includes('PENGUMUMAN_MANAGE' as never)));
  check('K-8 VIEWER/AGENT TIDAK punya PENGUMUMAN_MANAGE',
    ['VIEWER', 'AGENT'].every((r) => !ROLE_PERMISSIONS[r].includes('PENGUMUMAN_MANAGE' as never)));

  // --- K-6 inspeksi kode (jalur Google tidak bisa diuji tanpa OAuth asli) ---
  const auth = read('lib/auth.ts');
  check('K-6 role Google dari roleReference membership',
    auth.includes('(user as any).role = membership?.roleReference'));
  check('K-6 status PlatformUser dicek di jalur Google',
    auth.includes("if (platformUser.status !== 'ACTIVE') return false;"));

  // --- K-7 inspeksi kode ---
  const mw = read('middleware.ts');
  check('K-7 rewrite subdomain strip x-tenant-code',
    mw.includes('headers.delete(TENANT_HEADER)') && mw.includes('NextResponse.rewrite(dest, { request: { headers } })'));
  check('K-7 matcher /api selalu lewat middleware',
    mw.includes("'/api/:path*'") && !mw.includes('.*\\\\..*'));

  // --- K-9 inspeksi kode ---
  for (const f of [
    'app/api/channels/meta/login/route.ts',
    'app/api/channels/meta/callback/route.ts',
    'app/api/channels/meta/pages/route.ts',
    'app/api/channels/instagram/login/route.ts',
    'app/api/channels/instagram/callback/route.ts',
  ]) {
    check(`K-9 ${f}: SETTINGS_MANAGE`, read(f).includes("requirePermission('SETTINGS_MANAGE'"));
  }
}

async function dbRateLimit() {
  // K-3: bucket uji unik, ambang kecil via override, dibersihkan sesudah.
  const id = `uji-fase1-${randomUUID()}@example.invalid`;
  const rule = { limit: 3, windowMs: 60_000, blockMs: 60_000 };
  const r1 = await hitRateLimit('login-email', id, rule);
  const r2 = await hitRateLimit('login-email', id, rule);
  const r3 = await hitRateLimit('login-email', id, rule);
  const r4 = await hitRateLimit('login-email', id, rule);
  check('K-3 hit di bawah ambang diizinkan', r1.allowed && r2.allowed);
  check('K-3 hit mencapai ambang diblokir', !r3.allowed && r3.retryAfterSec > 0);
  check('K-3 hit saat diblokir tetap ditolak (tidak memperpanjang)',
    !r4.allowed && r4.retryAfterSec <= r3.retryAfterSec);
  await clearRateLimit('login-email', id);
  const r5 = await hitRateLimit('login-email', id, rule);
  check('K-3 sesudah clear diizinkan lagi', r5.allowed);
  await clearRateLimit('login-email', id);
}

async function http() {
  const base = process.env.BASE_URL;
  if (!base) {
    console.log('SKIP  uji HTTP (BASE_URL tidak diisi)');
    return;
  }
  // K-1 HTTP: tanpa signature -> 401; signature benar (secret staging
  // dari env, tidak dicetak) + Page tak dikenal -> 200 dibuang aman.
  const body = JSON.stringify({ object: 'page', entry: [{ id: '000000000000000', messaging: [] }] });
  let res = await fetch(`${base}/api/webhooks/meta`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body,
  });
  check('K-1 HTTP webhook tanpa signature -> 401', res.status === 401, `dapat ${res.status}`);
  res = await fetch(`${base}/api/webhooks/meta`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
    body,
  });
  check('K-1 HTTP webhook signature salah -> 401', res.status === 401, `dapat ${res.status}`);
  const secret = process.env.META_APP_SECRET || '';
  if (secret) {
    const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
    res = await fetch(`${base}/api/webhooks/meta`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
      body,
    });
    check('K-1 HTTP webhook signature benar -> 200', res.status === 200, `dapat ${res.status}`);
  } else {
    console.log('SKIP  K-1 HTTP signature benar (META_APP_SECRET kosong di env uji)');
  }

  // K-7 HTTP: path API bertitik tanpa login -> 401 (middleware+route
  // jalan), bukan lolos membawa header tenant spoof.
  res = await fetch(`${base}/api/pengumuman`, {
    headers: { 'x-tenant-code': 'woork_t_spoof' },
  });
  check('K-7 HTTP header tenant spoof tanpa sesi -> 401', res.status === 401, `dapat ${res.status}`);

  // --- User uji VIEWER + OWNER di tenant WOORK.ID ---
  const tenant = await masterPrisma.tenant.findFirst({
    where: { companyName: 'WOORK.ID', tenantStatus: 'ACTIVE' },
    select: { id: true, tenantCode: true },
  });
  if (!tenant) {
    check('HTTP user uji: tenant WOORK.ID ditemukan', false);
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db: any = await getTenantClientForCode(tenant.tenantCode);
  const stamp = randomUUID().slice(0, 8);
  const mkUser = async (roleName: string) => {
    const role = await db.role.findFirst({ where: { name: roleName } });
    const user = await db.user.create({
      data: {
        name: `Uji Fase1 ${roleName}`,
        email: `uji-fase1-${roleName.toLowerCase()}-${stamp}@example.invalid`,
        status: 'ACTIVE',
      },
    });
    // Fase 2 K-4: requireAuth tenant memverifikasi PlatformUser master
    // (tokenVersion) — user uji perlu baris master juga.
    await masterPrisma.platformUser.create({
      data: { id: user.id, email: user.email, name: user.name, status: 'ACTIVE' },
    });
    const membership = await db.membership.create({
      data: { userId: user.id, organizationId: tenant.id, roleId: role.id, status: 'ACTIVE' },
    });
    // OWNER asli punya baris akses modul sensitif 'setting' WRITE hasil
    // backfill Bab 8 — user uji OWNER perlu baris yang sama agar
    // SETTINGS_MANAGE lolos gerbang level modul.
    if (roleName === 'OWNER') {
      await db.userModuleAccess.create({
        data: { membershipId: membership.id, moduleKey: 'setting', allowed: true, access: 'WRITE' },
      });
    }
    return user;
  };
  const viewer = await mkUser('VIEWER');
  const owner = await mkUser('OWNER');
  let announcementId: string | null = null;
  try {
    const { encode } = await import('next-auth/jwt');
    const cookieFor = async (user: { id: string; email: string; name: string }, role: string) => {
      const token = {
        sub: user.id,
        email: user.email,
        name: user.name,
        organizationId: tenant.id,
        organizationName: 'WOORK.ID',
        role,
        isSuperAdmin: false,
        loginDoor: 'office',
        tenantCode: tenant.tenantCode,
        tenantId: tenant.id,
        tenantStatus: 'ACTIVE',
        _permAt: Date.now(),
      };
      const parts: string[] = [];
      for (const name of ['__Secure-authjs.session-token', 'authjs.session-token']) {
        const jwt = await encode({
          token: token as never,
          secret: process.env.AUTH_SECRET || '',
          salt: name,
        });
        parts.push(`${name}=${jwt}`);
      }
      return parts.join('; ');
    };
    const viewerCookie = await cookieFor(viewer, 'VIEWER');
    const ownerCookie = await cookieFor(owner, 'OWNER');
    const call = (path: string, cookie: string, init: RequestInit = {}) =>
      fetch(`${base}${path}`, {
        ...init,
        redirect: 'manual',
        headers: { cookie, 'content-type': 'application/json', ...(init.headers || {}) },
      });

    // K-8: VIEWER buat/publish/penerima -> 403
    res = await call('/api/pengumuman', viewerCookie, {
      method: 'POST', body: JSON.stringify({ title: 'Uji VIEWER', content: 'x' }),
    });
    check('K-8 HTTP VIEWER buat pengumuman -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call('/api/pengumuman/tidak-ada/publish', viewerCookie, { method: 'POST', body: '{}' });
    check('K-8 HTTP VIEWER publish -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call('/api/pengumuman/penerima', viewerCookie);
    check('K-8 HTTP VIEWER penerima -> 403', res.status === 403, `dapat ${res.status}`);

    // K-9: VIEWER (anggota biasa) login channel -> 403
    res = await call('/api/channels/meta/login?provider=facebook', viewerCookie);
    check('K-9 HTTP anggota biasa meta login -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call('/api/channels/instagram/login', viewerCookie);
    check('K-9 HTTP anggota biasa instagram login -> 403', res.status === 403, `dapat ${res.status}`);
    res = await call('/api/channels/meta/pages', viewerCookie);
    check('K-9 HTTP anggota biasa meta pages -> 403', res.status === 403, `dapat ${res.status}`);

    // K-2 HTTP: OWNER upload avatar SVG -> 400 ditolak
    const form = new FormData();
    form.append('avatar', new File(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      'evil.svg', { type: 'image/svg+xml' },
    ));
    res = await fetch(`${base}/api/settings/avatar`, {
      method: 'POST', headers: { cookie: ownerCookie }, body: form,
    });
    check('K-2 HTTP upload avatar SVG -> 400', res.status === 400, `dapat ${res.status}`);

    // Jalur sah tetap jalan: OWNER buat draft lalu hapus.
    res = await call('/api/pengumuman', ownerCookie, {
      method: 'POST',
      body: JSON.stringify({ title: `Uji Fase1 ${stamp}`, content: 'draft uji, akan dihapus' }),
    });
    const created = await res.json().catch(() => ({}));
    announcementId = created?.data?.id ?? null;
    check('K-8 HTTP OWNER buat draft -> 201', res.status === 201 && !!announcementId,
      `dapat ${res.status}`);
    if (announcementId) {
      // VIEWER ubah/hapus draft OWNER -> 403 (permission + author)
      res = await call(`/api/pengumuman/${announcementId}`, viewerCookie, {
        method: 'PATCH', body: JSON.stringify({ title: 'dibajak' }),
      });
      check('K-8 HTTP VIEWER ubah draft orang -> 403', res.status === 403, `dapat ${res.status}`);
      res = await call(`/api/pengumuman/${announcementId}`, ownerCookie, { method: 'DELETE' });
      check('K-8 HTTP OWNER hapus draft sendiri -> 200', res.status === 200, `dapat ${res.status}`);
      if (res.status === 200) announcementId = null;
    }
    // OWNER meta login -> lolos gerbang permission: redirect OAuth,
    // atau 500 'belum dikonfigurasi' bila META_APP_ID/SECRET kosong di
    // server uji (staging saat ini kosong) — yang penting bukan 403.
    res = await call('/api/channels/meta/login?provider=facebook', ownerCookie);
    const metaBody = await res.text().catch(() => '');
    check('K-9 HTTP OWNER meta login lolos gerbang (redirect / belum dikonfigurasi)',
      (res.status >= 300 && res.status < 400) ||
        (res.status === 500 && metaBody.includes('belum dikonfigurasi')),
      `dapat ${res.status}`);
  } finally {
    if (announcementId) {
      await db.announcement.delete({ where: { id: announcementId } }).catch(() => {});
    }
    for (const u of [viewer, owner]) {
      await masterPrisma.platformUser.delete({ where: { id: u.id } }).catch(() => {});
      await db.membership.deleteMany({ where: { userId: u.id } }).catch(() => {});
      await db.user.delete({ where: { id: u.id } }).catch(() => {});
    }
  }
}

async function main() {
  await unit();
  await dbRateLimit();
  await http();
  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  if (fail > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await masterPrisma.$disconnect().catch(() => {});
  });
