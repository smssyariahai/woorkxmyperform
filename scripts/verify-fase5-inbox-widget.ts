/**
 * Verifikasi Inbox Fase 5 — live chat widget website + pre-chat form
 * (2026-12-11). Service-level di DB tenant staging dengan
 * organizationId uji terisolasi (data asli tidak disentuh; dihapus di
 * finally) + tenant kedua untuk uji lintas tenant.
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase5-inbox-widget.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import {
  defaultWidgetSettings,
  isOriginAllowed,
  normalizeOrigin,
  validatePrechat,
  validateVisitorMessage,
  validateWidgetSettings,
  widgetAllowedOrigins,
  widgetSettingsFromRow,
} from '../lib/inbox/website-widget-meta';
import {
  authenticateWidgetSession,
  createWidgetSession,
  endWidgetSession,
  FixedWindowRateLimiter,
  getWidgetContext,
  hashIp,
  hashWidgetToken,
  listWidgetMessages,
  logWidgetAbuse,
  publicWidgetConfig,
  resolveWidgetTenant,
  sendWidgetMessage,
} from '../lib/inbox/website-widget';
import { gateWidgetRequest } from '../lib/inbox/website-widget-http';
import { createAutomationRule } from '../lib/inbox/automation';
import { defaultSchedule } from '../lib/inbox/business-hours-meta';
import { WIDGET_EMBED_JS } from '../lib/inbox/website-widget-script';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-fase5-${stamp}`;
const ORG_B = `uji-fase5b-${stamp}`;
let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function cleanupOrg(db: any, org: string) {
  const convs = await db.conversation.findMany({ where: { organizationId: org }, select: { id: true } }).catch(() => []);
  const convIds = convs.map((c: any) => c.id);
  await db.websiteWidgetAbuseLog.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.websiteVisitorSession.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.websiteWidgetSettings.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.inboxAutomationLog.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.inboxAutomationRule.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.note.deleteMany({ where: { organizationId: org } }).catch(() => {});
  if (convIds.length) {
    await db.conversationTag.deleteMany({ where: { conversationId: { in: convIds } } }).catch(() => {});
    await db.conversationMessage.deleteMany({ where: { conversationId: { in: convIds } } }).catch(() => {});
  }
  await db.conversation.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.customer.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.tag.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.channel.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.inboxSettings.deleteMany({ where: { organizationId: org } }).catch(() => {});
  await db.websiteSite.deleteMany({ where: { organizationId: org } }).catch(() => {});
}

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const otherTenant = await masterPrisma.tenant.findFirst({
    where: { tenantStatus: 'ACTIVE', tenantCode: { not: WOORK_CODE } },
    select: { tenantCode: true },
    orderBy: { createdAt: 'asc' },
  });
  const dbB: any = otherTenant ? await getTenantClientForCode(otherTenant.tenantCode) : null;

  try {
    await runWithTenant(WOORK_CODE, async () => {
      // ---------- A. Aturan murni: setting + origin ----------
      check('Default widget MATI', defaultWidgetSettings().enabled === false);
      check('Setting valid diterima + origin ternormalisasi',
        validateWidgetSettings({ enabled: true, title: 'Halo', color: '#087BFF', position: 'left', nameMode: 'REQUIRED', phoneMode: 'OFF', emailMode: 'OPTIONAL', allowedOrigins: ['www.contoh.com'] })?.allowedOrigins[0] === 'https://www.contoh.com');
      check('Setting invalid ditolak (warna/mode/origin rusak/origin http publik)',
        validateWidgetSettings({ color: 'merah' }) === null &&
        validateWidgetSettings({ nameMode: 'WAJIB' }) === null &&
        validateWidgetSettings({ allowedOrigins: ['https://x.com/path'] }) === null &&
        validateWidgetSettings({ allowedOrigins: ['http://www.contoh.com'] }) === null);
      check('Normalize origin: localhost http boleh, wildcard/path/kredensial ditolak',
        normalizeOrigin('http://localhost:3000') === 'http://localhost:3000' &&
        normalizeOrigin('https://*.contoh.com') === null &&
        normalizeOrigin('https://contoh.com/chat') === null &&
        normalizeOrigin('https://user:pass@contoh.com') === null);
      const allowed = widgetAllowedOrigins({ slug: 'toko-uji', customDomain: 'toko.com', extraOrigins: ['https://partner.com'] });
      check('Allowlist: slug woork.id + custom + www + tambahan',
        allowed.includes('https://toko-uji.woork.id') && allowed.includes('https://toko.com') &&
        allowed.includes('https://www.toko.com') && allowed.includes('https://partner.com'));
      check('Origin palsu ditolak (spoof subdomain, tanpa origin, skema http)',
        !isOriginAllowed('https://toko-uji.woork.id.evil.com', allowed) &&
        !isOriginAllowed('https://evil-toko-uji.woork.id', allowed) &&
        !isOriginAllowed(null, allowed) &&
        !isOriginAllowed('http://toko-uji.woork.id', allowed) &&
        isOriginAllowed('https://toko-uji.woork.id', allowed));

      // ---------- B. Pre-chat ----------
      const settings = { ...defaultWidgetSettings(), enabled: true };
      const preOk = validatePrechat(settings, { name: 'Budi', phone: '+62 812-3456-7890', email: 'Budi@Contoh.com' });
      check('Pre-chat valid: telepon/email ternormalisasi',
        preOk.ok && preOk.value.phoneNormalized === '081234567890' && preOk.value.emailNormalized === 'budi@contoh.com');
      check('Pre-chat invalid: nama wajib kosong, telepon rusak, email rusak',
        !validatePrechat(settings, { phone: '081234567890' }).ok &&
        !validatePrechat(settings, { name: 'Budi', phone: '123' }).ok &&
        !validatePrechat(settings, { name: 'Budi', email: 'bukan-email' }).ok);
      const preOff = validatePrechat({ nameMode: 'OFF', phoneMode: 'OFF', emailMode: 'OFF' }, { name: 'X', phone: '081234567890', email: 'a@b.com' });
      check('Field OFF: nilai dikirim diabaikan (tidak disimpan)',
        preOff.ok && preOff.value.name === null && preOff.value.phone === null && preOff.value.email === null);
      check('Pesan pengunjung: kosong/terlalu panjang ditolak, XSS lolos sebagai teks',
        !validateVisitorMessage({ body: '   ' }).ok &&
        !validateVisitorMessage({ body: 'x'.repeat(2001) }).ok &&
        validateVisitorMessage({ body: '<script>alert(1)</script>' }).ok);

      // ---------- C. Sesi + token ----------
      await db.websiteWidgetSettings.create({
        data: { organizationId: ORG, enabled: true, title: 'Chat Uji', allowedOrigins: ['https://partner-uji.com'] },
      });
      await db.websiteSite.create({
        data: { organizationId: ORG, name: 'Situs Uji', customDomain: 'uji-toko.com', isPublished: true },
      });
      const ctx = await getWidgetContext(db, ORG, 'toko-uji');
      check('Konteks widget: setting + allowlist custom/extra + online default',
        ctx.settings.enabled && ctx.settings.title === 'Chat Uji' &&
        ctx.allowedOrigins.includes('https://uji-toko.com') &&
        ctx.allowedOrigins.includes('https://partner-uji.com') && ctx.online === true);
      const pub = publicWidgetConfig(ctx) as any;
      check('Konfig publik tanpa data internal (org/allowlist/AI)',
        pub.title === 'Chat Uji' && !('organizationId' in pub) && !('allowedOrigins' in pub) && !('aiEnabled' in pub));

      const ipHash = hashIp('203.0.113.7');
      const s1 = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: preOk.ok ? preOk.value : (() => { throw new Error('prechat'); })(),
        origin: 'https://toko-uji.woork.id', ipHash,
      });
      const sessionRow = await db.websiteVisitorSession.findUnique({ where: { id: s1.sessionId } });
      check('Token acak 256-bit, server hanya simpan SHA-256',
        /^ww_[A-Za-z0-9_-]{43}$/.test(s1.token) &&
        sessionRow.tokenHash === createHash('sha256').update(s1.token).digest('hex') &&
        sessionRow.tokenHash !== s1.token && !JSON.stringify(sessionRow).includes(s1.token));
      const ttlDays = (s1.expiresAt.getTime() - Date.now()) / 86400000;
      check('Kedaluwarsa sesi ~30 hari', ttlDays > 29 && ttlDays <= 30);
      const cust1 = await db.customer.findUnique({ where: { id: s1.customerId } });
      const conv1 = await db.conversation.findUnique({ where: { id: s1.conversationId } });
      check('Pelanggan WEBSITE terpisah dari phone + percakapan kanal WEBSITE NEW',
        cust1.channelIdentityType === 'WEBSITE' && cust1.channelIdentity === s1.visitorId &&
        cust1.source === 'WEBSITE' && conv1.channelType === 'WEBSITE' && conv1.status === 'NEW');
      const auth1 = await authenticateWidgetSession(db, { organizationId: ORG, token: s1.token });
      check('Auth token valid terikat org+conversation+customer',
        !!auth1 && auth1.conversationId === s1.conversationId && auth1.customerId === s1.customerId);
      check('Token palsu / org lain / kosong ditolak generik',
        (await authenticateWidgetSession(db, { organizationId: ORG, token: 'ww_' + 'A'.repeat(43) })) === null &&
        (await authenticateWidgetSession(db, { organizationId: ORG_B, token: s1.token })) === null &&
        (await authenticateWidgetSession(db, { organizationId: ORG, token: s1.conversationId })) === null);

      // ---------- D. Dedup eksplisit ----------
      const sSameName = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: { name: 'Budi', phone: null, phoneNormalized: null, email: null, emailNormalized: null },
        ipHash,
      });
      check('Nama sama tanpa kontak = pengunjung berbeda (tidak tergabung)',
        sSameName.customerId !== s1.customerId && !sSameName.matchedExistingCustomer);
      const sPhoneMatch = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: { name: 'Nama Lain', phone: '081234567890', phoneNormalized: '081234567890', email: null, emailNormalized: null },
        ipHash,
      });
      const custAfterMatch = await db.customer.findUnique({ where: { id: s1.customerId } });
      check('Telepon cocok = pelanggan sama, nama lama tidak ditimpa klaim',
        sPhoneMatch.matchedExistingCustomer && sPhoneMatch.customerId === s1.customerId &&
        custAfterMatch.name === 'Budi' && sPhoneMatch.conversationId !== s1.conversationId);

      // ---------- E. Pesan dua arah + privasi ----------
      const sent1 = await sendWidgetMessage(db, {
        session: auth1!, settings: ctx.settings, text: 'Halo, mau tanya harga <b>promo</b>',
        clientMessageId: `uji-${stamp}-1`, customerName: 'Budi',
      });
      check('Kirim pesan pengunjung tersimpan CUSTOMER', sent1.ok && !sent1.duplicate);
      const dup = await sendWidgetMessage(db, {
        session: auth1!, settings: ctx.settings, text: 'Halo, mau tanya harga <b>promo</b>',
        clientMessageId: `uji-${stamp}-1`,
      });
      const custCount1 = await db.conversationMessage.count({ where: { conversationId: s1.conversationId, senderType: 'CUSTOMER' } });
      check('Retry clientMessageId idempoten (tidak ganda)', dup.ok && dup.duplicate && custCount1 === 1);
      await db.conversationMessage.create({ data: { conversationId: s1.conversationId, senderType: 'AGENT', body: 'Halo Budi, siap dibantu.' } });
      await db.conversationMessage.create({ data: { conversationId: s1.conversationId, senderType: 'SYSTEM', body: 'Catatan sistem internal rahasia' } });
      await db.note.create({ data: { organizationId: ORG, customerId: s1.customerId, conversationId: s1.conversationId, authorId: 'agen-uji', body: 'Catatan internal agen rahasia' } });
      const listed = await listWidgetMessages(db, { session: auth1! });
      check('Polling: pesan pengunjung+agen tampil, SYSTEM & catatan internal tidak bocor',
        listed.length === 2 && listed[0].from === 'visitor' && listed[1].from === 'agent' &&
        !JSON.stringify(listed).includes('rahasia'));
      const cursor = await listWidgetMessages(db, { session: auth1!, afterId: listed[0].id });
      check('Cursor after hanya pesan sesudahnya', cursor.length === 1 && cursor[0].id === listed[1].id);
      const foreignCursor = await listWidgetMessages(db, { session: auth1!, afterId: sSameName.conversationId });
      check('Cursor ID percakapan orang lain = kosong (tidak bocor)', foreignCursor.length === 0);
      const custUnread = await db.customer.findUnique({ where: { id: s1.customerId }, select: { unreadCount: true } });
      check('Unread pelanggan naik untuk Inbox agen', custUnread.unreadCount >= 1);

      // Reopen RESOLVED
      await db.conversation.update({ where: { id: s1.conversationId }, data: { status: 'RESOLVED' } });
      await sendWidgetMessage(db, { session: auth1!, settings: ctx.settings, text: 'Masih perlu bantuan', clientMessageId: `uji-${stamp}-2` });
      const convReopen = await db.conversation.findUnique({ where: { id: s1.conversationId }, select: { status: true } });
      check('Pesan baru membuka kembali RESOLVED -> NEW', convReopen.status === 'NEW');

      // ---------- F. Orkestrasi: automation > AI > jam kerja > assign ----------
      const rule = await createAutomationRule(db, ORG, 'agen-uji', {
        name: `Promo ${stamp}`, priority: 1, triggerType: 'KEYWORD', triggerValue: 'promo',
        actions: [{ type: 'reply', text: 'Promo bulan ini: gratis ongkir.' }], cooldownMinutes: 0,
      } as any);
      check('Aturan automation keyword dibuat', rule.ok);
      const sAuto = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: { name: 'Sari', phone: null, phoneNormalized: null, email: null, emailNormalized: null }, ipHash,
      });
      const authAuto = await authenticateWidgetSession(db, { organizationId: ORG, token: sAuto.token });
      const sentAuto = await sendWidgetMessage(db, {
        session: authAuto!, settings: ctx.settings, text: 'Ada promo apa?', clientMessageId: `uji-${stamp}-3`,
      });
      const autoMsgs = await listWidgetMessages(db, { session: authAuto! });
      check('Automation membalas pengunjung website (WOO tampil di polling)',
        sentAuto.ok && sentAuto.incoming?.automationReplied === true &&
        autoMsgs.some((m) => m.from === 'agent' && m.body.includes('gratis ongkir')));

      // Jam kerja: di luar jam -> away; dalam jam pesan pertama -> welcome.
      const allOff = Object.fromEntries(Object.keys(defaultSchedule()).map((d) => [d, { enabled: false, start: '08:00', end: '17:00' }]));
      await db.inboxSettings.create({
        data: {
          organizationId: ORG, enabled: true, timezone: 'Asia/Jakarta', schedule: allOff,
          welcomeEnabled: true, welcomeMessage: 'Selamat datang di jam kerja.',
          awayEnabled: true, awayMessage: 'Kami di luar jam kerja.', cooldownMinutes: 60,
        },
      });
      const ctxOffline = await getWidgetContext(db, ORG, 'toko-uji');
      check('Di luar jam kerja: config online=false', ctxOffline.online === false);
      const sAway = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: { name: 'Dedi', phone: null, phoneNormalized: null, email: null, emailNormalized: null }, ipHash,
      });
      const authAway = await authenticateWidgetSession(db, { organizationId: ORG, token: sAway.token });
      const sentAway = await sendWidgetMessage(db, {
        session: authAway!, settings: ctx.settings, text: 'Halo malam', clientMessageId: `uji-${stamp}-4`,
      });
      const awayMsgs = await listWidgetMessages(db, { session: authAway! });
      check('Auto-responder di luar jam membalas pengunjung',
        sentAway.ok && sentAway.incoming?.autoReplied === true &&
        awayMsgs.some((m) => m.body.includes('di luar jam kerja')));

      // AI opt-in: eskalasi manusia (tanpa panggil LLM) + AI mati tidak eskalasi.
      // Jam kerja dibuka dulu: di luar jam AI memang diam (gerbang Fase 3).
      const allOpen = Object.fromEntries(Object.keys(defaultSchedule()).map((d) => [d, { enabled: true, start: '00:00', end: '23:59' }]));
      await db.inboxSettings.update({ where: { organizationId: ORG }, data: { schedule: allOpen } });
      const aiSettings = { ...ctx.settings, aiEnabled: true };
      const sAi = await createWidgetSession(db, {
        organizationId: ORG, settings: aiSettings,
        prechat: { name: 'Rina', phone: null, phoneNormalized: null, email: null, emailNormalized: null }, ipHash,
      });
      const authAi = await authenticateWidgetSession(db, { organizationId: ORG, token: sAi.token });
      const sentAi = await sendWidgetMessage(db, {
        session: authAi!, settings: aiSettings, text: 'Tolong sambungkan ke admin manusia',
        clientMessageId: `uji-${stamp}-5`,
      });
      const aiConv = await db.conversation.findUnique({ where: { id: sAi.conversationId } });
      const aiMsgs = await listWidgetMessages(db, { session: authAi! });
      check('AI website opt-in: eskalasi ke tim, pesan SYSTEM tidak tampil ke pengunjung',
        sentAi.ok && sentAi.incoming?.botHandled === true &&
        aiConv.assignmentSource === 'TEAM' && aiMsgs.length === 1);
      const sNoAi = await createWidgetSession(db, {
        organizationId: ORG, settings: ctx.settings,
        prechat: { name: 'Joko', phone: null, phoneNormalized: null, email: null, emailNormalized: null }, ipHash,
      });
      const authNoAi = await authenticateWidgetSession(db, { organizationId: ORG, token: sNoAi.token });
      const sentNoAi = await sendWidgetMessage(db, {
        session: authNoAi!, settings: ctx.settings, text: 'Tolong sambungkan ke admin manusia',
        clientMessageId: `uji-${stamp}-6`,
      });
      check('AI mati (default): tidak ada eskalasi AI, jatuh ke auto-responder',
        sentNoAi.ok && sentNoAi.incoming?.botHandled === false);

      // ---------- G. Rate limit + abuse log ----------
      const limiter = new FixedWindowRateLimiter();
      const t0 = 1_700_000_000_000;
      const r1 = limiter.check('k', 2, 60000, t0);
      const r2 = limiter.check('k', 2, 60000, t0 + 1000);
      const r3 = limiter.check('k', 2, 60000, t0 + 2000);
      const r4 = limiter.check('k', 2, 60000, t0 + 61000);
      check('Rate limiter: batas jendela + reset + Retry-After',
        r1.ok && r2.ok && !r3.ok && r3.retryAfterSec > 0 && r4.ok);
      await logWidgetAbuse(db, { organizationId: ORG, kind: 'origin-rejected', ipHash, detail: 'https://evil.com' });
      const abuse = await db.websiteWidgetAbuseLog.findFirst({ where: { organizationId: ORG, kind: 'origin-rejected' } });
      check('Log abuse tersimpan tanpa token mentah/IP mentah',
        !!abuse && abuse.ipHash === ipHash && !JSON.stringify(abuse).includes(s1.token) && !JSON.stringify(abuse).includes('203.0.113.7'));

      // ---------- H. Kedaluwarsa + akhiri + widget mati ----------
      await db.websiteVisitorSession.update({ where: { id: sSameName.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      check('Token kedaluwarsa ditolak',
        (await authenticateWidgetSession(db, { organizationId: ORG, token: sSameName.token })) === null);
      await endWidgetSession(db, sPhoneMatch.sessionId);
      check('Sesi diakhiri pengunjung: token dicabut, riwayat tetap',
        (await authenticateWidgetSession(db, { organizationId: ORG, token: sPhoneMatch.token })) === null &&
        !!(await db.conversation.findUnique({ where: { id: sPhoneMatch.conversationId } })));
      const gateFake = await gateWidgetRequest(
        new Request('http://localhost/api/public/widget/config?site=slug-tidak-ada-xyz', { headers: { origin: 'https://slug-tidak-ada-xyz.woork.id' } }),
        'slug-tidak-ada-xyz',
      );
      check('Gate slug tak dikenal = null (404 generik anti-enumerasi)', gateFake === null);
      const woorkTenant = await masterPrisma.tenant.findUnique({
        where: { tenantCode: WOORK_CODE }, select: { companySlug: true },
      });
      if (woorkTenant?.companySlug) {
        const realCtx = await resolveWidgetTenant(woorkTenant.companySlug);
        check('Tenant asli ter-resolve dari slug; widget default mati di org asli',
          !!realCtx && realCtx.settings.enabled === false);
        const gateDisabled = await gateWidgetRequest(
          new Request(`http://localhost/api/public/widget/config?site=${woorkTenant.companySlug}`, {
            headers: { origin: `https://${woorkTenant.companySlug.toLowerCase()}.woork.id` },
          }),
          woorkTenant.companySlug,
        );
        check('Widget nonaktif: gate menolak walau origin benar', gateDisabled === null);
      }

      // ---------- I. Lintas tenant ----------
      if (dbB && otherTenant) {
        await dbB.websiteWidgetSettings.create({ data: { organizationId: ORG_B, enabled: true } });
        const sB = await createWidgetSession(dbB, {
          organizationId: ORG_B, settings: { ...defaultWidgetSettings(), enabled: true },
          prechat: { name: 'Tenant B', phone: null, phoneNormalized: null, email: null, emailNormalized: null },
          ipHash,
        });
        check('Token tenant B tidak bekerja di tenant A (client+org A)',
          (await authenticateWidgetSession(db, { organizationId: ORG, token: sB.token })) === null);
        check('Token tenant A tidak bekerja di tenant B',
          (await authenticateWidgetSession(dbB, { organizationId: ORG_B, token: s1.token })) === null);
        check('Token tenant B valid di tenant B sendiri',
          !!(await authenticateWidgetSession(dbB, { organizationId: ORG_B, token: sB.token })));
      } else {
        check('Tenant kedua tersedia untuk uji lintas tenant', false, 'tidak ada tenant ACTIVE lain');
      }

      // ---------- J. Embed script + wiring ----------
      check('Embed: shadow DOM + textContent, tanpa innerHTML',
        WIDGET_EMBED_JS.includes('attachShadow') && WIDGET_EMBED_JS.includes('textContent') &&
        !WIDGET_EMBED_JS.includes('innerHTML'));
      check('Embed: honeypot + localStorage token + polling + tanpa tombol lampiran palsu',
        WIDGET_EMBED_JS.includes("hp.name = 'website'") &&
        WIDGET_EMBED_JS.includes('localStorage') &&
        WIDGET_EMBED_JS.includes('/api/public/widget/messages') &&
        !/lampiran/i.test(WIDGET_EMBED_JS));
      const cardSrc = readFileSync(join(process.cwd(), 'components/channels/WebsiteWidgetCard.tsx'), 'utf8');
      const officeSrc = readFileSync(join(process.cwd(), 'app/o/[subdomain]/page.tsx'), 'utf8');
      const channelsSrc = readFileSync(join(process.cwd(), 'components/channels/ChannelsClient.tsx'), 'utf8');
      check('Wiring: kartu Saluran + snippet data-site + auto-inject situs tenant',
        channelsSrc.includes('WebsiteWidgetCard') &&
        cardSrc.includes('data-site=') && cardSrc.includes('/api/public/widget/embed.js') &&
        officeSrc.includes('WebsiteWidgetEmbed'));
      const settingsRouteSrc = readFileSync(join(process.cwd(), 'app/api/inbox/widget-settings/route.ts'), 'utf8');
      check('Setting API: SETTINGS_MANAGE + gating modul chat',
        settingsRouteSrc.includes("requirePermission('SETTINGS_MANAGE')") &&
        settingsRouteSrc.includes("requireModule(ctx, 'channels')"));

      // ---------- K. Metadata Inbox ----------
      const detail = await db.conversation.findFirst({
        where: { id: s1.conversationId, organizationId: ORG },
        include: { customer: true, channel: true },
      });
      check('Inbox: kanal WEBSITE + metadata pelanggan website tampil',
        detail.channelType === 'WEBSITE' && detail.channel?.type === 'WEBSITE' &&
        detail.customer.source === 'WEBSITE' && detail.customer.channelIdentityType === 'WEBSITE');
      check('Hash token konsisten (hashWidgetToken)', hashWidgetToken(s1.token) === sessionRow.tokenHash);
      check('Setting dari baris rusak jatuh ke default aman',
        widgetSettingsFromRow({ enabled: 'yes', color: 'x', position: 'top', nameMode: '?' }).enabled === false);
    });
  } finally {
    await cleanupOrg(db, ORG);
    if (dbB) await cleanupOrg(dbB, ORG_B);
    await masterPrisma.$disconnect().catch(() => {});
  }

  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('VERIFY GAGAL:', e);
  process.exit(1);
});
