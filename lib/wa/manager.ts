// Manajer sesi WhatsApp (Baileys) per organisasi.
// Satu sesi per organizationId; state auth tersimpan di .wa-sessions/<orgId>/.

// Paksa ws memakai implementasi buffer JS murni — versi native 'bufferutil'
// tidak terbawa benar saat di-bundle Next.js (e.mask is not a function).
if (!process.env.WS_NO_BUFFER_UTIL) process.env.WS_NO_BUFFER_UTIL = '1';

import path from 'path';
import fs from 'fs';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { prisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode, runWithTenant } from '@/lib/tenant/resolver';
import { normalizePhone, jidToPhone, phoneToJid } from './phone';
import { refreshCustomerPhoto, refreshOrgPhotos } from './profile-photo';

export type WaStatus = 'idle' | 'qr' | 'connecting' | 'open' | 'closed';

interface Session {
  orgId: string;
  sock: any | null;
  status: WaStatus;
  qr: string | null; // data URL
  qrRaw: string | null;
  phone: string | null; // nomor WA yang terhubung
  starting: boolean;
}

const sessions = new Map<string, Session>();

/**
 * Hitung putus code 440 (sesi digantikan server/klien lain) beruntun per
 * org — tanda ada server lain yang memakai nomor WA yang sama dengan
 * kredensial yang sama. Jendela 5 menit: putus yang berjauhan dihitung
 * ulang dari 1. Dipakai untuk memperingatkan perebutan sesi (lihat
 * connection.update 'close' di bawah). TIDAK mengubah perilaku reconnect.
 */
const replacedStreak = new Map<string, { count: number; firstAt: number; lastAt: number }>();

function sessionDir(orgId: string) {
  return path.join(process.cwd(), '.wa-sessions', orgId);
}

function credsExist(orgId: string): boolean {
  try {
    return fs.existsSync(path.join(sessionDir(orgId), 'creds.json'));
  } catch {
    return false;
  }
}

function getSession(orgId: string): Session {
  let s = sessions.get(orgId);
  if (!s) {
    s = { orgId, sock: null, status: 'idle', qr: null, qrRaw: null, phone: null, starting: false };
    sessions.set(orgId, s);
  }
  return s;
}

/**
 * Jalankan `fn` dalam konteks DB organisasi ini (P1-5 Phase 4).
 *
 * Handler event Baileys berjalan di luar request HTTP — tidak ada header
 * `x-tenant-code` dari middleware dan tidak ada ALS — jadi proxy `prisma`
 * jatuh ke legacy. Untuk org tenant (organizationId = tenant.id di
 * master), semua baca/tulis (pelanggan, percakapan, pesan, campaign,
 * channel) harus ke DB tenant itu, kalau tidak: pesan tenant masuk ke
 * legacy dengan organizationId tenant (polusi legacy) dan inbox tenant
 * tidak pernah melihatnya.
 *
 * Urutan wajib (proxy fail-closed, lihat lib/db.ts): resolve client dulu
 * via `getTenantClientForCode`, BARU `runWithTenant`. Org legacy (tidak
 * ada di master Tenant) jalan langsung seperti semula. Bila tenant
 * ACTIVE tapi client tidak bisa di-resolve (registry/secret rusak),
 * error dilempar ke pemanggil (fail-closed) — JANGAN fallback diam-diam
 * ke legacy.
 */
async function withOrgDb<T>(
  orgId: string,
  // isTenant: true bila org tenant ACTIVE (skema tenant punya kolom
  // lampiran Fase 2 + tabel InboxSettings; legacy tidak).
  fn: (isTenant: boolean) => Promise<T>,
): Promise<T> {
  const tenant = await masterPrisma.tenant
    .findUnique({ where: { id: orgId }, select: { tenantCode: true, tenantStatus: true } })
    .catch(() => null);
  if (tenant && tenant.tenantStatus === 'ACTIVE') {
    await getTenantClientForCode(tenant.tenantCode);
    return runWithTenant(tenant.tenantCode, () => fn(true));
  }
  return fn(false);
}

async function markChannel(orgId: string, connected: boolean, phone: string | null) {
  // Channel + ChannelAccount tinggal di DB org itu (tenant/legacy) — jalan
  // dalam konteks DB org (P1-5). Gagal resolve tenant (mis. master tidak
  // terjangkau) hanya dicatat, tidak dilempar ke connection.update.
  try {
    await withOrgDb(orgId, async () => {
      const channel = await prisma.channel.findFirst({
        where: { organizationId: orgId, type: 'WHATSAPP' },
      });
      if (!channel) return;
      await prisma.channel.update({
        where: { id: channel.id },
        data: { status: connected ? 'CONNECTED' : 'DISCONNECTED' },
      });
      const account = await prisma.channelAccount.findFirst({
        where: { channelId: channel.id, organizationId: orgId },
        orderBy: { connectedAt: 'desc' },
      });
      if (connected) {
        const displayName = phone ? `WhatsApp ${phone}` : 'WhatsApp';
        if (account) {
          await prisma.channelAccount.update({
            where: { id: account.id },
            data: {
              status: 'CONNECTED', displayName,
              externalId: phone, connectedAt: new Date(), lastTestAt: new Date(), lastTestOk: true,
            },
          });
        } else {
          await prisma.channelAccount.create({
            data: {
              organizationId: orgId, channelId: channel.id,
              displayName, externalId: phone,
              status: 'CONNECTED', connectedAt: new Date(), lastTestAt: new Date(), lastTestOk: true,
            },
          });
        }
      } else if (account) {
        await prisma.channelAccount.update({ where: { id: account.id }, data: { status: 'DISCONNECTED' } });
      }
    });
  } catch (e) {
    console.error('[wa] markChannel gagal:', (e as Error).message);
  }
}

async function handleIncoming(orgId: string, sock: any) {
  // Lacak receipt pesan keluar (broadcast): READ / PLAYED
  // Catatan: Baileys mengirim status sebagai ANGKA (WAMessageStatus): 4=READ, 5=PLAYED
  const READ_STATUSES = [4, 5, 'READ', 'PLAYED'];
  sock.ev.on('messages.update', async (updates: any[]) => {
    // Tanda terima broadcast: jalan dalam konteks DB org (P1-5) agar
    // resipien tenant dibaca dari DB tenant, bukan legacy.
    await withOrgDb(orgId, async () => {
    for (const u of updates || []) {
      try {
        const msgId = u?.key?.id;
        const status = u?.update?.status;
        if (!msgId || status == null) continue;
        if (!READ_STATUSES.includes(status)) continue;
        const { prisma } = await import('@/lib/db');
        const rec = await prisma.campaignRecipient.findFirst({
          // P2-1: CampaignRecipient TIDAK punya kolom organizationId —
          // batasi lewat relasi campaign org ini, supaya satu waMessageId
          // yang sama di dua org tidak menandai resipien org yang salah.
          where: { waMessageId: msgId, readAt: null, campaign: { organizationId: orgId } },
          select: { id: true, campaignId: true },
        });
        if (!rec) continue;
        const now = new Date();
        await prisma.campaignRecipient.update({
          where: { id: rec.id },
          data: { readAt: now },
        });
        await prisma.campaign.update({
          where: { id: rec.campaignId },
          data: { readCount: { increment: 1 } },
        });
      } catch {}
    }
    }).catch((e) => console.error('[wa] messages.update gagal (konteks org):', (e as Error).message));
  });

  sock.ev.on('messages.upsert', async ({ messages, type }: any) => {
    if (type !== 'notify') return;
    // Pesan masuk: seluruh pemrosesan (pelanggan, percakapan, pesan,
    // foto profil, BotFlow, AI, E-Sign WA) jalan dalam konteks DB org
    // (P1-5) — termasuk pemanggilan await di dalamnya (runBotFlows,
    // maybeAiReply, refreshCustomerPhoto fire-and-forget).
    await withOrgDb(orgId, async (isTenant) => {
    for (const m of messages) {
      try {
        if (!m.message || m.key.fromMe) continue;
        const jid: string = m.key.remoteJid || '';
        if (jid.endsWith('@g.us')) continue; // abaikan grup dulu
        if (jid === 'status@broadcast') continue; // abaikan story/status WA — jangan masuk inbox
        // Fase 2 Inbox: media masuk (foto/dokumen) TIDAK dibuang walau
        // tanpa caption — dulu pesan tanpa teks dibuang di titik ini
        // diam-diam. Caption boleh kosong; file diunduh+disimpan di bawah.
        const docMsg =
          m.message.documentMessage ||
          m.message.documentWithCaptionMessage?.message?.documentMessage ||
          null;
        const imageMsg = m.message.imageMessage || null;
        const media = imageMsg
          ? { kind: 'image' as const, mimeType: imageMsg.mimetype, fileName: null as string | null, caption: imageMsg.caption || '', fileLength: Number((imageMsg as any).fileLength ?? 0) }
          : docMsg
            ? { kind: 'document' as const, mimeType: docMsg.mimetype, fileName: docMsg.fileName || null, caption: docMsg.caption || '', fileLength: Number((docMsg as any).fileLength ?? 0) }
            : null;
        const unsupportedMedia = !media && (m.message.videoMessage || m.message.audioMessage)
          ? (m.message.videoMessage ? 'Video' : 'Audio')
          : null;
        const text =
          m.message.conversation ||
          m.message.extendedTextMessage?.text ||
          media?.caption ||
          '';
        if (!text.trim() && !media && !unsupportedMedia) continue;

        // WhatsApp kini memakai LID (@lid) untuk sebagian pengirim.
        // Kumpulkan LID & nomor asli (PN) dari remoteJid / remoteJidAlt / mapping.
        const jidAlt: string = (m.key as any).remoteJidAlt || '';
        let lid: string | null = null;
        let phone: string | null = null;
        for (const j of [jid, jidAlt]) {
          if (j.endsWith('@lid') && !lid) lid = j.split('@')[0];
          if (j.endsWith('@s.whatsapp.net') && !phone) phone = jidToPhone(j);
        }
        if (!phone && lid) {
          try {
            const pn = await sock.signalRepository?.lidMapping?.getPNForLID(lid);
            if (pn) phone = normalizePhone(pn);
          } catch {}
        }
        if (!phone) continue;
        const pushName = m.pushName || null;

        // B-7: upsert WA bisa terulang (reconnect/retry Baileys) —
        // pesan dengan key.id yang sudah tercatat dibuang sebelum
        // efek samping (unread, BotFlow, AI, kredit).
        const waExternalId = m.key.id ? String(m.key.id) : null;
        if (waExternalId) {
          const dup = await (prisma as any).conversationMessage.findFirst({
            where: {
              externalMessageId: waExternalId,
              conversation: { organizationId: orgId },
            },
            select: { id: true },
          }).catch(() => null);
          if (dup) continue;
        }

        // Cari pelanggan WA dengan query terindeks (Fase 3 CRM):
        // phoneNormalized lalu waLid — tidak memuat semua pelanggan
        // org ke memori. Dedup waLid/nomor lama dipertahankan.
        const { findCustomerByWaIdentity } = await import('@/lib/crm/identity');
        let customer = await findCustomerByWaIdentity(prisma as any, orgId, { phone, lid });
        const isNewWaCustomer = !customer;
        if (!customer) {
          customer = await prisma.customer.create({
            data: {
              organizationId: orgId,
              name: pushName || phone,
              phone,
              phoneNormalized: (await import('@/lib/crm/duplicates')).normalizePhone(phone),
              waLid: lid,
              source: 'WHATSAPP',
              stage: 'Baru',
            } as any,
            select: { id: true, name: true, phone: true, waLid: true },
          });
        } else if (lid && !customer.waLid) {
          // lengkapi LID pelanggan lama agar balasan terkirim ke JID yang benar
          await prisma.customer.update({ where: { id: customer.id }, data: { waLid: lid } });
          customer.waLid = lid;
        }

        // cari percakapan WhatsApp terakhir; bila sudah Selesai akan dibuka kembali
        let conv = await prisma.conversation.findFirst({
          where: { organizationId: orgId, customerId: customer.id, channelType: 'WHATSAPP' },
          orderBy: { lastMessageAt: 'desc' },
        });
        if (!conv) {
          const channel = await prisma.channel.findFirst({
            where: { organizationId: orgId, type: 'WHATSAPP' },
          });
          conv = await prisma.conversation.create({
            data: {
              organizationId: orgId,
              customerId: customer.id,
              channelId: channel?.id ?? null,
              channelType: 'WHATSAPP',
              status: 'NEW',
              assignedTo: 'WOO',
            },
          });
        }

        // Unduh + simpan media masuk (Fase 2). Gagal unduh/validasi
        // TIDAK membuang pesan: baris pesan tetap dibuat dengan
        // metadata.attachmentError jujur agar tim tahu ada media yang
        // tidak bisa ditampilkan.
        let attachmentData: Record<string, unknown> = {};
        let messageType = 'TEXT';
        let body = text.trim().slice(0, 4000);
        if (media) {
          messageType = media.kind === 'image' ? 'IMAGE' : 'DOCUMENT';
          try {
            // K-42: tolak dari fileLength yang dideklarasikan SEBELUM
            // mengunduh/membuffer utuh (batas lampiran 10 MB).
            if (media.fileLength > 10 * 1024 * 1024) {
              throw new Error('Media melebihi batas 10 MB.');
            }
            const buffer = await downloadMediaMessage(
              m,
              'buffer',
              {},
              {
                logger: undefined as any,
                reuploadRequest: sock.updateMediaMessage,
              },
            );
            const {
              attachmentMetadata,
              saveAttachmentFile,
              validateIncomingMedia,
            } = await import('@/lib/inbox/attachment');
            const validated = validateIncomingMedia({
              mimeType: media.mimeType,
              fileName: media.fileName,
              buffer: Buffer.from(buffer as any),
            });
            if (!validated.ok) {
              attachmentData = {
                metadata: JSON.stringify({
                  attachmentError: validated.error,
                  attachmentMime: media.mimeType ?? null,
                  attachmentName: media.fileName ?? null,
                }),
              };
            } else {
              const att = validated.value;
              const attPath = await saveAttachmentFile(orgId, att.ext, Buffer.from(buffer as any));
              attachmentData = {
                metadata: JSON.stringify({ attachment: attachmentMetadata(att, attPath) }),
                // Kolom lampiran hanya ada di skema tenant; org legacy
                // cukup metadata (file tetap tersimpan di uploads/inbox).
                ...(isTenant
                  ? {
                      attachmentName: att.fileName,
                      attachmentMime: att.mime,
                      attachmentSize: att.size,
                      attachmentPath: attPath,
                    }
                  : {}),
              };
            }
          } catch (e) {
            console.error('[wa] unduh media masuk gagal:', (e as Error).message);
            attachmentData = {
              metadata: JSON.stringify({
                attachmentError: 'Media gagal diunduh dari WhatsApp.',
                attachmentMime: media.mimeType ?? null,
                attachmentName: media.fileName ?? null,
              }),
            };
          }
        } else if (unsupportedMedia) {
          body = `[${unsupportedMedia} diterima — tipe media ini belum didukung di Inbox]`;
          attachmentData = {
            metadata: JSON.stringify({ attachmentError: `${unsupportedMedia} belum didukung.` }),
          };
        }

        let created;
        try {
          created = await prisma.conversationMessage.create({
            data: {
              conversationId: conv.id,
              senderType: 'CUSTOMER',
              body,
              messageType,
              ...(waExternalId ? { externalMessageId: waExternalId } : {}),
              ...attachmentData,
            } as any,
          });
        } catch (e) {
          // B-7: balapan upsert bersamaan — unique yang menang.
          if ((e as { code?: string })?.code === 'P2002') continue;
          throw e;
        }
        const now = new Date();
        // Fase 4 CSAT: balasan rating dalam jendela survei TIDAK membuka
        // kembali percakapan Selesai (penangkapan ratingnya sendiri di
        // processIncomingMessage, sebelum otomasi/BotFlow/AI).
        let csatRatingReply = false;
        if (isTenant && conv.status === 'RESOLVED' && text.trim()) {
          try {
            const { parseCsatRating } = await import('@/lib/inbox/csat-meta');
            if (parseCsatRating(text)) {
              const pending = await (prisma as any).csatSurvey?.findFirst({
                where: { organizationId: orgId, conversationId: conv.id, status: 'SENT', expiresAt: { gt: now } },
                select: { id: true },
              });
              csatRatingReply = !!pending;
            }
          } catch {}
        }
        if (isTenant && conv.status === 'RESOLVED' && !csatRatingReply) {
          const { recordConversationStatus } = await import('@/lib/inbox/status');
          await recordConversationStatus(prisma as any, {
            organizationId: orgId,
            conversationId: conv.id,
            toStatus: 'NEW',
            source: 'CUSTOMER_MESSAGE',
            extraData: { lastMessageAt: now },
          }).catch(() => null);
        } else {
          await prisma.conversation.update({
            where: { id: conv.id },
            data: {
              lastMessageAt: now,
              // pesan baru membuka kembali percakapan yang sudah Selesai
              ...(conv.status === 'RESOLVED' && !csatRatingReply ? { status: 'NEW' } : {}),
            },
          });
        }
        await prisma.customer.update({
          where: { id: customer.id },
          data: { lastMessageAt: now, unreadCount: { increment: 1 } },
        });
        // Foto profil WA: ambil sekali, simpan lokal, refresh tiap 7 hari.
        // Fire-and-forget — jangan menahan pemrosesan pesan.
        refreshCustomerPhoto(orgId, customer.id, sock).catch(() => {});
        // siarkan real-time agar room chat langsung menampilkan pesan ini
        try {
          const { publishMessage, publishConversation } = await import('@/lib/realtime');
          const { attachmentUrl } = await import('@/lib/inbox/attachment');
          publishMessage(orgId, {
            id: created.id,
            conversationId: conv.id,
            senderType: 'CUSTOMER',
            sender: pushName ? { name: pushName } : null,
            body: created.body,
            createdAt: now.toISOString(),
            messageType: (created as any).messageType,
            metadata: (created as any).metadata,
            attachmentName: (created as any).attachmentName ?? null,
            attachmentMime: (created as any).attachmentMime ?? null,
            attachmentSize: (created as any).attachmentSize ?? null,
            attachmentUrl: (created as any).attachmentPath
              ? attachmentUrl(conv.id, created.id)
              : null,
          });
          publishConversation(orgId, conv.id);
        } catch {}

        // Orkestrasi pesan masuk Fase 3 Inbox (tenant): automation ->
        // BotFlow -> AI Woo -> auto-responder jam kerja -> auto-assign
        // round-robin (lib/inbox/incoming.ts). Org legacy (tanpa tabel
        // Fase 3) memakai jalur lama BotFlow -> AI persis seperti dulu.
        const runWaBots = async (): Promise<boolean> => {
          let handledByBot = false;
          try {
            const { runBotFlows } = await import('@/lib/bot/engine');
            const flowHandled = await runBotFlows(orgId, {
              conversationId: conv.id,
              customerId: customer.id,
              customerName: (customer as any).name ?? pushName,
              phone: customer.phone,
              waLid: customer.waLid,
              text,
            });
            handledByBot = flowHandled;
            if (!flowHandled) {
              const { maybeAiReply } = await import('@/lib/bot/ai-responder');
              const aiRes = await maybeAiReply(orgId, {
                conversationId: conv.id,
                customerName: (customer as any).name ?? pushName,
                phone: customer.phone,
                waLid: customer.waLid,
                text,
                waMessageId: String(m.key.id || ''),
                messageId: created.id,
              });
              if (aiRes.handled) {
                handledByBot = true;
                const { publishMessage } = await import('@/lib/realtime');
                publishMessage(orgId, {
                  id: `ai-${Date.now()}`,
                  conversationId: conv.id,
                  senderType: 'WOO',
                  sender: { name: 'Bot AI' },
                  body: aiRes.reply,
                  createdAt: new Date().toISOString(),
                });
              }
            }
          } catch (e) {
            console.error('[bot] eksekusi flow gagal:', (e as Error).message);
          }
          return handledByBot;
        };
        // Fase 4 otomasi CRM: lead/pelanggan baru dari WhatsApp.
        // Kegagalan otomasi tidak menggagalkan ingest pesan.
        if (isTenant && isNewWaCustomer) {
          try {
            const { runCrmAutomationRules } = await import('@/lib/crm/automation');
            await runCrmAutomationRules(prisma as any, {
              organizationId: orgId,
              triggerType: 'LEAD_CREATED_WA',
              customerId: customer.id,
              eventKey: `lead-wa:${customer.id}`,
            });
          } catch (e) {
            console.error('[crm-automation] lead WA gagal:', (e as Error).message);
          }
        }
        if (isTenant) {
          try {
            const { processIncomingMessage } = await import('@/lib/inbox/incoming');
            const customerMessageCount = await prisma.conversationMessage.count({
              where: { conversationId: conv.id, senderType: 'CUSTOMER' },
            });
            await processIncomingMessage(prisma as any, {
              organizationId: orgId,
              conversationId: conv.id,
              channelType: 'WHATSAPP',
              text,
              messageId: created.id,
              customerMessageCount,
              runWaBots,
            });
          } catch (e) {
            console.error('[inbox] orkestrasi WA gagal:', (e as Error).message);
          }
        } else {
          await runWaBots();
        }
        // Fase 0 native: Notification + push ke assignee (atau pemegang
        // INBOX_VIEW bila belum ada assignee). Fire-and-forget.
        void import('@/lib/inbox/notify-incoming')
          .then(({ notifyIncomingInboxMessage }) =>
            notifyIncomingInboxMessage({
              organizationId: orgId,
              conversationId: conv.id,
              customerName: pushName || customer.name,
              body: created.body,
            }),
          )
          .catch(() => {});
      } catch (e) {
        console.error('[wa] incoming gagal:', (e as Error).message);
      }
    }
    }).catch((e) => console.error('[wa] incoming gagal (konteks org):', (e as Error).message));
  });
}

/** Mulai (atau sambung ulang) sesi WhatsApp organisasi. */
export async function startSession(orgId: string): Promise<Session> {
  const s = getSession(orgId);
  if (s.sock || s.starting) return s;
  s.starting = true;
  s.status = 'connecting';
  try {
    const dir = sessionDir(orgId);
    fs.mkdirSync(dir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(dir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 0] as any }));

    const sock = makeWASocket({
      auth: state,
      version: version as any,
      printQRInTerminal: false,
      browser: ['WOORK', 'Chrome', '1.0'],
      syncFullHistory: false,
      // lewati proxy sandbox bila ada (wajib di environment ini)
      agent: process.env.HTTPS_PROXY || process.env.https_proxy
        ? new HttpsProxyAgent(process.env.HTTPS_PROXY || process.env.https_proxy || '')
        : undefined,
    });
    s.sock = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (u: any) => {
      const { connection, lastDisconnect, qr } = u;
      if (qr) {
        s.qrRaw = qr;
        s.qr = await QRCode.toDataURL(qr, { width: 280, margin: 1 }).catch(() => null);
        s.status = 'qr';
      }
      if (connection === 'open') {
        s.status = 'open';
        s.qr = null;
        s.qrRaw = null;
        const rawId: string = sock.user?.id || '';
        s.phone = normalizePhone(rawId.split(':')[0]) || null;
        await markChannel(orgId, true, s.phone);
      }
      if (connection === 'close') {
        const code = (lastDisconnect?.error as any)?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        console.error(`[wa] koneksi terputus (code=${code}) org=${orgId}`);
        if (code === 440) {
          // 440 = sesi digantikan koneksi lain dengan kredensial yang sama
          // (mis. server kedua — PC Windows — menjalankan bot WA dengan
          // nomor yang sama). Pesan lalu ditangani acak oleh dua server
          // dengan database berbeda, sehingga sesi percakapan (mis. PIN
          // E-Sign yang sudah diminta) tidak ditemukan di server yang
          // menerima pesan. Perilaku reconnect TIDAK diubah di sini —
          // yang wajib dilakukan adalah mematikan WA di salah satu server
          // (keputusan operasional); peringatan ini hanya membuatnya
          // terlihat jelas di log.
          const now = Date.now();
          const prev = replacedStreak.get(orgId);
          const cur =
            prev && now - prev.lastAt < 5 * 60 * 1000
              ? { count: prev.count + 1, firstAt: prev.firstAt, lastAt: now }
              : { count: 1, firstAt: now, lastAt: now };
          replacedStreak.set(orgId, cur);
          if (cur.count === 3 || cur.count % 10 === 0) {
            console.error(
              `[wa] PERINGATAN: sesi WhatsApp org=${orgId} digantikan ${cur.count}x beruntun (code 440) ` +
                `sejak ${new Date(cur.firstAt).toISOString()} — kemungkinan server lain (mis. PC Windows) ` +
                `menjalankan bot WA dengan nomor yang sama. Hanya SATU server yang boleh menjalankan WhatsApp; ` +
                `matikan sesi WA di server lainnya, kalau tidak pesan akan ditangani acak oleh dua server dan ` +
                `sesi percakapan (mis. PIN E-Sign) akan hilang.`
            );
          }
        }
        s.sock = null;
        s.starting = false;
        if (loggedOut) {
          s.status = 'closed';
          s.phone = null;
          try { fs.rmSync(sessionDir(orgId), { recursive: true, force: true }); } catch {}
          await markChannel(orgId, false, null);
        } else {
          // putus sementara -> coba sambung ulang otomatis
          s.status = 'connecting';
          setTimeout(() => startSession(orgId).catch(() => {}), 10000);
        }
      }
    });

    await handleIncoming(orgId, sock);
  } catch (e) {
    s.starting = false;
    s.status = 'closed';
    console.error('[wa] startSession gagal:', (e as Error).message);
  }
  return s;
}

/** Status + QR sesi (tidak memulai koneksi baru bila belum ada). */
export function getSessionInfo(orgId: string) {
  let s = sessions.get(orgId);
  if (!s) {
    // ada kredensial tersimpan? -> pulihkan otomatis (mis. setelah restart server)
    const hasCreds = fs.existsSync(path.join(sessionDir(orgId), 'creds.json'));
    if (hasCreds) {
      startSession(orgId).catch(() => {});
      s = sessions.get(orgId);
    }
    if (!s) return { status: (hasCreds ? 'closed' : 'idle') as WaStatus, qr: null, phone: null, hasCreds };
  }
  return { status: s.status, qr: s.qr, phone: s.phone, hasCreds: true };
}

/**
 * Perbarui foto profil WA pelanggan yang belum ada / sudah lewat 7 hari.
 * Dipakai tombol "Perbarui foto" di Inbox (POST /api/conversations/refresh-photos).
 * Gagal bila sesi WA kantor tidak sedang open.
 */
export async function refreshOrgCustomerPhotos(orgId: string, limit = 25) {
  const s = sessions.get(orgId);
  if (!s?.sock || s.status !== 'open') {
    return { ok: false as const, error: 'WhatsApp kantor belum terhubung.' };
  }
  const r = await refreshOrgPhotos(orgId, s.sock, limit);
  return { ok: true as const, ...r };
}

export interface WaSendResult { ok: boolean; error?: string; messageId?: string }

/** Tunggu sesi menjadi open (maks timeoutMs). False bila sesi mati/tak ada. */
async function waitForOpen(orgId: string, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = sessions.get(orgId);
    if (s?.sock && s.status === 'open') return true;
    if (!s || s.status === 'closed' || s.status === 'idle') return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  const s = sessions.get(orgId);
  return !!(s?.sock && s.status === 'open');
}

/**
 * Kirim pesan teks — tahan banting:
 * - menunggu koneksi hingga open (menangani jeda reconnect),
 * - retry bila gagal/putus di tengah jalan,
 * - mengembalikan hasil jujur { ok, error } agar UI tidak menampilkan "terkirim" palsu.
 * Prioritaskan JID @lid bila diketahui.
 */
export async function sendText(
  orgId: string,
  to: { phone?: string | null; waLid?: string | null } | string,
  text: string,
  opts?: { timeoutMs?: number; retries?: number }
): Promise<WaSendResult> {
  const timeoutMs = opts?.timeoutMs ?? 20000;
  const maxRetries = opts?.retries ?? 2;

  let s = sessions.get(orgId);
  if (!s && credsExist(orgId)) {
    // sesi hilang (mis. server baru restart) — coba pulihkan dulu
    try { s = await startSession(orgId); } catch (e) {
      return { ok: false, error: 'Gagal memulai sesi WhatsApp: ' + (e as Error).message };
    }
  }
  if (!s) return { ok: false, error: 'WhatsApp belum terhubung. Hubungkan di menu Saluran.' };

  const open = await waitForOpen(orgId, timeoutMs);
  if (!open) {
    const st = sessions.get(orgId)?.status ?? 'unknown';
    return { ok: false, error: `Koneksi WhatsApp tidak siap (status: ${st}). Tunggu beberapa saat lalu coba lagi.` };
  }

  let jid: string | null = null;
  if (typeof to === 'string') {
    jid = phoneToJid(to);
  } else {
    if (to.waLid) jid = `${to.waLid}@lid`;
    else jid = phoneToJid(to.phone);
  }
  if (!jid) return { ok: false, error: 'Nomor tujuan tidak valid.' };

  let lastErr = '';
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const cur = sessions.get(orgId);
    if (!cur?.sock || cur.status !== 'open') {
      const reopened = await waitForOpen(orgId, 8000);
      if (!reopened) { lastErr = 'Koneksi WhatsApp terputus saat mengirim.'; continue; }
    }
    try {
      const sent = await sessions.get(orgId)!.sock!.sendMessage(jid, { text });
      return { ok: true, messageId: (sent?.key as any)?.id ?? undefined };
    } catch (e) {
      lastErr = (e as Error).message;
      console.error(`[wa] kirim gagal (percobaan ${attempt + 1}/${maxRetries + 1}):`, lastErr);
      if (attempt < maxRetries) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  return { ok: false, error: `Gagal mengirim via WhatsApp: ${lastErr}` };
}

/** Kirim gambar (mis. poster promosi) — tunggu koneksi + retry, hasil jujur. */
export async function sendImage(
  orgId: string,
  to: { phone?: string | null; waLid?: string | null } | string,
  image: Buffer,
  caption?: string
): Promise<WaSendResult> {
  let s = sessions.get(orgId);
  if (!s && credsExist(orgId)) {
    try { s = await startSession(orgId); } catch (e) {
      return { ok: false, error: 'Gagal memulai sesi WhatsApp: ' + (e as Error).message };
    }
  }
  if (!s) return { ok: false, error: 'WhatsApp belum terhubung. Hubungkan di menu Saluran.' };

  const open = await waitForOpen(orgId, 20000);
  if (!open) {
    const st = sessions.get(orgId)?.status ?? 'unknown';
    return { ok: false, error: `Koneksi WhatsApp tidak siap (status: ${st}). Tunggu beberapa saat lalu coba lagi.` };
  }

  let jid: string | null = null;
  if (typeof to === 'string') jid = phoneToJid(to);
  else if (to.waLid) jid = `${to.waLid}@lid`;
  else jid = phoneToJid(to.phone);
  if (!jid) return { ok: false, error: 'Nomor tujuan tidak valid.' };

  let lastErr = '';
  for (let attempt = 0; attempt <= 2; attempt++) {
    const cur = sessions.get(orgId);
    if (!cur?.sock || cur.status !== 'open') {
      const reopened = await waitForOpen(orgId, 8000);
      if (!reopened) { lastErr = 'Koneksi WhatsApp terputus saat mengirim.'; continue; }
    }
    try {
      const sent = await sessions.get(orgId)!.sock!.sendMessage(jid, { image, caption: caption || undefined });
      return { ok: true, messageId: (sent?.key as any)?.id ?? undefined };
    } catch (e) {
      lastErr = (e as Error).message;
      console.error(`[wa] kirim gambar gagal (percobaan ${attempt + 1}/3):`, lastErr);
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  return { ok: false, error: `Gagal mengirim gambar via WhatsApp: ${lastErr}` };
}

/**
 * Kirim dokumen (mis. PDF) via sesi aktif.
 * Fase 2 Inbox: tujuan boleh { phone, waLid } (prioritas JID @lid,
 * pola sendText/sendImage) dan mimetype eksplisit (default PDF —
 * pemanggil lama E-Sign/HR tidak berubah perilaku).
 */
export async function sendDocument(
  orgId: string,
  to: string | { phone?: string | null; waLid?: string | null },
  doc: Buffer,
  fileName: string,
  caption?: string,
  mimetype: string = 'application/pdf'
): Promise<WaSendResult> {
  let s = sessions.get(orgId);
  if (!s && credsExist(orgId)) {
    try { s = await startSession(orgId); } catch {}
  }
  if (!s?.sock || s.status !== 'open') return { ok: false, error: 'Sesi WhatsApp tidak aktif (status: ' + (s?.status || 'tidak ada') + ')' };
  let jid: string | null = null;
  if (typeof to === 'string') jid = phoneToJid(to);
  else if (to.waLid) jid = `${to.waLid}@lid`;
  else jid = phoneToJid(to.phone);
  if (!jid) return { ok: false, error: 'Nomor tujuan tidak valid' };
  try {
    const sent = await s.sock.sendMessage(jid, {
      document: doc,
      mimetype,
      fileName,
      caption: caption || undefined,
    });
    return { ok: true, messageId: (sent?.key as any)?.id ?? undefined };
  } catch (e) {
    const msg = (e as Error).message;
    console.error('[wa] kirim dokumen gagal:', msg);
    return { ok: false, error: msg };
  }
}

/** Pulihkan semua sesi tersimpan saat server boot (tanpa scan ulang). */
export async function restoreSessions(): Promise<void> {
  let orgs: string[] = [];
  try {
    orgs = fs.readdirSync(path.join(process.cwd(), '.wa-sessions')).filter((d) => credsExist(d));
  } catch { return; }
  for (const orgId of orgs) {
    try {
      await startSession(orgId);
    } catch (e) {
      console.error('[wa] restore gagal untuk', orgId, (e as Error).message);
    }
    // jeda kecil antar sesi agar tidak membanjiri koneksi
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/** Resolve LID -> nomor HP asli via mapping Baileys. */
export async function resolveLid(orgId: string, lid: string): Promise<string | null> {
  const s = sessions.get(orgId);
  if (!s?.sock || s.status !== 'open') return null;
  try {
    const pn = await s.sock.signalRepository?.lidMapping?.getPNForLID(lid);
    return normalizePhone(pn);
  } catch (e) {
    console.error('[wa] resolve LID gagal:', (e as Error).message);
    return null;
  }
}

/** Putuskan sesi (logout) + hapus kredensial. */
export async function disconnectSession(orgId: string): Promise<void> {
  const s = sessions.get(orgId);
  try {
    await s?.sock?.logout().catch(() => {});
  } catch {}
  try { s?.sock?.end?.(); } catch {}
  sessions.delete(orgId);
  try { fs.rmSync(sessionDir(orgId), { recursive: true, force: true }); } catch {}
  await markChannel(orgId, false, null);
}
