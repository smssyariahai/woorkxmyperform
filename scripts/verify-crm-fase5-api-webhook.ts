/**
 * Verifikasi CRM Fase 5 — API publik + webhook keluar (2026-12-11).
 * Service-level di DB tenant staging (org asli WOORK.ID dengan data uji
 * ber-stamp unik, dibersihkan di finally; tenant kedua untuk lintas
 * tenant) + transport webhook palsu untuk signature/retry/SSRF.
 * Mode HTTP live: tambahkan --http (server harus jalan di :3000).
 * Jalankan: npx tsx --env-file=.env scripts/verify-crm-fase5-api-webhook.ts [--http]
 */
import { createHmac } from 'node:crypto';
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import {
  isPublicIp,
  parseApiKey,
  parsePagination,
  parseScopes,
  parseWebhookEvents,
  validateWebhookUrl,
} from '../lib/crm/public-api-meta';
import {
  authenticatePublicApi,
  generateApiKey,
  hashApiSecret,
  publicApiRateLimiter,
  readPublicApiJsonBody,
} from '../lib/crm/public-api';
import {
  createPublicCustomer,
  createPublicDeal,
  createPublicLead,
  getPublicCustomer,
  listPublicCustomers,
  updatePublicCustomer,
  updatePublicDeal,
  updatePublicLead,
  PublicCrmError,
} from '../lib/crm/public-crm';
import {
  attemptWebhookDelivery,
  createPinnedHttpsTransport,
  emitCrmWebhookEvent,
  encryptWebhookSecret,
  generateWebhookSecret,
  sendTestWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  webhookSecretPrefix,
} from '../lib/crm/webhooks';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const phone = `0812${String(Date.now()).slice(-8)}`;
let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

function reqWithKey(key: string | null, ip = '203.0.113.9', path = '/api/public/v1/customers'): Request {
  return new Request(`http://localhost${path}`, {
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      'x-forwarded-for': ip,
    },
  });
}

async function main() {
  const httpMode = process.argv.includes('--http');
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const tenant = await masterPrisma.tenant.findUnique({
    where: { tenantCode: WOORK_CODE },
    select: { id: true },
  });
  const ORG = tenant!.id;
  const otherTenant = await masterPrisma.tenant.findFirst({
    where: { tenantStatus: 'ACTIVE', tenantCode: { not: WOORK_CODE } },
    select: { id: true, tenantCode: true },
    orderBy: { createdAt: 'asc' },
  });
  const dbB: any = otherTenant ? await getTenantClientForCode(otherTenant.tenantCode) : null;

  const createdCustomerIds: string[] = [];
  const createdKeyIds: string[] = [];
  const createdSubIds: string[] = [];

  async function makeKey(scopes: string[], opts: { expiresAt?: Date; revoked?: boolean } = {}) {
    const g = generateApiKey(WOORK_CODE);
    const row = await db.crmApiKey.create({
      data: {
        organizationId: ORG,
        name: `Uji Fase5 ${stamp}`,
        keyPrefix: g.keyPrefix,
        keyHash: g.keyHash,
        scopes,
        createdById: 'verify-script',
        expiresAt: opts.expiresAt ?? null,
        revokedAt: opts.revoked ? new Date() : null,
      },
    });
    createdKeyIds.push(row.id);
    return { ...g, id: row.id };
  }

  try {
    await runWithTenant(WOORK_CODE, async () => {
      // ---------- A. Aturan murni ----------
      check('Scope valid diterima, tak dikenal/kosong ditolak',
        parseScopes(['customers:read', 'customers:read'])?.length === 1 &&
        parseScopes(['admin:all']) === null && parseScopes([]) === null && parseScopes('x') === null);
      check('Peristiwa webhook valid/tidak valid',
        parseWebhookEvents(['customer.created'])?.length === 1 &&
        parseWebhookEvents(['customer.deleted']) === null);
      const g0 = generateApiKey(WOORK_CODE);
      const parsed = parseApiKey(g0.plaintext);
      check('Format key wk1.<tenant>.<keyId>.<secret 43> ter-parse, hash cocok',
        !!parsed && parsed.tenantCode === WOORK_CODE && hashApiSecret(parsed.secret) === g0.keyHash &&
        parseApiKey('wk1.salah') === null && parseApiKey(null) === null);
      check('Pagination: default 25, maks 100, invalid ditolak',
        parsePagination(new URLSearchParams(''))?.perPage === 25 &&
        parsePagination(new URLSearchParams('per_page=101')) === null &&
        parsePagination(new URLSearchParams('page=0')) === null);
      check('IP publik vs privat/metadata/loopback/CGNAT/multicast',
        isPublicIp('8.8.8.8') && !isPublicIp('127.0.0.1') && !isPublicIp('10.0.0.5') &&
        !isPublicIp('172.16.0.1') && !isPublicIp('192.168.1.1') && !isPublicIp('169.254.169.254') &&
        !isPublicIp('100.64.0.1') && !isPublicIp('224.0.0.1') && !isPublicIp('0.0.0.0') &&
        !isPublicIp('::1') && !isPublicIp('fe80::1') && !isPublicIp('fd00::1') &&
        !isPublicIp('::ffff:127.0.0.1') && isPublicIp('2606:4700:4700::1111'));
      check('URL webhook: https publik ok; http/localhost/privat/port lain/kredensial ditolak',
        validateWebhookUrl('https://hooks.contoh.com/woork').ok &&
        !validateWebhookUrl('http://hooks.contoh.com/woork').ok &&
        !validateWebhookUrl('https://localhost/woork').ok &&
        !validateWebhookUrl('https://127.0.0.1/woork').ok &&
        !validateWebhookUrl('https://169.254.169.254/latest/meta-data').ok &&
        !validateWebhookUrl('https://hooks.contoh.com:8443/woork').ok &&
        !validateWebhookUrl('https://user:pass@hooks.contoh.com/woork').ok &&
        !validateWebhookUrl('https://intranet/woork').ok &&
        !validateWebhookUrl('https://app.internal/woork').ok);
      const secret0 = generateWebhookSecret();
      const sig = signWebhookPayload(secret0, 1700000000, '{"a":1}');
      check('Signature HMAC valid, body diubah/timestamp basi ditolak',
        verifyWebhookSignature(secret0, sig, '{"a":1}', 1700000100) &&
        !verifyWebhookSignature(secret0, sig, '{"a":2}', 1700000100) &&
        !verifyWebhookSignature(secret0, sig, '{"a":1}', 1700001000) &&
        !verifyWebhookSignature('whsec_salah', sig, '{"a":1}', 1700000100));

      // ---------- B. Auth API key ----------
      publicApiRateLimiter.reset();
      const full = await makeKey(['customers:read', 'customers:write', 'leads:read', 'leads:write', 'deals:read', 'deals:write']);
      const readOnly = await makeKey(['customers:read']);
      const expired = await makeKey(['customers:read'], { expiresAt: new Date(Date.now() - 1000) });
      const revoked = await makeKey(['customers:read'], { revoked: true });

      const okAuth = await authenticatePublicApi(reqWithKey(full.plaintext), 'customers:write');
      check('Key sah + scope cukup = konteks tenant benar',
        okAuth.ok && okAuth.ctx.organizationId === ORG && okAuth.ctx.tenantCode === WOORK_CODE);
      const noKey = await authenticatePublicApi(reqWithKey(null), 'customers:read');
      check('Tanpa key = 401 generik', !noKey.ok && noKey.response.status === 401);
      const fakeKey = await authenticatePublicApi(
        reqWithKey(`wk1.${WOORK_CODE}.AAAAAAAAAAAA.${'A'.repeat(43)}`), 'customers:read');
      check('Key palsu = 401 generik sama', !fakeKey.ok && fakeKey.response.status === 401);
      const wrongSecret = await authenticatePublicApi(
        reqWithKey(full.plaintext.slice(0, -1) + (full.plaintext.endsWith('A') ? 'B' : 'A')), 'customers:read');
      check('Secret salah 1 karakter = 401', !wrongSecret.ok && wrongSecret.response.status === 401);
      const expAuth = await authenticatePublicApi(reqWithKey(expired.plaintext), 'customers:read');
      check('Key kedaluwarsa = 401', !expAuth.ok && expAuth.response.status === 401);
      const revAuth = await authenticatePublicApi(reqWithKey(revoked.plaintext), 'customers:read');
      check('Key dicabut = 401', !revAuth.ok && revAuth.response.status === 401);
      const scopeAuth = await authenticatePublicApi(reqWithKey(readOnly.plaintext), 'customers:write');
      check('Scope kurang = 403 INSUFFICIENT_SCOPE', !scopeAuth.ok && scopeAuth.response.status === 403);
      if (otherTenant) {
        const cross = full.plaintext.replace(WOORK_CODE, otherTenant.tenantCode);
        const crossAuth = await authenticatePublicApi(reqWithKey(cross), 'customers:read');
        check('Key tenant A diarahkan ke tenant B = 401 (hash tak cocok di DB B)',
          !crossAuth.ok && crossAuth.response.status === 401);
      } else {
        check('Key tenant A diarahkan ke tenant B = 401', false, 'tenant kedua tidak ada');
      }
      const stored = await db.crmApiKey.findUnique({ where: { id: full.id } });
      check('DB hanya menyimpan hash+prefix, plaintext tidak ada di baris',
        stored.keyHash === full.keyHash && !JSON.stringify(stored).includes(full.plaintext.split('.')[3]));

      // Rate limit per key+IP (60/menit)
      publicApiRateLimiter.reset();
      let lastStatus = 0;
      for (let i = 0; i < 62; i++) {
        const r = await authenticatePublicApi(reqWithKey(readOnly.plaintext, '198.51.100.7'), 'customers:read');
        lastStatus = r.ok ? 200 : r.response.status;
      }
      check('Rate limit key+IP: permintaan ke-62 = 429', lastStatus === 429, `status=${lastStatus}`);
      publicApiRateLimiter.reset();

      // Body guard
      const bigBody = new Request('http://localhost/api/public/v1/customers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'x'.repeat(40000) }),
      });
      const bigRead = await readPublicApiJsonBody(bigBody);
      check('Body >32KB = 413', !bigRead.ok && bigRead.response.status === 413);
      const wrongCt = new Request('http://localhost/api/public/v1/customers', {
        method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}',
      });
      const ctRead = await readPublicApiJsonBody(wrongCt);
      check('Content-type bukan JSON = 415', !ctRead.ok && ctRead.response.status === 415);

      if (!okAuth.ok) throw new Error('auth konteks gagal, berhenti');
      const ctx = okAuth.ctx;

      // ---------- C. CRUD pelanggan/lead/deal ----------
      const cust = await createPublicCustomer(ctx, {
        name: `Uji API ${stamp}`, phone, email: `uji-${stamp}@contoh.com`,
        companyName: `PT Uji API ${stamp}`, source: 'API Uji', tags: [`uji-${stamp}`],
      });
      createdCustomerIds.push(cust.id);
      check('Buat pelanggan via API: company tertaut, label, stage Baru',
        cust.company === `PT Uji API ${stamp}` && !!cust.companyId &&
        !!cust.tags?.includes(`uji-${stamp}`) && cust.stage === 'Baru');
      let dupStatus = 0;
      try {
        await createPublicCustomer(ctx, { name: 'Duplikat', phone });
      } catch (e: any) { dupStatus = e instanceof PublicCrmError ? e.status : 0; }
      check('Duplikat telepon = 409 peringatan', dupStatus === 409);
      const list = await listPublicCustomers(ctx, new URLSearchParams(`q=${stamp}`), 1, 25);
      check('Daftar pelanggan filter q menemukan data uji', list.items.some((c: any) => c.id === cust.id));
      const detail = await getPublicCustomer(ctx, cust.id);
      check('Detail pelanggan + customValues array', !!detail && Array.isArray(detail.customValues));
      if (dbB && otherTenant) {
        const ctxB: any = { ...ctx, client: dbB, organizationId: otherTenant.id, tenantCode: otherTenant.tenantCode };
        const crossRead = await getPublicCustomer(ctxB, cust.id);
        check('Lintas tenant: pelanggan A tidak terbaca dari konteks B', crossRead === null);
      }
      const updated = await updatePublicCustomer(ctx, cust.id, { stage: 'Dihubungi' });
      const leadAfterStage = await db.lead.findUnique({ where: { customerId: cust.id }, include: { stage: true } });
      check('Ubah stage pelanggan -> lead pipeline ikut (Dihubungi)',
        updated?.stage === 'Dihubungi' && leadAfterStage?.stage?.name === 'Dihubungi');
      let leadDup = 0;
      try { await createPublicLead(ctx, { customerId: cust.id }); }
      catch (e: any) { leadDup = e instanceof PublicCrmError ? e.status : 0; }
      check('Lead kedua untuk pelanggan sama = 409', leadDup === 409);
      const stages = await db.leadStage.findMany({ where: { organizationId: ORG }, orderBy: { order: 'asc' } });
      const proposal = stages.find((s: any) => s.name === 'Proposal');
      const leadMoved = await updatePublicLead(ctx, leadAfterStage.id, { stageId: proposal.id, value: 5000000 });
      const custAfterLead = await db.customer.findUnique({ where: { id: cust.id }, select: { stage: true } });
      check('Pindah stage lead -> Customer.stage cermin (Proposal) + value',
        leadMoved?.stage === 'Proposal' && custAfterLead?.stage === 'Proposal' && leadMoved?.value === 5000000);
      const cust2 = await createPublicCustomer(ctx, { name: `Uji Lead ${stamp}`, phone: `0813${String(Date.now()).slice(-8)}` });
      createdCustomerIds.push(cust2.id);
      const lead2 = await createPublicLead(ctx, { customerId: cust2.id, value: 1000000 });
      check('Buat lead eksplisit dari pelanggan', !!lead2.id && lead2.customerId === cust2.id);
      const deal = await createPublicDeal(ctx, { customerId: cust.id, title: `Deal Uji ${stamp}`, value: 7500000 });
      check('Buat deal via API', !!deal?.id && deal.status === 'OPEN' && deal.value === 7500000);
      const dealWon = await updatePublicDeal(ctx, deal!.id, { status: 'WON' });
      check('Deal -> WON', dealWon?.status === 'WON');
      let badOwner = 0;
      try { await createPublicCustomer(ctx, { name: 'Owner Palsu', ownerId: 'bukan-anggota' }); }
      catch (e: any) { badOwner = e instanceof PublicCrmError ? e.status : 0; }
      check('Owner bukan anggota aktif = 422', badOwner === 422);
      let badStage = 0;
      try { await updatePublicCustomer(ctx, cust.id, { stage: 'TahapNgawur' }); }
      catch (e: any) { badStage = e instanceof PublicCrmError ? e.status : 0; }
      check('Stage tak dikenal = 422', badStage === 422);

      // ---------- D. Webhook: signature, retry, SSRF, disable ----------
      const whSecret = generateWebhookSecret();
      const sub = await db.crmWebhookSubscription.create({
        data: {
          organizationId: ORG,
          name: `Uji Webhook ${stamp}`,
          url: 'https://hooks.contoh.com/woork',
          events: ['customer.created', 'customer.stage_changed'],
          secretEncrypted: encryptWebhookSecret(whSecret),
          secretPrefix: webhookSecretPrefix(whSecret),
          createdById: 'verify-script',
        },
      });
      createdSubIds.push(sub.id);
      check('Secret webhook tersimpan terenkripsi (bukan plaintext)',
        !sub.secretEncrypted.includes(whSecret) && sub.secretPrefix === whSecret.slice(0, 12));

      const captured: Array<{ headers: Record<string, string>; body: string }> = [];
      const okTransport = async (args: any) => { captured.push(args); return { statusCode: 200 }; };
      const deliveryIds = await emitCrmWebhookEvent(db, ORG, 'customer.created',
        { customer: { id: cust.id, name: cust.name } },
        { transport: okTransport, awaitDelivery: true });
      const delivered = deliveryIds.length
        ? await db.crmWebhookDelivery.findUnique({ where: { id: deliveryIds[0] } })
        : null;
      check('Event nyata -> delivery SUCCESS + log tercatat',
        delivered?.status === 'SUCCESS' && delivered.attempts === 1);
      const sigHeader = captured[0]?.headers['X-Woork-Signature'] ?? '';
      check('Header signature valid terhadap body terkirim',
        captured.length === 1 && verifyWebhookSignature(whSecret, sigHeader, captured[0].body) &&
        captured[0].headers['X-Woork-Event-Type'] === 'customer.created');
      const expectedMac = createHmac('sha256', whSecret)
        .update(`${sigHeader.split(',')[0].slice(2)}.${captured[0].body}`).digest('hex');
      check('Signature = HMAC-SHA256("<t>.<body>")', sigHeader.endsWith(expectedMac));

      // Retry: gagal 500 -> FAILED + nextAttemptAt, lalu sukses saat drain manual
      let callNo = 0;
      const flaky = async () => ({ statusCode: ++callNo === 1 ? 500 : 200 });
      const retryIds = await emitCrmWebhookEvent(db, ORG, 'customer.stage_changed',
        { customer: { id: cust.id }, fromStage: 'Baru', toStage: 'Dihubungi' },
        { transport: flaky, awaitDelivery: true });
      const afterFail = await db.crmWebhookDelivery.findUnique({ where: { id: retryIds[0] } });
      check('HTTP 500 penerima -> FAILED + jadwal retry',
        afterFail?.status === 'FAILED' && !!afterFail.nextAttemptAt && afterFail.attempts === 1);
      const retryStatus = await attemptWebhookDelivery(db, retryIds[0], { transport: flaky });
      const afterRetry = await db.crmWebhookDelivery.findUnique({ where: { id: retryIds[0] } });
      check('Retry berikutnya sukses', retryStatus === 'SUCCESS' && afterRetry?.attempts === 2);

      // Redirect tidak diikuti
      const redirectIds = await emitCrmWebhookEvent(db, ORG, 'customer.created',
        { customer: { id: cust.id } },
        { transport: async () => ({ statusCode: 302 }), awaitDelivery: true });
      const redirectRow = await db.crmWebhookDelivery.findUnique({ where: { id: redirectIds[0] } });
      check('Redirect 302 = gagal (tidak diikuti)', redirectRow?.status === 'FAILED' &&
        String(redirectRow.lastError).includes('redirect'));

      // SSRF transport produksi dengan resolver suntikan
      const ssrfPrivate = createPinnedHttpsTransport(async () => [{ address: '127.0.0.1', family: 4 }]);
      let ssrfBlocked = false;
      try {
        await ssrfPrivate({ url: 'https://hooks.contoh.com/x', body: '{}', headers: {}, timeoutMs: 1000 });
      } catch { ssrfBlocked = true; }
      check('SSRF: hostname me-resolve ke 127.0.0.1 ditolak sebelum koneksi', ssrfBlocked);
      const ssrfMetadata = createPinnedHttpsTransport(async () => [{ address: '169.254.169.254', family: 4 }]);
      let metadataBlocked = false;
      try {
        await ssrfMetadata({ url: 'https://hooks.contoh.com/x', body: '{}', headers: {}, timeoutMs: 1000 });
      } catch { metadataBlocked = true; }
      check('SSRF: metadata cloud 169.254.169.254 ditolak', metadataBlocked);
      const ssrfMixed = createPinnedHttpsTransport(async () => [
        { address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 },
      ]);
      let mixedBlocked = false;
      try {
        await ssrfMixed({ url: 'https://hooks.contoh.com/x', body: '{}', headers: {}, timeoutMs: 1000 });
      } catch { mixedBlocked = true; }
      check('SSRF: campuran IP publik+privat ditolak (semua wajib publik)', mixedBlocked);

      // DEAD setelah 6 percobaan + disable setelah 5 DEAD beruntun
      const subDead = await db.crmWebhookSubscription.create({
        data: {
          organizationId: ORG, name: `Uji Dead ${stamp}`, url: 'https://hooks.contoh.com/dead',
          events: ['deal.created'], secretEncrypted: encryptWebhookSecret(generateWebhookSecret()),
          secretPrefix: 'whsec_uji', createdById: 'verify-script', failureCount: 4,
        },
      });
      createdSubIds.push(subDead.id);
      const failTransport = async () => ({ statusCode: 503 });
      const deadIds = await emitCrmWebhookEvent(db, ORG, 'deal.created',
        { deal: { id: deal!.id } }, { transport: failTransport, awaitDelivery: true });
      let deadStatus = '';
      for (let i = 0; i < 6; i++) {
        deadStatus = await attemptWebhookDelivery(db, deadIds[0], { transport: failTransport });
        if (deadStatus === 'DEAD') break;
      }
      const subAfter = await db.crmWebhookSubscription.findUnique({ where: { id: subDead.id } });
      check('6 percobaan gagal -> DEAD; DEAD ke-5 beruntun menonaktifkan subscription',
        deadStatus === 'DEAD' && subAfter?.isActive === false && subAfter.failureCount === 5);

      const testResult = await sendTestWebhook(db, ORG, sub.id, { transport: okTransport });
      check('Kirim uji webhook sukses', testResult?.status === 'SUCCESS');

      // Log akses tercatat tanpa key mentah
      const { logPublicApiAccess } = await import('../lib/crm/public-api');
      await logPublicApiAccess(ctx, reqWithKey(full.plaintext), 200, 'customers:read');
      const logs = await db.crmApiAccessLog.findMany({ where: { apiKeyId: full.id } });
      check('Log akses tercatat, tanpa secret key',
        logs.length >= 1 && !JSON.stringify(logs).includes(full.plaintext.split('.')[3]));

      // ---------- E. HTTP live (opsional) ----------
      if (httpMode) {
        const base = 'http://localhost:3000';
        const h = { authorization: `Bearer ${full.plaintext}`, 'content-type': 'application/json' };
        const listRes = await fetch(`${base}/api/public/v1/customers?per_page=5`, { headers: h });
        const listJson: any = await listRes.json().catch(() => ({}));
        check('HTTP: GET customers 200 + bentuk {success,data}',
          listRes.status === 200 && listJson.success === true && Array.isArray(listJson.data.items));
        const noAuthRes = await fetch(`${base}/api/public/v1/customers`);
        check('HTTP: tanpa key 401', noAuthRes.status === 401);
        const scopeRes = await fetch(`${base}/api/public/v1/customers`, {
          method: 'POST',
          headers: { authorization: `Bearer ${readOnly.plaintext}`, 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Tidak Boleh' }),
        });
        check('HTTP: scope read-only POST 403', scopeRes.status === 403);
        const idem = `uji-${stamp}-idem`;
        const createBody = JSON.stringify({ name: `Uji HTTP ${stamp}`, phone: `0814${String(Date.now()).slice(-8)}` });
        const c1 = await fetch(`${base}/api/public/v1/customers`, {
          method: 'POST', headers: { ...h, 'idempotency-key': idem }, body: createBody,
        });
        const c1j: any = await c1.json().catch(() => ({}));
        if (c1j.data?.id) createdCustomerIds.push(c1j.data.id);
        const c2 = await fetch(`${base}/api/public/v1/customers`, {
          method: 'POST', headers: { ...h, 'idempotency-key': idem }, body: createBody,
        });
        const c2j: any = await c2.json().catch(() => ({}));
        check('HTTP: POST 201 + idempotency retry mengembalikan pelanggan sama',
          c1.status === 201 && c2.status === 201 && c1j.data?.id === c2j.data?.id);
        const c3 = await fetch(`${base}/api/public/v1/customers`, {
          method: 'POST', headers: { ...h, 'idempotency-key': idem },
          body: JSON.stringify({ name: 'Beda Isi' }),
        });
        check('HTTP: Idempotency-Key sama body beda = 409', c3.status === 409);
        const patchRes = await fetch(`${base}/api/public/v1/customers/${cust.id}`, {
          method: 'PATCH', headers: h, body: JSON.stringify({ interest: 'Uji HTTP' }),
        });
        check('HTTP: PATCH pelanggan 200', patchRes.status === 200);
        const bigRes = await fetch(`${base}/api/public/v1/customers`, {
          method: 'POST', headers: h, body: JSON.stringify({ name: 'x'.repeat(40000) }),
        });
        check('HTTP: body besar 413', bigRes.status === 413);
        const tenantSpoof = await fetch(`${base}/api/public/v1/customers`, {
          headers: { ...h, 'x-tenant-code': otherTenant?.tenantCode ?? 'woork_t_00000000' },
        });
        const spoofJson: any = await tenantSpoof.json().catch(() => ({}));
        check('HTTP: header x-tenant-code palsu diabaikan (tetap tenant key)',
          tenantSpoof.status === 200 && spoofJson.success === true);
      }
    });
  } finally {
    // Bersihkan semua data uji.
    for (const subId of createdSubIds) {
      await db.crmWebhookDelivery.deleteMany({ where: { subscriptionId: subId } }).catch(() => {});
      await db.crmWebhookSubscription.deleteMany({ where: { id: subId } }).catch(() => {});
    }
    for (const keyId of createdKeyIds) {
      await db.crmApiAccessLog.deleteMany({ where: { apiKeyId: keyId } }).catch(() => {});
      await db.crmApiIdempotency.deleteMany({ where: { apiKeyId: keyId } }).catch(() => {});
      await db.crmApiKey.deleteMany({ where: { id: keyId } }).catch(() => {});
    }
    for (const custId of createdCustomerIds) {
      await db.activity.deleteMany({ where: { customerId: custId } }).catch(() => {});
      await db.crmStageEvent.deleteMany({ where: { customerId: custId } }).catch(() => {});
      await db.customer.deleteMany({ where: { id: custId } }).catch(() => {});
    }
    await db.company.deleteMany({ where: { organizationId: ORG, name: `PT Uji API ${stamp}` } }).catch(() => {});
    await db.tag.deleteMany({ where: { organizationId: ORG, name: `uji-${stamp}` } }).catch(() => {});
    await db.auditLog.deleteMany({
      where: { organizationId: ORG, description: { contains: stamp } },
    }).catch(() => {});
    await masterPrisma.$disconnect().catch(() => {});
  }
  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('verify gagal:', e);
  process.exit(1);
});
