/**
 * Verifikasi penyelesaian otomatis meeting MEET yang jadwalnya terlewat
 * (dilaporkan user 2026-12-14: meeting 20 Nov & 11 Des masih "Berlangsung").
 *
 * Service-level di DB tenant WOORK.ID staging dengan organizationId uji
 * terisolasi; semua data uji dihapus di finally.
 *
 * Jalankan: npx tsx --env-file=.env scripts/verify-meet-auto-complete.ts
 */
import { randomUUID } from 'node:crypto';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { autoCompleteExpiredMeetings, maybeAutoCompleteMeeting } from '../lib/meet/server';

const WOORK_CODE = 'woork_t_7862d085';
const ORG = `uji-meet-autocomplete-${randomUUID().slice(0, 8)}`;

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

const H = 3600_000;
const M = 60_000;

async function main() {
  const db: any = await getTenantClientForCode(WOORK_CODE);
  const now = Date.now();
  const mk = async (
    title: string,
    status: string,
    startsAt: Date,
    endsAt: Date | null,
    openSessionJoinedAt?: Date
  ) => {
    const m = await db.meeting.create({
      data: {
        organizationId: ORG,
        hostId: 'uji-host',
        title,
        startsAt,
        endsAt,
        status,
      },
    });
    if (openSessionJoinedAt) {
      await db.meetingSession.create({
        data: { meetingId: m.id, userId: 'uji-host', joinedAt: openSessionJoinedAt, leftAt: null },
      });
    }
    return m;
  };

  try {
    // 1. SCHEDULED lewat jadwal (tidak pernah dimulai) -> COMPLETED
    const m1 = await mk('uji scheduled lewat', 'SCHEDULED', new Date(now - 3 * H), new Date(now - 2 * H));
    // 2. ONGOING lewat jadwal, tidak ada sesi terbuka -> COMPLETED
    const m2 = await mk('uji ongoing lewat kosong', 'ONGOING', new Date(now - 3 * H), new Date(now - 2 * H));
    // 3. ONGOING lewat 30 mnt, masih ada sesi terbuka (dalam tenggang) -> tetap ONGOING
    const m3 = await mk(
      'uji ongoing lewat ada orang',
      'ONGOING',
      new Date(now - 90 * M),
      new Date(now - 30 * M),
      new Date(now - 80 * M)
    );
    // 4. ONGOING lewat 3 hari, sesi basi terbuka -> COMPLETED + sesi ditutup di endsAt
    const m4 = await mk(
      'uji ongoing basi 3 hari',
      'ONGOING',
      new Date(now - 3 * 24 * H),
      new Date(now - 3 * 24 * H + H),
      new Date(now - 3 * 24 * H + 5 * M)
    );
    // 5. SCHEDULED masa depan -> tetap SCHEDULED
    const m5 = await mk('uji scheduled depan', 'SCHEDULED', new Date(now + 2 * H), new Date(now + 3 * H));
    // 6. ONGOING tanpa endsAt, mulai 30 mnt lalu (maks 120) -> tetap ONGOING
    const m6 = await mk('uji ongoing tanpa endsAt baru', 'ONGOING', new Date(now - 30 * M), null, new Date(now - 25 * M));
    // 7. ONGOING tanpa endsAt, mulai 5 jam lalu, sesi basi -> COMPLETED
    const m7 = await mk('uji ongoing tanpa endsAt basi', 'ONGOING', new Date(now - 5 * H), null, new Date(now - 5 * H + 5 * M));
    // 8. DRAFT lewat jadwal -> tetap DRAFT
    const m8 = await mk('uji draft lewat', 'DRAFT', new Date(now - 3 * H), new Date(now - 2 * H));
    // 9. CANCELLED lewat jadwal -> tetap CANCELLED
    const m9 = await mk('uji cancelled lewat', 'CANCELLED', new Date(now - 3 * H), new Date(now - 2 * H));

    const done = await runWithTenant(WOORK_CODE, () => autoCompleteExpiredMeetings(ORG));
    check('sapu menyelesaikan 4 meeting', done === 4, `done=${done}`);

    const statusOf = async (id: string) =>
      (await db.meeting.findUnique({ where: { id }, select: { status: true } })).status;

    check('1 SCHEDULED lewat -> COMPLETED', (await statusOf(m1.id)) === 'COMPLETED');
    check('2 ONGOING lewat kosong -> COMPLETED', (await statusOf(m2.id)) === 'COMPLETED');
    check('3 ONGOING lewat ada orang (tenggang) -> tetap ONGOING', (await statusOf(m3.id)) === 'ONGOING');
    check('4 ONGOING basi 3 hari -> COMPLETED', (await statusOf(m4.id)) === 'COMPLETED');
    check('5 SCHEDULED depan -> tetap SCHEDULED', (await statusOf(m5.id)) === 'SCHEDULED');
    check('6 ONGOING tanpa endsAt baru -> tetap ONGOING', (await statusOf(m6.id)) === 'ONGOING');
    check('7 ONGOING tanpa endsAt basi -> COMPLETED', (await statusOf(m7.id)) === 'COMPLETED');
    check('8 DRAFT lewat -> tetap DRAFT', (await statusOf(m8.id)) === 'DRAFT');
    check('9 CANCELLED lewat -> tetap CANCELLED', (await statusOf(m9.id)) === 'CANCELLED');

    // Sesi basi m4 ditutup tepat di endsAt dengan durasi masuk akal (55 mnt).
    const s4 = await db.meetingSession.findFirst({ where: { meetingId: m4.id } });
    check(
      '4b sesi basi ditutup di endsAt',
      !!s4?.leftAt && Math.abs(new Date(s4.leftAt).getTime() - (now - 3 * 24 * H + H)) < 5000,
      `leftAt=${s4?.leftAt}`
    );
    check('4c durasi sesi basi 55 menit', s4?.durationSeconds === 55 * 60, `duration=${s4?.durationSeconds}`);

    // Sesi m3 (masih di dalam) tidak ditutup.
    const s3 = await db.meetingSession.findFirst({ where: { meetingId: m3.id } });
    check('3b sesi aktif tidak ditutup', s3?.leftAt === null);

    // Idempoten: sapu kedua tidak mengubah apa-apa lagi.
    const done2 = await runWithTenant(WOORK_CODE, () => autoCompleteExpiredMeetings(ORG));
    check('sapu kedua idempoten (0)', done2 === 0, `done2=${done2}`);

    // maybeAutoCompleteMeeting langsung pada meeting yang sudah COMPLETED.
    const again = await runWithTenant(WOORK_CODE, () =>
      maybeAutoCompleteMeeting({
        id: m1.id,
        organizationId: ORG,
        status: 'COMPLETED',
        startsAt: m1.startsAt,
        endsAt: m1.endsAt,
      })
    );
    check('maybeAutoCompleteMeeting COMPLETED tetap COMPLETED', again === 'COMPLETED');
  } finally {
    await db.meeting.deleteMany({ where: { organizationId: ORG } }).catch(() => {});
  }

  console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
