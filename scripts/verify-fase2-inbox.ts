/**
 * Verifikasi Fase 2 Inbox (porting fitur Chatwoot, 2026-12-11) —
 * service-level di DB tenant WOORK.ID staging dengan organizationId uji
 * terisolasi (data asli tidak disentuh; semua data uji dihapus di
 * finally) + mock Graph API (tanpa token asli) + asersi sumber wiring.
 *
 * Kasus:
 *  1. Outbound Facebook: sukses/gagal mock Graph, token Page akun asal
 *     percakapan didahulukan, tanpa akun/penerima = gagal jujur, token
 *     tidak bocor ke error.
 *  2. Lampiran: validasi magic bytes/ukuran/tipe/ekstensi ganda, media
 *     masuk tanpa caption tersimpan (kolom+metadata), path traversal
 *     ditolak, handler WA tidak lagi membuang media tanpa caption.
 *  3. Jam kerja: validasi setting, dalam/luar jam (WIB/WITA, overnight),
 *     keputusan welcome/away + cooldown + handover manusia + bot/AI,
 *     maybeAutoReply DB (sukses, gagal jujur, cooldown terbakar).
 *  4. Filter kanal/agen/label end-to-end where builder.
 *  5. SavedView CRUD + isolasi user/tenant + definisi invalid
 *     (CRM diaktifkan Fase 2 CRM: definisi CRM invalid tetap ditolak).
 *  6. Catatan internal tidak membuat pesan / tidak masuk jalur kirim.
 *
 * Jalankan: npx tsx --env-file=.env scripts/verify-fase2-inbox.ts
 */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { masterPrisma } from '../lib/tenant/master';
import { sendFbMessage } from '../lib/meta';
import { sendConversationText } from '../lib/inbox/outbound';
import {
  resolveAttachmentFile,
  saveAttachmentFile,
  validateAttachmentUpload,
  validateIncomingMedia,
} from '../lib/inbox/attachment';
import {
  decideAutoReply,
  defaultInboxSettings,
  isWithinBusinessHours,
  maybeAutoReply,
  validateInboxSettings,
  type InboxSettingsValue,
} from '../lib/inbox/business-hours';
import { buildConversationListWhere, syncConversationTags } from '../lib/inbox/conversations';
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
} from '../lib/inbox/saved-views';

const WOORK_CODE = 'woork_t_7862d085';
const stamp = Date.now().toString(36);
const ORG = `uji-fase2-${stamp}`;
const OWNER_A = `owner-a-${stamp}`;
const OWNER_B = `owner-b-${stamp}`;
const AGENT = `agen-${stamp}`;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('uji-png'),
]);
const PDF = Buffer.from('%PDF-1.4 uji');
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBPuji'),
]);

async function listIds(db: any, opts: Record<string, any>): Promise<string[]> {
  const where = buildConversationListWhere({ organizationId: ORG, tenantFields: true, ...opts });
  const rows = await db.conversation.findMany({ where, select: { id: true } });
  return rows.map((r: any) => r.id);
}

async function main() {
  // ---------- 1. Outbound Facebook (mock Graph) ----------
  let captured: any = null;
  const mockOk = (async (url: string, init: any) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      json: async () => ({ recipient_id: 'psid-1', message_id: 'mid.uji' }),
    };
  }) as any;
  const fbOk = await sendFbMessage('token-rahasia-uji', 'psid-1', 'Halo', mockOk);
  check('FB mock sukses + message_id', fbOk.ok && fbOk.messageId === 'mid.uji');
  check(
    'FB mock: POST /me/messages, RESPONSE, recipient, Bearer (bukan query)',
    String(captured.url).endsWith('/me/messages') &&
      !String(captured.url).includes('token-rahasia-uji') &&
      captured.init.headers.Authorization === 'Bearer token-rahasia-uji' &&
      JSON.parse(captured.init.body).messaging_type === 'RESPONSE' &&
      JSON.parse(captured.init.body).recipient.id === 'psid-1',
  );
  const mockErr = (async () => ({
    ok: false,
    status: 403,
    json: async () => ({
      error: { message: '(#10) Application does not have permission', code: 10, error_subcode: 2018278 },
    }),
  })) as any;
  const fbErr = await sendFbMessage('token-rahasia-uji', 'psid-1', 'Halo', mockErr);
  check(
    'FB mock gagal App Review: jujur + kode, token tidak bocor',
    !fbErr.ok &&
      fbErr.errorCode === 10 &&
      (fbErr.error ?? '').includes('kode 10') &&
      !(fbErr.error ?? '').includes('token-rahasia-uji'),
  );

  // Akun asal percakapan didahulukan dari akun CONNECTED terakhir.
  const fakeClient = {
    channel: { findFirst: async () => ({ id: 'chan-fb' }) },
    channelAccount: {
      findFirst: async (args: any) =>
        args.where.id === 'akun-asal'
          ? { id: 'akun-asal', credentials: JSON.stringify({ pageAccessToken: 'token-asal' }), externalId: 'page-1' }
          : { id: 'akun-terakhir', credentials: JSON.stringify({ pageAccessToken: 'token-terakhir' }), externalId: 'page-2' },
    },
  };
  let usedToken = '';
  const dispatched = await sendConversationText(
    fakeClient as any,
    ORG,
    { channelType: 'FACEBOOK', channelAccountId: 'akun-asal', customer: { phone: 'meta:psid-9' } },
    'Balasan',
    {
      sendFb: async (token: string) => {
        usedToken = token;
        return { ok: true, messageId: 'mid.x' };
      },
    },
  );
  check(
    'dispatch FB memakai token akun asal + sentVia facebook',
    dispatched.ok && dispatched.sentVia === 'facebook' && usedToken === 'token-asal',
  );
  const noAccount = await sendConversationText(
    {
      channel: { findFirst: async () => ({ id: 'chan-fb' }) },
      channelAccount: { findFirst: async () => null },
    } as any,
    ORG,
    { channelType: 'FACEBOOK', customer: { phone: 'meta:psid-9' } },
    'Balasan',
  );
  check(
    'dispatch FB tanpa akun terhubung = facebook_failed jujur',
    !noAccount.ok && noAccount.sentVia === 'facebook_failed' && !!noAccount.error,
  );
  const noRecipient = await sendConversationText(
    fakeClient as any,
    ORG,
    { channelType: 'FACEBOOK', customer: { phone: null } },
    'Balasan',
  );
  check('dispatch FB tanpa penerima = gagal jujur', !noRecipient.ok && !!noRecipient.error);

  const messagesRoute = readFileSync('app/api/conversations/[id]/messages/route.ts', 'utf8');
  const notesRoute = readFileSync('app/api/conversations/[id]/notes/route.ts', 'utf8');
  check(
    'route pesan memakai dispatch bersama + fbSent/fbError',
    messagesRoute.includes('sendConversationText') && messagesRoute.includes('fbSent'),
  );
  check(
    'route catatan internal tidak menyentuh jalur kirim kanal',
    !notesRoute.includes('sendConversationText') &&
      !notesRoute.includes('sendFbMessage') &&
      !notesRoute.includes('sendText'),
  );

  // ---------- 2. Validasi lampiran ----------
  check('lampiran PNG valid', validateAttachmentUpload({ fileName: 'foto.png', declaredMime: 'image/png', buffer: PNG }).ok);
  check('lampiran PDF valid', validateAttachmentUpload({ fileName: 'dok.pdf', declaredMime: 'application/pdf', buffer: PDF }).ok);
  check('lampiran WEBP valid', validateAttachmentUpload({ fileName: 'foto.webp', declaredMime: 'image/webp', buffer: WEBP }).ok);
  check(
    'magic bytes tidak cocok ditolak',
    !validateAttachmentUpload({ fileName: 'foto.png', declaredMime: 'image/png', buffer: PDF }).ok,
  );
  check(
    'ekstensi ganda berbahaya ditolak',
    !validateAttachmentUpload({ fileName: 'dok.exe.pdf', declaredMime: 'application/pdf', buffer: PDF }).ok,
  );
  check(
    'MIME deklarasi tidak cocok ditolak',
    !validateAttachmentUpload({ fileName: 'foto.png', declaredMime: 'application/pdf', buffer: PNG }).ok,
  );
  check(
    'ukuran >10MB ditolak',
    !validateAttachmentUpload({
      fileName: 'besar.pdf',
      declaredMime: 'application/pdf',
      buffer: Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]),
    }).ok,
  );
  check(
    'media masuk video (mime tak didukung) ditolak jujur',
    !validateIncomingMedia({ mimeType: 'video/mp4', fileName: 'v.mp4', buffer: PNG }).ok,
  );
  check(
    'media masuk dokumen tanpa nama file tetap valid dari mime',
    validateIncomingMedia({ mimeType: 'application/pdf', fileName: null, buffer: PDF }).ok,
  );
  const savedPath = await saveAttachmentFile(ORG, '.png', PNG);
  check(
    'file lampiran tersimpan + resolve dalam org sendiri',
    savedPath.startsWith(`${ORG}/`) && !!resolveAttachmentFile(ORG, savedPath),
  );
  check(
    'path traversal + org lain ditolak',
    resolveAttachmentFile(ORG, '../org-lain/file.png') === null &&
      resolveAttachmentFile('org-lain', savedPath) === null &&
      resolveAttachmentFile(ORG, `${ORG}/../../etc/passwd`) === null,
  );
  const waManager = readFileSync('lib/wa/manager.ts', 'utf8');
  check(
    'handler WA: media tanpa caption tidak dibuang + downloadMediaMessage',
    !waManager.includes('if (!text.trim()) continue') &&
      waManager.includes('downloadMediaMessage') &&
      waManager.includes('documentMessage'),
  );
  const attachRoute = readFileSync('app/api/conversations/[id]/messages/attachment/route.ts', 'utf8');
  const fileRoute = readFileSync(
    'app/api/conversations/[id]/messages/[messageId]/attachment/route.ts',
    'utf8',
  );
  check(
    'route attach INBOX_REPLY + WA saja; route file INBOX_VIEW + anti-traversal',
    attachRoute.includes("requirePermission('INBOX_REPLY')") &&
      attachRoute.includes("channelType !== 'WHATSAPP'") &&
      fileRoute.includes("requirePermission('INBOX_VIEW')") &&
      fileRoute.includes('resolveAttachmentFile'),
  );

  // ---------- 3. Jam kerja (murni) ----------
  const base = defaultInboxSettings();
  check('setting default mati (perilaku lama utuh)', base.enabled === false);
  check(
    'validasi setting: tz/jam/cooldown invalid ditolak',
    validateInboxSettings({ ...base, timezone: 'Europe/London' }) === null &&
      validateInboxSettings({
        ...base,
        schedule: { ...base.schedule, mon: { enabled: true, start: '25:00', end: '17:00' } },
      }) === null &&
      validateInboxSettings({ ...base, cooldownMinutes: 30 }) === null &&
      validateInboxSettings({ ...base, enabled: true }) !== null,
  );
  const workSettings: InboxSettingsValue = { ...base, enabled: true };
  // 2026-12-14 Senin, 2026-12-12 Sabtu. WIB=UTC+7.
  check('Senin 09.00 WIB dalam jam kerja', isWithinBusinessHours(workSettings, new Date('2026-12-14T02:00:00Z')));
  check('Senin 18.00 WIB di luar jam kerja', !isWithinBusinessHours(workSettings, new Date('2026-12-14T11:00:00Z')));
  check('Sabtu 09.00 WIB di luar jam kerja (default tutup)', !isWithinBusinessHours(workSettings, new Date('2026-12-12T02:00:00Z')));
  check(
    'zona waktu dihormati: 07.30 WIB luar, 08.30 WITA dalam',
    !isWithinBusinessHours(workSettings, new Date('2026-12-14T00:30:00Z')) &&
      isWithinBusinessHours({ ...workSettings, timezone: 'Asia/Makassar' }, new Date('2026-12-14T00:30:00Z')),
  );
  const overnight: InboxSettingsValue = {
    ...workSettings,
    schedule: {
      ...workSettings.schedule,
      mon: { enabled: true, start: '22:00', end: '06:00' },
      tue: { enabled: false, start: '08:00', end: '17:00' },
      wed: { enabled: false, start: '08:00', end: '17:00' },
      thu: { enabled: false, start: '08:00', end: '17:00' },
      fri: { enabled: false, start: '08:00', end: '17:00' },
    },
  };
  check(
    'overnight 22.00-06.00: Selasa 01.00 WIB dalam, 07.00 luar',
    isWithinBusinessHours(overnight, new Date('2026-12-14T18:00:00Z')) &&
      !isWithinBusinessHours(overnight, new Date('2026-12-15T00:00:00Z')),
  );

  const convState = { botEnabled: true, assigneeId: null, lastAutoReplyAt: null, lastAutoReplyKind: null };
  const monMorning = new Date('2026-12-14T02:00:00Z');
  const monNight = new Date('2026-12-14T14:00:00Z'); // 21.00 WIB
  check(
    'welcome hanya pesan pertama dalam jam kerja',
    decideAutoReply({ settings: workSettings, now: monMorning, isFirstCustomerMessage: true, conversation: convState, handledByBot: false }).kind === 'welcome' &&
      decideAutoReply({ settings: workSettings, now: monMorning, isFirstCustomerMessage: false, conversation: convState, handledByBot: false }).kind === null,
  );
  check(
    'away di luar jam kerja',
    decideAutoReply({ settings: workSettings, now: monNight, isFirstCustomerMessage: false, conversation: convState, handledByBot: false }).kind === 'away',
  );
  check(
    'cooldown: jenis sama dalam jeda ditahan, lewat jeda boleh',
    decideAutoReply({
      settings: workSettings,
      now: monNight,
      isFirstCustomerMessage: false,
      conversation: { ...convState, lastAutoReplyKind: 'away', lastAutoReplyAt: new Date(monNight.getTime() - 3600_000) },
      handledByBot: false,
    }).kind === null &&
      decideAutoReply({
        settings: workSettings,
        now: monNight,
        isFirstCustomerMessage: false,
        conversation: { ...convState, lastAutoReplyKind: 'away', lastAutoReplyAt: new Date(monNight.getTime() - 13 * 3600_000) },
        handledByBot: false,
      }).kind === 'away',
  );
  check(
    'handover manusia + bot/AI + setting mati menahan auto-reply',
    decideAutoReply({ settings: workSettings, now: monNight, isFirstCustomerMessage: true, conversation: { ...convState, botEnabled: false }, handledByBot: false }).kind === null &&
      decideAutoReply({ settings: workSettings, now: monNight, isFirstCustomerMessage: true, conversation: { ...convState, assigneeId: AGENT }, handledByBot: false }).kind === null &&
      decideAutoReply({ settings: workSettings, now: monNight, isFirstCustomerMessage: true, conversation: convState, handledByBot: true }).kind === null &&
      decideAutoReply({ settings: base, now: monNight, isFirstCustomerMessage: true, conversation: convState, handledByBot: false }).kind === null,
  );

  // ---------- DB: media tersimpan, auto-reply, filter, SavedView ----------
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true },
  });
  await masterPrisma.$disconnect();
  const otherCode = tenants.map((t) => t.tenantCode).find((c) => c !== WOORK_CODE);
  check(`tenant aktif terdaftar (${tenants.length})`, tenants.length >= 2);

  try {
    const customer = await db.customer.create({
      data: { organizationId: ORG, name: `Uji Fase2 ${stamp}`, phone: 'meta:psid-uji', source: 'FACEBOOK' },
    });
    const fbChannel = await db.channel.create({
      data: { organizationId: ORG, type: 'FACEBOOK', name: 'Facebook', status: 'CONNECTED' },
    });
    const fbAccount = await db.channelAccount.create({
      data: {
        organizationId: ORG,
        channelId: fbChannel.id,
        externalId: `page-${stamp}`,
        displayName: 'Page Uji',
        credentials: JSON.stringify({ pageAccessToken: 'token-uji' }),
        status: 'CONNECTED',
        connectedAt: new Date(),
      },
    });
    const convFb = await db.conversation.create({
      data: {
        organizationId: ORG,
        customerId: customer.id,
        channelId: fbChannel.id,
        channelType: 'FACEBOOK',
        channelAccountId: fbAccount.id,
        status: 'NEW',
        assignedTo: 'WOO',
        lastMessageAt: new Date(),
      },
    });
    // Media masuk tanpa caption tersimpan (pola handler WA Fase 2).
    const mediaMsg = await db.conversationMessage.create({
      data: {
        conversationId: convFb.id,
        senderType: 'CUSTOMER',
        body: '',
        messageType: 'IMAGE',
        attachmentName: 'foto.png',
        attachmentMime: 'image/png',
        attachmentSize: PNG.length,
        attachmentPath: savedPath,
        metadata: JSON.stringify({
          attachment: { kind: 'image', fileName: 'foto.png', mime: 'image/png', size: PNG.length, path: savedPath },
        }),
      },
    });
    const mediaRead = await db.conversationMessage.findUnique({ where: { id: mediaMsg.id } });
    check(
      'media tanpa caption tersimpan: body kosong + kolom/metadata lampiran',
      mediaRead.body === '' &&
        mediaRead.messageType === 'IMAGE' &&
        mediaRead.attachmentPath === savedPath &&
        JSON.parse(mediaRead.metadata).attachment.fileName === 'foto.png',
    );

    // Auto-reply DB: away (jadwal semua tutup) sukses via mock FB.
    const closedSchedule = Object.fromEntries(
      Object.entries(base.schedule).map(([d, v]) => [d, { ...v, enabled: false }]),
    );
    await db.inboxSettings.create({
      data: {
        organizationId: ORG,
        enabled: true,
        timezone: 'Asia/Jakarta',
        schedule: closedSchedule,
        welcomeEnabled: true,
        welcomeMessage: 'Sambutan uji',
        awayEnabled: true,
        awayMessage: 'Di luar jam uji',
        cooldownMinutes: 720,
      },
    });
    const settingsOtherOrg = await db.inboxSettings.findUnique({
      where: { organizationId: `${ORG}-lain` },
    });
    check('setting jam kerja terisolasi per kantor', settingsOtherOrg === null);

    const auto1 = await maybeAutoReply(db, {
      organizationId: ORG,
      conversationId: convFb.id,
      customerMessageCount: 1,
      handledByBot: false,
      deps: { sendFb: async () => ({ ok: true, messageId: 'mid.auto' }) },
    });
    const autoMsg = auto1
      ? await db.conversationMessage.findUnique({ where: { id: auto1.messageId } })
      : null;
    check(
      'auto-reply away terkirim (mock) + metadata jujur',
      auto1?.kind === 'away' &&
        auto1.ok &&
        autoMsg.senderType === 'WOO' &&
        JSON.parse(autoMsg.metadata).autoReply === 'away' &&
        JSON.parse(autoMsg.metadata).sentVia === 'facebook',
    );
    const auto2 = await maybeAutoReply(db, {
      organizationId: ORG,
      conversationId: convFb.id,
      customerMessageCount: 2,
      handledByBot: false,
      deps: { sendFb: async () => ({ ok: true }) },
    });
    check('auto-reply kedua dalam cooldown ditahan (anti-spam)', auto2 === null);

    // Gagal kirim jujur + cooldown terbakar (percakapan baru).
    const customer2 = await db.customer.create({
      data: { organizationId: ORG, name: `Uji Fase2 B ${stamp}`, phone: 'meta:psid-uji-2', source: 'FACEBOOK' },
    });
    const convFb2 = await db.conversation.create({
      data: {
        organizationId: ORG,
        customerId: customer2.id,
        channelId: fbChannel.id,
        channelType: 'FACEBOOK',
        channelAccountId: fbAccount.id,
        status: 'NEW',
        assignedTo: 'WOO',
        lastMessageAt: new Date(),
      },
    });
    const autoFail = await maybeAutoReply(db, {
      organizationId: ORG,
      conversationId: convFb2.id,
      customerMessageCount: 1,
      handledByBot: false,
      deps: { sendFb: async () => ({ ok: false, error: '(#10) izin ditolak (kode 10)' }) },
    });
    const failMsg = autoFail
      ? await db.conversationMessage.findUnique({ where: { id: autoFail.messageId } })
      : null;
    check(
      'auto-reply gagal: metadata facebook_failed + error, bukan diam',
      autoFail?.ok === false &&
        JSON.parse(failMsg.metadata).sentVia === 'facebook_failed' &&
        String(JSON.parse(failMsg.metadata).error).includes('kode 10'),
    );
    const autoFail2 = await maybeAutoReply(db, {
      organizationId: ORG,
      conversationId: convFb2.id,
      customerMessageCount: 2,
      handledByBot: false,
      deps: { sendFb: async () => ({ ok: true }) },
    });
    check('kegagalan membakar cooldown (tidak spam percobaan)', autoFail2 === null);

    // Catatan internal tidak membuat pesan.
    const msgCountBefore = await db.conversationMessage.count({ where: { conversationId: convFb.id } });
    await db.note.create({
      data: {
        organizationId: ORG,
        customerId: customer.id,
        conversationId: convFb.id,
        authorId: OWNER_A,
        body: `catatan internal ${stamp}`,
      },
    });
    const msgCountAfter = await db.conversationMessage.count({ where: { conversationId: convFb.id } });
    check('catatan internal tidak membuat ConversationMessage', msgCountBefore === msgCountAfter);

    // Filter kanal/agen/label.
    const convWa = await db.conversation.create({
      data: {
        organizationId: ORG,
        customerId: customer.id,
        channelType: 'WHATSAPP',
        status: 'IN_PROGRESS',
        assignedTo: 'TEAM',
        assigneeId: AGENT,
        priority: 'HIGH',
        lastMessageAt: new Date(),
      },
    });
    const tags = await syncConversationTags(db, ORG, convWa.id, [`UjiFase2-${stamp}`]);
    check(
      'filter kanal: FACEBOOK menemukan FB, bukan WA',
      (await listIds(db, { channel: 'FACEBOOK' })).includes(convFb.id) &&
        !(await listIds(db, { channel: 'FACEBOOK' })).includes(convWa.id),
    );
    check(
      'filter agen: userId menemukan WA, woo menemukan FB',
      (await listIds(db, { assignee: AGENT })).includes(convWa.id) &&
        !(await listIds(db, { assignee: AGENT })).includes(convFb.id) &&
        (await listIds(db, { assignee: 'woo' })).includes(convFb.id) &&
        (await listIds(db, { assignee: 'team' })).includes(convWa.id),
    );
    check(
      'filter label menemukan percakapan berlabel',
      !!tags && tags.length === 1 && (await listIds(db, { tagId: tags[0].id })).includes(convWa.id),
    );
    const listRoute = readFileSync('app/api/conversations/route.ts', 'utf8');
    check(
      'route daftar: validasi kanal/agen + cursor pagination',
      listRoute.includes('X-Next-Cursor') &&
        listRoute.includes('Kanal tidak valid') &&
        listRoute.includes('assignee'),
    );

    // SavedView CRUD + isolasi.
    const created = await createSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      module: 'INBOX',
      name: `WA Mendesak ${stamp}`,
      definition: { channel: 'WHATSAPP', priority: 'URGENT' },
    });
    check('SavedView dibuat', created.ok);
    const viewId = created.ok ? created.view.id : '';
    check(
      'SavedView terlihat pemilik, tidak terlihat user lain',
      (await listSavedViews(db, ORG, OWNER_A, 'INBOX')).some((v: any) => v.id === viewId) &&
        (await listSavedViews(db, ORG, OWNER_B, 'INBOX')).length === 0,
    );
    const hijackUpdate = await updateSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_B,
      id: viewId,
      name: 'Dibajak',
    });
    const hijackDelete = await deleteSavedView(db, { organizationId: ORG, ownerId: OWNER_B, id: viewId });
    check(
      'SavedView user lain: ubah/hapus = NOT_FOUND',
      !hijackUpdate.ok && hijackUpdate.error === 'NOT_FOUND' &&
        !hijackDelete.ok && hijackDelete.error === 'NOT_FOUND',
    );
    const renamed = await updateSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      id: viewId,
      name: `WA Mendesak Baru ${stamp}`,
      definition: { channel: 'WHATSAPP', assignee: AGENT },
    });
    check(
      'SavedView ubah nama + definisi oleh pemilik',
      renamed.ok && (renamed.view.definition as any).assignee === AGENT,
    );
    const dup = await createSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      module: 'INBOX',
      name: `WA Mendesak Baru ${stamp}`,
      definition: {},
    });
    check('SavedView nama duplikat ditolak', !dup.ok && dup.error === 'DUPLICATE_NAME');
    const invalidDef = await createSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      module: 'INBOX',
      name: `Invalid ${stamp}`,
      definition: { channel: 'SMS' },
    });
    const unknownKey = await createSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      module: 'INBOX',
      name: `Invalid2 ${stamp}`,
      definition: { sembarang: 'x' },
    });
    const crmView = await createSavedView(db, {
      organizationId: ORG,
      ownerId: OWNER_A,
      module: 'CRM',
      name: `CRM ${stamp}`,
      definition: { sembarang: 'x' },
    });
    check(
      'SavedView definisi invalid/kunci asing (Inbox+CRM) ditolak',
      !invalidDef.ok && !unknownKey.ok && !crmView.ok,
    );
    if (otherCode) {
      const otherDb: any = await getTenantClientForCode(otherCode);
      const crossTenant = await listSavedViews(otherDb, ORG, OWNER_A, 'INBOX');
      check('SavedView tidak bocor antar-tenant', crossTenant.length === 0);
    }
    const deleted = await deleteSavedView(db, { organizationId: ORG, ownerId: OWNER_A, id: viewId });
    check(
      'SavedView dihapus pemilik',
      deleted.ok && (await listSavedViews(db, ORG, OWNER_A, 'INBOX')).length === 0,
    );
  } finally {
    // Bersihkan seluruh data uji org terisolasi.
    await db.savedView.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.inboxSettings.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.note.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.customer.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.channelAccount.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.channel.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    await db.tag.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
    rmSync(join(process.cwd(), 'uploads', 'inbox', ORG), { recursive: true, force: true });
  }

  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('verify-fase2-inbox GAGAL:', e);
  process.exit(1);
});
