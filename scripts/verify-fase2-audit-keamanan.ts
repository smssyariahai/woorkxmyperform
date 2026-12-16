/**
 * Verifikasi Fase 2 audit keamanan 2026-12-16:
 * K-4 tokenVersion cabut sesi · K-17 _expired · K-5 verifikasi email
 * sebelum provisioning + kuota · K-13 dedup tanpa statusToken ·
 * K-12 hash token tersimpan · K-18/K-19 secret & OAuth state ·
 * K-26 header keamanan · K-27 cache/rate-limit publik ·
 * K-15/K-16 forgot & enumerasi.
 *
 * Unit + DB selalu jalan. Uji HTTP bila BASE_URL diisi (server staging
 * kode baru harus hidup):
 *   npx tsx --env-file=.env scripts/verify-fase2-audit-keamanan.ts
 *   BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-fase2-audit-keamanan.ts
 *
 * Uji DB/HTTP membuat data uji sementara (tenant WOORK.ID + master)
 * dan menghapusnya lagi. Pendaftaran pending uji TIDAK memprovisioning
 * tenant sungguhan (token salah / pending dihapus sebelum verifikasi).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signState, verifyState, sealToken, unsealToken } from '../lib/oauth-state';
import { hashToken, tokenMatchesHash } from '../lib/token-hash';
import { revokeAllSessions, sessionTokenVersion } from '../lib/session-revocation';
import { startCompanyRegistration, completeCompanyRegistration } from '../lib/tenant/email-verification';
import { verifyRegistrationToken } from '../lib/tenant/tenant-registration';
import { masterPrisma } from '../lib/tenant/master';
import { legacyPrisma } from '../lib/db';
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
const stamp = randomUUID().slice(0, 8);

async function unit() {
  // --- K-19 OAuth state expiry + replay ---
  const state = signState({ userId: 'u1', organizationId: 'o1' });
  const first = verifyState(state);
  check('K-19 state sah diterima', first?.userId === 'u1');
  check('K-19 state replay ditolak', verifyState(state) === null);
  const tampered = signState({ userId: 'u2' }).split('.')[0] + '.tandatangan-palsu';
  check('K-19 state tanda tangan palsu ditolak', verifyState(tampered) === null);
  const authStateSrc = read('lib/oauth-state.ts');
  check('K-19 state membawa exp 10 menit', authStateSrc.includes('STATE_TTL_MS = 10 * 60_000'));

  // --- K-18 seal AES-GCM + secret production ---
  const sealed = sealToken('token-rahasia-uji');
  check('K-18 seal format v2 GCM', sealed.startsWith('v2.'));
  check('K-18 seal tidak memuat plaintext', !sealed.includes('token-rahasia-uji') &&
    !Buffer.from(sealed.split('.')[3], 'base64url').toString().includes('token-rahasia'));
  check('K-18 unseal mengembalikan nilai', unsealToken(sealed) === 'token-rahasia-uji');
  const parts = sealed.split('.');
  parts[3] = Buffer.from('diubah-penyerang').toString('base64url');
  check('K-18 seal diubah ditolak', unsealToken(parts.join('.')) === null);
  check('K-18 fallback secret hardcoded hanya dev',
    authStateSrc.includes("NODE_ENV === 'production'") &&
    read('lib/auth.config.ts').includes('AUTH_SECRET belum diatur'));

  // --- K-12 hash token ---
  const tok = randomUUID();
  check('K-12 hash cocok token benar', tokenMatchesHash(hashToken(tok), tok));
  check('K-12 hash menolak token salah', !tokenMatchesHash(hashToken(tok), randomUUID()));
  check('K-12 verifyRegistrationToken memakai hash',
    verifyRegistrationToken(hashToken(tok), tok) && !verifyRegistrationToken(hashToken(tok), 'x'));

  // --- K-4/K-17 inspeksi jalur ---
  check('K-4 sesi lama tanpa tokenVersion dianggap 0', sessionTokenVersion({}) === 0);
  const authSrc = read('lib/auth.ts');
  check('K-17 session mengosongkan user bila _expired',
    authSrc.includes('_expired') && authSrc.includes('user: undefined'));
  check('K-4 jwt refresh membandingkan tokenVersion',
    authSrc.includes('pu.tokenVersion !==') && authSrc.includes('u.tokenVersion !=='));
  const helpers = read('lib/auth-helpers.ts');
  check('K-4 requireAuth legacy+tenant cek tokenVersion DB',
    helpers.includes('dbUser.tokenVersion !== sessionTokenVersion(u)') &&
    helpers.includes('pu.tokenVersion !== sessionTokenVersion(u)'));
  check('K-5 Google wajib email_verified', authSrc.includes('email_verified'));
  check('K-5 kuota provisioning Google', authSrc.includes("'provisioning-global'"));

  // --- K-13 dedup ---
  const reg = read('lib/tenant/tenant-registration.ts');
  check('K-13 dedup mengembalikan statusToken null',
    (reg.match(/statusToken: null,/g) ?? []).length >= 2);
  check('K-13 dedup tidak membaca statusToken tersimpan',
    !reg.includes('statusToken: existingRegistration.statusToken') &&
    !reg.includes('statusToken: raced.statusToken'));

  // --- K-15/K-16 ---
  const actions = read('app/(auth)/actions.ts');
  check('K-15 forgot tidak menghapus token segar', actions.includes('const recent ='));
  check('K-16 register email terdaftar dibalas generik',
    actions.includes("result.outcome === 'email_taken'") &&
    !actions.includes('Email sudah terdaftar. Silakan masuk.'));
  check('K-16 dummy bcrypt login', authSrc.includes('verifyPasswordDummy'));
  check('K-12 reset token disimpan hash + klaim atomik',
    actions.includes('token: hashToken(token)') && actions.includes('claimed.count !== 1'));

  // --- K-26 header ---
  const cfg = read('next.config.mjs');
  for (const h of ['X-Content-Type-Options', 'X-Frame-Options', 'frame-ancestors',
    'Referrer-Policy', 'Permissions-Policy', 'Strict-Transport-Security']) {
    check(`K-26 header ${h}`, cfg.includes(h));
  }

  // --- K-27 publik ---
  const vac = read('app/api/public/vacancies/route.ts');
  check('K-27 vacancies tanpa _count + cache + rate-limit',
    !vac.includes('_count: {') && vac.includes('cachedPublic') && vac.includes('publicReadRateLimit'));
}

async function dbChecks() {
  // --- K-5: pendaftaran pending TIDAK membuat tenant/user ---
  const email = `uji-fase2-${stamp}@example.invalid`;
  const company = `Uji Fase2 ${stamp}`;
  const tenantsBefore = await masterPrisma.tenant.count();
  const started = await startCompanyRegistration({
    companyName: company,
    adminName: 'Penguji Fase2',
    adminEmail: email,
    adminPassword: 'password-uji-123',
  });
  check('K-5 startCompanyRegistration diterima (sent/smtp/send_failed)',
    ['verification_sent', 'smtp_not_configured', 'send_failed'].includes(started.outcome),
    started.outcome);
  const pending = await masterPrisma.pendingCompanyRegistration.findFirst({
    where: { adminEmail: email },
  });
  check('K-5 pending tersimpan, token hanya hash',
    !!pending && /^[0-9a-f]{64}$/.test(pending.tokenHash));
  check('K-5 emailStatus tercatat (tidak gagal diam-diam)',
    !!pending && ['SENT', 'SMTP_NOT_CONFIGURED', 'SEND_FAILED'].includes(pending.emailStatus),
    pending?.emailStatus);
  const tenantsAfter = await masterPrisma.tenant.count();
  const puAfter = await masterPrisma.platformUser.findUnique({ where: { email } });
  check('K-5 belum verifikasi = tenant TIDAK dibuat', tenantsAfter === tenantsBefore);
  check('K-5 belum verifikasi = PlatformUser TIDAK dibuat', puAfter === null);

  const wrong = await completeCompanyRegistration('token-salah-' + stamp);
  check('K-5 token verifikasi salah ditolak', !wrong.ok);
  check('K-5 token salah tidak membuat tenant',
    (await masterPrisma.tenant.count()) === tenantsBefore);
  if (pending) {
    await masterPrisma.pendingCompanyRegistration.delete({ where: { id: pending.id } });
  }

  // --- K-4: revoke menaikkan tokenVersion kedua penyimpan ---
  const pu = await masterPrisma.platformUser.create({
    data: {
      id: randomUUID(),
      email: `uji-fase2-revoke-${stamp}@example.invalid`,
      name: 'Uji Revoke',
      status: 'ACTIVE',
    },
  });
  try {
    await revokeAllSessions({ userId: pu.id, email: pu.email });
    const after = await masterPrisma.platformUser.findUnique({ where: { id: pu.id } });
    check('K-4 revokeAllSessions menaikkan tokenVersion master',
      (after?.tokenVersion ?? 0) >= 1, String(after?.tokenVersion));
  } finally {
    await masterPrisma.platformUser.delete({ where: { id: pu.id } }).catch(() => {});
  }

  // --- K-12: tidak ada token UUID plaintext tersisa di penyimpan ---
  const uuidRe = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  const statusPlain = await masterPrisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT count(*) AS n FROM "TenantRegistration" WHERE "statusToken" ~ '${uuidRe}'`,
  );
  check('K-12 statusToken master semua hash', Number(statusPlain[0].n) === 0,
    String(statusPlain[0].n));
  const esignPlain = await legacyPrisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT count(*) AS n FROM "EsignSigner" WHERE "accessToken" ~ '${uuidRe}'`,
  );
  const meetPlain = await legacyPrisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT count(*) AS n FROM "MeetingGuestToken" WHERE "accessToken" ~ '${uuidRe}'`,
  );
  check('K-12 accessToken E-Sign legacy semua hash', Number(esignPlain[0].n) === 0);
  check('K-12 accessToken MEET legacy semua hash', Number(meetPlain[0].n) === 0);
}

async function http() {
  const base = process.env.BASE_URL;
  if (!base) {
    console.log('SKIP  HTTP (BASE_URL tidak diisi)');
    return;
  }
  // K-26 header nyata + K-27 cache/no-count
  let res = await fetch(`${base}/login`);
  check('K-26 HTTP nosniff', res.headers.get('x-content-type-options') === 'nosniff');
  check('K-26 HTTP frame SAMEORIGIN', res.headers.get('x-frame-options') === 'SAMEORIGIN');
  check('K-26 HTTP CSP frame-ancestors',
    (res.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'self'"));
  check('K-26 HTTP HSTS', (res.headers.get('strict-transport-security') ?? '').includes('max-age='));
  res = await fetch(`${base}/api/public/vacancies`);
  const vacBody: any = await res.json().catch(() => ({}));
  check('K-27 HTTP vacancies 200 + Cache-Control',
    res.status === 200 && (res.headers.get('cache-control') ?? '').includes('max-age=60'),
    `${res.status} ${res.headers.get('cache-control')}`);
  check('K-27 HTTP vacancies tanpa _count',
    !(vacBody?.data?.items ?? []).some((i: any) => '_count' in i));
  res = await fetch(`${base}/api/public/pricing`);
  check('K-27 HTTP pricing cache header',
    res.status === 200 && (res.headers.get('cache-control') ?? '').includes('max-age=60'));
  // K-5 verify-email token salah -> 400, bukan provisioning
  res = await fetch(`${base}/api/public/verify-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'token-salah-' + stamp }),
  });
  check('K-5 HTTP verify-email token salah -> 400', res.status === 400, `dapat ${res.status}`);

  // --- K-4 HTTP: JWT lama ditolak sesudah tokenVersion naik ---
  const tenant = await masterPrisma.tenant.findFirst({
    where: { companyName: 'WOORK.ID', tenantStatus: 'ACTIVE' },
    select: { id: true, tenantCode: true },
  });
  if (!tenant) {
    check('K-4 HTTP tenant WOORK.ID ditemukan', false);
    return;
  }
  const db: any = await getTenantClientForCode(tenant.tenantCode);
  const role = await db.role.findFirst({ where: { name: 'VIEWER' } });
  const user = await db.user.create({
    data: {
      name: 'Uji Fase2 Revoke',
      email: `uji-fase2-http-${stamp}@example.invalid`,
      status: 'ACTIVE',
    },
  });
  await masterPrisma.platformUser.create({
    data: { id: user.id, email: user.email, name: user.name, status: 'ACTIVE' },
  });
  const membership = await db.membership.create({
    data: { userId: user.id, organizationId: tenant.id, roleId: role.id, status: 'ACTIVE' },
  });
  try {
    const { encode } = await import('next-auth/jwt');
    const mkCookie = async (tokenVersion: number) => {
      const parts: string[] = [];
      for (const name of ['__Secure-authjs.session-token', 'authjs.session-token']) {
        const jwt = await encode({
          token: {
            sub: user.id, email: user.email, name: user.name,
            organizationId: tenant.id, organizationName: 'WOORK.ID',
            role: 'VIEWER', isSuperAdmin: false, loginDoor: 'office',
            tenantCode: tenant.tenantCode, tenantId: tenant.id,
            tenantStatus: 'ACTIVE', tokenVersion, _permAt: Date.now(),
          } as any,
          secret: process.env.AUTH_SECRET as string,
          salt: name,
        });
        parts.push(`${name}=${jwt}`);
      }
      return parts.join('; ');
    };
    const cookieV0 = await mkCookie(0);
    res = await fetch(`${base}/api/settings`, { headers: { cookie: cookieV0 } });
    check('K-4 HTTP sesi versi cocok diterima (bukan 401)', res.status !== 401,
      `dapat ${res.status}`);
    // Logout lewat rute resmi -> tokenVersion naik -> cookie lama mati.
    res = await fetch(`${base}/api/auth/logout`, {
      headers: { cookie: cookieV0 }, redirect: 'manual',
    });
    check('K-4 HTTP logout redirect', res.status === 303, `dapat ${res.status}`);
    const pu = await masterPrisma.platformUser.findUnique({ where: { id: user.id } });
    check('K-4 HTTP logout menaikkan tokenVersion', (pu?.tokenVersion ?? 0) >= 1);
    res = await fetch(`${base}/api/settings`, { headers: { cookie: cookieV0 } });
    check('K-4 HTTP cookie lama sesudah logout -> 401', res.status === 401,
      `dapat ${res.status}`);
    // Sesi baru dengan versi terbaru diterima lagi.
    const cookieNew = await mkCookie(pu?.tokenVersion ?? 1);
    res = await fetch(`${base}/api/settings`, { headers: { cookie: cookieNew } });
    check('K-4 HTTP sesi versi terbaru diterima', res.status !== 401, `dapat ${res.status}`);
  } finally {
    await db.membership.delete({ where: { id: membership.id } }).catch(() => {});
    await masterPrisma.platformUser.delete({ where: { id: user.id } }).catch(() => {});
    await db.user.delete({ where: { id: user.id } }).catch(() => {});
  }
}

async function main() {
  await unit();
  await dbChecks();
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
    await legacyPrisma.$disconnect().catch(() => {});
  });
