/**
 * Uji bug chat double WOORK MEET (2026-12-11).
 *
 * Akar masalah (terbukti dari kode): POST /api/meet/[id]/signal { type:'chat' }
 * membangun payload broadcast BARU tanpa id/senderId/senderName/createdAt,
 * lalu publish() mem-broadcast ke SEMUA peer aktif termasuk pengirim (echo).
 * Client `case 'chat'` di MeetingRoom.tsx memberi id acak + senderName
 * fallback "Peserta" sehingga dedup appendChat (berdasarkan id saja) gagal
 * dan pesan sendiri muncul dua kali.
 *
 * Skrip ini:
 *  1. Mereproduksi dobel dengan bentuk payload LAMA (server sebelum fix).
 *  2. Membuktikan bentuk payload BARU (buildChatBroadcastPayload, kode asli)
 *     + mapping client saat ini → pesan sendiri 1 bubble bernama asli,
 *     pesan lawan 1 bubble bernama asli, pesan tamu 1 bubble bernama asli.
 *  3. Menegaskan fallback client hanya memperbaiki NAMA untuk payload lama
 *     (tanpa id, dedup tetap tidak mungkin) — jadi fix server adalah kuncinya.
 *  4. Aserti sumber: route memakai helper + client punya fallback displayName.
 *
 * Jalankan: npx tsx --env-file=.env scripts/verify-meet-chat-double.ts
 */
import { readFileSync } from 'node:fs';
import { buildChatBroadcastPayload } from '../lib/meet/signaling';

type ChatMsg = {
  id: string;
  senderId: string | null;
  senderName: string;
  body: string;
  createdAt: string;
};

// --- Salinan VERBATIM transformasi client (MeetingRoom.tsx, case 'chat') ---
// LAMA (sebelum fix): id acak + senderName fallback "Peserta" saja.
function mapSseChatOld(raw: Record<string, unknown>): ChatMsg {
  return {
    id: String(raw.id ?? `${Date.now()}-${Math.random()}`),
    senderId: typeof raw.senderId === 'string' ? raw.senderId : null,
    senderName: String(raw.senderName ?? 'Peserta'),
    body: raw.body as string,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
  };
}
// BARU (setelah fix): fallback displayName + from sebagai senderId.
function mapSseChatNew(raw: Record<string, unknown>): ChatMsg {
  return {
    id: String(raw.id ?? `${Date.now()}-${Math.random()}`),
    senderId:
      typeof raw.senderId === 'string'
        ? raw.senderId
        : typeof raw.from === 'string'
          ? raw.from
          : null,
    senderName: String(raw.senderName ?? raw.displayName ?? 'Peserta'),
    body: raw.body as string,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
  };
}

// --- Salinan VERBATIM dedup appendChat (MeetingRoom.tsx, ~baris 302) ---
function appendChat(list: ChatMsg[], msg: ChatMsg): ChatMsg[] {
  if (list.some((m) => m.id === msg.id)) return list;
  return [...list, msg].slice(-200);
}

// --- Bentuk payload server LAMA (sebelum fix): tanpa id/senderName/dll ---
function buildOldPayload(identity: { peerId: string; displayName: string }, body: string) {
  return {
    from: identity.peerId,
    displayName: identity.displayName,
    body,
    isPrivate: false,
    recipientId: null,
    at: new Date().toISOString(),
  };
}

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const DWI = { peerId: 'user-dwi-id', displayName: 'DWI RAMADANU', userId: 'user-dwi-id' };
const BUDI = { peerId: 'user-budi-id', displayName: 'Budi Santoso', userId: 'user-budi-id' };
const GUEST = { peerId: 'guest:part-123', displayName: 'Tamu Undangan', userId: null as string | null };

// Pesan tersimpan seperti dikembalikan POST /api/meet/[id]/chat.
const savedDwi: ChatMsg = {
  id: 'msg-dwi-001',
  senderId: DWI.userId,
  senderName: 'DWI RAMADANU',
  body: 'masuk mas',
  createdAt: '2026-12-11T03:51:00.000Z',
};

console.log('§1 Reproduksi bug dengan payload LAMA (server sebelum fix)');
{
  let list: ChatMsg[] = [];
  list = appendChat(list, savedDwi); // bubble lokal pengirim (biru, nama asli)
  const echo = mapSseChatOld(buildOldPayload(DWI, 'masuk mas'));
  list = appendChat(list, echo); // echo SSE tiba
  check('pesan sendiri DOBEL dengan payload lama (bug ter-reproduksi)', list.length === 2, `dapat ${list.length}`);
  check('bubble ke-2 bernama "Peserta"', list[1]?.senderName === 'Peserta', `dapat "${list[1]?.senderName}"`);
}

console.log('§2 Perbaikan: payload BARU + mapping client baru');
{
  // Pesan sendiri: lokal + echo SSE (id sama) → 1 bubble, nama asli.
  let list: ChatMsg[] = [];
  list = appendChat(list, savedDwi);
  const echoPayload = buildChatBroadcastPayload(DWI, { ...savedDwi, isPrivate: false });
  const echo = mapSseChatNew(echoPayload);
  list = appendChat(list, echo);
  check('pesan sendiri 1 bubble', list.length === 1, `dapat ${list.length}`);
  check('bubble bernama "DWI RAMADANU"', list[0]?.senderName === 'DWI RAMADANU', `dapat "${list[0]?.senderName}"`);
  check('payload broadcast memuat id pesan tersimpan', echoPayload.id === savedDwi.id);
  check('payload broadcast memuat senderId pengirim', echoPayload.senderId === DWI.userId);
  check('payload broadcast memuat senderName pengirim', echoPayload.senderName === 'DWI RAMADANU');
  check('payload broadcast memuat createdAt pesan tersimpan', echoPayload.createdAt === savedDwi.createdAt);

  // Pesan lawan: hanya broadcast yang tiba di layar DWI → 1 bubble, nama asli.
  let list2: ChatMsg[] = [];
  const savedBudi: ChatMsg = {
    id: 'msg-budi-001',
    senderId: BUDI.userId,
    senderName: 'Budi Santoso',
    body: 'test mas',
    createdAt: '2026-12-11T03:50:00.000Z',
  };
  const remote = mapSseChatNew(buildChatBroadcastPayload(BUDI, { ...savedBudi, isPrivate: false }));
  list2 = appendChat(list2, remote);
  check('pesan lawan 1 bubble', list2.length === 1, `dapat ${list2.length}`);
  check('pesan lawan bernama "Budi Santoso" (bukan "Peserta")', list2[0]?.senderName === 'Budi Santoso', `dapat "${list2[0]?.senderName}"`);

  // Pesan tamu: senderId null, nama tamu tetap tampil, echo ter-dedup via id.
  let list3: ChatMsg[] = [];
  const savedGuest: ChatMsg = {
    id: 'msg-guest-001',
    senderId: null,
    senderName: 'Tamu Undangan',
    body: 'halo',
    createdAt: '2026-12-11T03:52:00.000Z',
  };
  list3 = appendChat(list3, savedGuest);
  const guestPayload = buildChatBroadcastPayload(GUEST, { ...savedGuest, isPrivate: false });
  const guestEcho = mapSseChatNew(guestPayload);
  list3 = appendChat(list3, guestEcho);
  check('pesan tamu 1 bubble', list3.length === 1, `dapat ${list3.length}`);
  check('pesan tamu bernama "Tamu Undangan"', list3[0]?.senderName === 'Tamu Undangan', `dapat "${list3[0]?.senderName}"`);
  check('payload tamu senderId null di server (tamu tanpa userId)', guestPayload.senderId === null);
  check(
    'mapping tamu: senderId = peerId tamu (agar cek "mine" jalan)',
    guestEcho.senderId === 'guest:part-123',
    `dapat "${guestEcho.senderId}"`
  );

  // Pesan privat: payload tetap membawa recipientId (publish terarah tidak berubah).
  const priv = buildChatBroadcastPayload(DWI, {
    ...savedDwi,
    isPrivate: true,
    recipientId: BUDI.userId,
  });
  check('pesan privat membawa recipientId', priv.recipientId === BUDI.userId);
  check('pesan privat membawa id', priv.id === savedDwi.id);
}

console.log('§3 Fallback client untuk payload lama (tanpa id): nama diperbaiki, dobel tetap');
{
  let list: ChatMsg[] = [];
  list = appendChat(list, savedDwi);
  const echo = mapSseChatNew(buildOldPayload(DWI, 'masuk mas'));
  list = appendChat(list, echo);
  check('tanpa id di payload, echo tetap dobel (dedup butuh id)', list.length === 2, `dapat ${list.length}`);
  check('tapi bubble ke-2 kini bernama asli (fallback displayName)', list[1]?.senderName === 'DWI RAMADANU', `dapat "${list[1]?.senderName}"`);
}

console.log('§4 Aserti sumber (fix tidak hilang diam-diam)');
{
  const route = readFileSync('app/api/meet/[id]/signal/route.ts', 'utf8');
  const room = readFileSync('components/meet/MeetingRoom.tsx', 'utf8');
  check('route memakai buildChatBroadcastPayload', route.includes('buildChatBroadcastPayload(identity,'));
  check('route masih publish chat privat terarah', route.includes("publish(meeting.id, 'chat', payload, { to: recipient })"));
  check('route masih publish chat broadcast ke semua peer', route.includes("publish(meeting.id, 'chat', payload);"));
  check('client fallback senderName dari displayName', room.includes("raw.senderName ?? raw.displayName ?? 'Peserta'"));
  check('client fallback senderId dari from', room.includes("typeof raw.from === 'string'"));
}

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
