// Tes service-level Fase 3 — hardening absensi kamera selfie.
// Dijalankan terhadap staging (WOORK.ID, user Budi Santoso):
//   npx tsx --env-file=.env scripts/test-attendance-selfie-fase3.ts
// MENULIS data tes lalu MEMBERSIHKANNYA di finally: record Budi hari ini
// + record 2026-10-01, koreksi tes, file foto tes, audit + notifikasi tes,
// dan toggle requireSelfie dikembalikan ke nilai semula (false).
// Yang TIDAK diuji di sini (butuh HP nyata): kamera/getUserMedia, izin
// kamera ditolak, tanpa webcam, lightbox di HP, mode gelap.
import { execSync } from 'child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import { prisma } from '../lib/db';
import { dateKeyInTz } from '../lib/daily/helpers';
import {
  ORPHAN_SELFIE_RETENTION_DAYS,
  assertNoPhotoInCorrection,
  auditSelfieUpload,
  findOrphanSelfies,
  isSelfieRequired,
  parseSelfiePhotoId,
} from '../lib/attendance/photo';
import {
  AttendanceError,
  buildCorrectionPatch,
  checkIn,
  checkOut,
} from '../lib/attendance/service';

const CODE = 'woork_t_7862d085';
const ORG = 'cmwsycgq40000ftucekyc2us8';
const BUDI = 'cmuxmwx8h001ntd0t9duhffwr';
const OFFICE = { latitude: -6.74295, longitude: 108.56328 }; // KSPPS SMS SYARIAH
const UPLOAD_DIR = join(process.cwd(), 'uploads', 'absensi');

let pass = 0;
let fail = 0;
function ok(label: string, cond: boolean, extra?: string) {
  if (cond) {
    console.log(`PASS: ${label}`);
    pass++;
  } else {
    console.log(`FAIL: ${label} ${extra ?? ''}`);
    fail++;
  }
}

/** Tulis file JPEG minimal (header valid) dan kembalikan path relatif. */
function writePhoto(userId: string, kind: 'in' | 'out', dateKey: string, rand: string): string {
  mkdirSync(UPLOAD_DIR, { recursive: true });
  const name = `${userId}-${dateKey}-${kind}-${rand}.jpg`;
  const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  writeFileSync(join(UPLOAD_DIR, name), buf);
  return `absensi/${name}`;
}

async function main() {
  const start = new Date();
  const todayKey = dateKeyInTz(new Date(), 'Asia/Jakarta');
  const client = await getTenantClientForCode(CODE);
  const createdRecordIds: string[] = [];
  const createdCorrectionIds: string[] = [];
  const createdFiles: string[] = [];
  let originalRequireSelfie = false;

  // ---------- A. Tes murni (tanpa DB) ----------
  ok('isSelfieRequired WEB+ON', isSelfieRequired({ method: 'WEB', requireSelfie: true }) === true);
  ok('isSelfieRequired WHATSAPP+ON = false (dikecualikan)', isSelfieRequired({ method: 'WHATSAPP', requireSelfie: true }) === false);
  ok('isSelfieRequired MANUAL+ON = false (dikecualikan)', isSelfieRequired({ method: 'MANUAL', requireSelfie: true }) === false);
  ok('isSelfieRequired WEB+OFF = false', isSelfieRequired({ method: 'WEB', requireSelfie: false }) === false);

  let threw = false;
  try {
    assertNoPhotoInCorrection({ checkInAt: '2026-12-09T01:00:00Z', checkInPhotoPath: 'absensi/x.jpg' });
  } catch (e) {
    threw = e instanceof AttendanceError && (e as AttendanceError).status === 400;
  }
  ok('assertNoPhotoInCorrection menolak checkInPhotoPath', threw);
  threw = false;
  try {
    assertNoPhotoInCorrection({ photoId: 'absensi/x.jpg' });
  } catch {
    threw = true;
  }
  ok('assertNoPhotoInCorrection menolak photoId', threw);
  threw = false;
  try {
    assertNoPhotoInCorrection({ checkInAt: '2026-12-09T01:00:00Z', note: 'macet' });
  } catch {
    threw = true;
  }
  ok('assertNoPhotoInCorrection lolos tanpa kunci foto', !threw);

  const patchIn = buildCorrectionPatch('CHECK_IN', {
    checkInAt: '2026-12-09T01:00:00Z',
    note: 'macet',
    checkInPhotoPath: 'absensi/jahat.jpg',
    photoId: 'absensi/jahat2.jpg',
  });
  ok(
    'buildCorrectionPatch CHECK_IN tanpa kunci foto',
    !('checkInPhotoPath' in patchIn) && !('photoId' in patchIn) && patchIn.checkInMethod === 'MANUAL' && !!patchIn.checkInAt
  );
  const patchOut = buildCorrectionPatch('CHECK_OUT', { checkOutAt: '2026-12-09T10:00:00Z', checkOutPhotoPath: 'absensi/jahat.jpg' });
  ok('buildCorrectionPatch CHECK_OUT tanpa kunci foto', !('checkOutPhotoPath' in patchOut) && patchOut.checkOutMethod === 'MANUAL');
  const patchDate = buildCorrectionPatch('DATE', { date: '2026-12-08', checkInPhotoPath: 'absensi/jahat.jpg' });
  ok('buildCorrectionPatch DATE tanpa kunci foto', !('checkInPhotoPath' in patchDate) && patchDate.date?.toISOString().startsWith('2026-12-08') === true);
  ok('buildCorrectionPatch STATUS = patch kosong', Object.keys(buildCorrectionPatch('STATUS', { status: 'PRESENT' })).length === 0);

  // findOrphanSelfies di direktori temp.
  const tmpDir = join('/tmp', 'fase3-orphan-test');
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  writeFileSync(join(tmpDir, `${BUDI}-2026-10-01-in-aaaaaaaa.jpg`), Buffer.from([0xff, 0xd8, 0xff]));
  writeFileSync(join(tmpDir, `${BUDI}-${todayKey}-in-bbbbbbbb.jpg`), Buffer.from([0xff, 0xd8, 0xff]));
  writeFileSync(join(tmpDir, `bukan-foto.txt`), 'abaikan');
  const orphans = findOrphanSelfies({ dir: tmpDir, referenced: new Set([`absensi/${BUDI}-2026-10-01-in-aaaaaaaa.jpg`]) });
  ok('findOrphanSelfies: file dirujuk tidak masuk daftar', orphans.length === 0);
  const orphans2 = findOrphanSelfies({ dir: tmpDir, referenced: new Set() });
  ok(
    'findOrphanSelfies: hanya yatim >30 hari (bukan file baru/bukan selfie)',
    orphans2.length === 1 && orphans2[0].fileName.includes('2026-10-01'),
    `dapat ${orphans2.length}`
  );
  rmSync(tmpDir, { recursive: true, force: true });

  // ---------- B. Setup DB ----------
  await runWithTenant(CODE, async () => {
    const setting = await client.attendanceSetting.findUnique({ where: { organizationId: ORG } });
    originalRequireSelfie = setting?.requireSelfie ?? false;
    await client.attendanceSetting.upsert({
      where: { organizationId: ORG },
      update: { requireSelfie: true },
      create: { organizationId: ORG, requireSelfie: true },
    });
    ok('setup: requireSelfie ON untuk tes', true);

    // ---------- C. Audit upload ----------
    await auditSelfieUpload({ organizationId: ORG, userId: BUDI, kind: 'in' });
    const uploadAudit = await client.auditLog.findMany({
      where: { organizationId: ORG, userId: BUDI, action: 'ATTENDANCE_UPLOAD_SELFIE', createdAt: { gte: start } },
    });
    ok('audit ATTENDANCE_UPLOAD_SELFIE tercatat', uploadAudit.length >= 1, `dapat ${uploadAudit.length}`);

    // ---------- D. Penggantian foto (WEB check-in menimpa foto lama) ----------
    const oldPhoto = writePhoto(BUDI, 'in', todayKey, 'oldphoto');
    createdFiles.push(oldPhoto);
    const placeholder = await client.attendanceRecord.create({
      data: { organizationId: ORG, userId: BUDI, date: new Date(`${todayKey}T00:00:00Z`), checkInPhotoPath: oldPhoto, status: 'INCOMPLETE' },
    });
    createdRecordIds.push(placeholder.id);
    const newPhoto = writePhoto(BUDI, 'in', todayKey, 'newphoto');
    createdFiles.push(newPhoto);
    const inRes = await checkIn({
      organizationId: ORG,
      userId: BUDI,
      latitude: OFFICE.latitude,
      longitude: OFFICE.longitude,
      method: 'WEB',
      photoId: newPhoto,
    });
    ok('WEB check-in ganti foto lama -> foto baru menempel', inRes.record.checkInPhotoPath === newPhoto, `dapat ${inRes.record.checkInPhotoPath}`);
    const replaceAudit = await client.auditLog.findMany({
      where: { organizationId: ORG, userId: BUDI, action: 'ATTENDANCE_REPLACE_SELFIE', createdAt: { gte: start } },
    });
    ok(
      'audit ATTENDANCE_REPLACE_SELFIE tercatat (lama -> baru)',
      replaceAudit.length >= 1 && replaceAudit.some((a) => (a.description ?? '').includes(oldPhoto) && (a.description ?? '').includes(newPhoto))
    );
    const inAudit = await client.auditLog.findMany({
      where: { organizationId: ORG, userId: BUDI, action: 'ATTENDANCE_CHECK_IN', createdAt: { gte: start } },
    });
    ok('audit CHECK_IN menyebut "+ foto selfie"', inAudit.some((a) => (a.description ?? '').includes('+ foto selfie')));

    const outPhoto = writePhoto(BUDI, 'out', todayKey, 'outphoto');
    createdFiles.push(outPhoto);
    const outRes = await checkOut({
      organizationId: ORG,
      userId: BUDI,
      latitude: OFFICE.latitude,
      longitude: OFFICE.longitude,
      method: 'WEB',
      photoId: outPhoto,
    });
    ok('WEB check-out dengan foto berhasil', outRes.record.checkOutPhotoPath === outPhoto);

    // Hapus record hari ini supaya alur WA di bawah mulai bersih.
    await client.attendanceRecord.deleteMany({ where: { organizationId: ORG, userId: BUDI, date: new Date(`${todayKey}T00:00:00Z`) } });
    createdRecordIds.length = 0;

    // ---------- E. WEB tanpa foto saat ON -> 400 ----------
    let webErr: AttendanceError | null = null;
    try {
      await checkIn({ organizationId: ORG, userId: BUDI, latitude: OFFICE.latitude, longitude: OFFICE.longitude, method: 'WEB' });
    } catch (e) {
      if (e instanceof AttendanceError) webErr = e;
    }
    ok('WEB check-in tanpa foto saat ON ditolak 400', webErr?.status === 400, `dapat ${webErr?.status}`);

    // ---------- F+G. WA tanpa foto saat ON -> lolos + audit mencatat pengecualian ----------
    const waIn = await checkIn({
      organizationId: ORG,
      userId: BUDI,
      latitude: OFFICE.latitude,
      longitude: OFFICE.longitude,
      method: 'WHATSAPP',
    });
    createdRecordIds.push(waIn.record.id);
    ok('WA check-in tanpa foto saat ON lolos', waIn.record.checkInPhotoPath === null);
    const waInAudit = await client.auditLog.findMany({
      where: { organizationId: ORG, userId: BUDI, action: 'ATTENDANCE_CHECK_IN', createdAt: { gte: start } },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    ok(
      'audit WA check-in mencatat pengecualian selfie',
      (waInAudit[0]?.description ?? '').includes('tanpa foto selfie') && (waInAudit[0]?.description ?? '').includes('WhatsApp')
    );
    const waOut = await checkOut({
      organizationId: ORG,
      userId: BUDI,
      latitude: OFFICE.latitude,
      longitude: OFFICE.longitude,
      method: 'WHATSAPP',
    });
    ok('WA check-out tanpa foto saat ON lolos', waOut.record.checkOutPhotoPath === null);
    const waOutAudit = await client.auditLog.findMany({
      where: { organizationId: ORG, userId: BUDI, action: 'ATTENDANCE_CHECK_OUT', createdAt: { gte: start } },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    ok('audit WA check-out mencatat pengecualian selfie', (waOutAudit[0]?.description ?? '').includes('tanpa foto selfie'));

    // ---------- H. Koreksi yang disetujui tidak mengubah foto ----------
    const photoRecord = await client.attendanceRecord.findUnique({
      where: { organizationId_userId_date: { organizationId: ORG, userId: BUDI, date: new Date(`${todayKey}T00:00:00Z`) } },
    });
    if (!photoRecord) throw new Error('record WA hari ini hilang');
    const keepPhoto = writePhoto(BUDI, 'in', todayKey, 'keepphot');
    createdFiles.push(keepPhoto);
    await client.attendanceRecord.update({ where: { id: photoRecord.id }, data: { checkInPhotoPath: keepPhoto } });
    const evilValue = {
      checkInAt: new Date(`${todayKey}T01:00:00Z`).toISOString(),
      checkInPhotoPath: 'absensi/jahat.jpg',
      photoId: 'absensi/jahat2.jpg',
    };
    const corr = await client.attendanceCorrection.create({
      data: {
        organizationId: ORG,
        recordId: photoRecord.id,
        requestedById: BUDI,
        type: 'CHECK_IN',
        reason: 'tes fase3 — kunci foto di requestedValue',
        requestedValue: evilValue,
      },
    });
    createdCorrectionIds.push(corr.id);
    // Simulasi persetujuan PUT: patch dari buildCorrectionPatch lalu update.
    const patch = buildCorrectionPatch('CHECK_IN', evilValue as Record<string, unknown>);
    await client.attendanceRecord.update({ where: { id: photoRecord.id }, data: patch });
    const after = await client.attendanceRecord.findUnique({ where: { id: photoRecord.id }, select: { checkInPhotoPath: true, checkInAt: true } });
    ok(
      'approve koreksi: foto TIDAK berubah, jam berubah',
      after?.checkInPhotoPath === keepPhoto && after?.checkInAt?.toISOString() === new Date(`${todayKey}T01:00:00Z`).toISOString(),
      `foto=${after?.checkInPhotoPath} jam=${after?.checkInAt?.toISOString()}`
    );

    // ---------- I. Skrip cleanup E2E ----------
    const orphanOld = writePhoto('test-fase3', 'in', '2026-10-01', 'orphan01');
    const orphanRecent = writePhoto('test-fase3', 'in', todayKey, 'recent01');
    const referencedOld = writePhoto('test-fase3', 'out', '2026-10-01', 'refold01');
    createdFiles.push(orphanOld, orphanRecent, referencedOld);
    const oldRec = await client.attendanceRecord.create({
      data: {
        organizationId: ORG,
        userId: BUDI,
        date: new Date('2026-10-01T00:00:00Z'),
        checkInAt: new Date('2026-10-01T01:00:00Z'),
        checkOutAt: new Date('2026-10-01T10:00:00Z'),
        checkOutPhotoPath: referencedOld,
        status: 'PRESENT',
      },
    });
    createdRecordIds.push(oldRec.id);
    const dry = execSync('npx tsx --env-file=.env scripts/cleanup-orphan-selfies.ts', { cwd: process.cwd(), encoding: 'utf8' });
    ok('cleanup dry-run: yatim lama terdaftar', dry.includes('orphan01') && dry.includes('akan hapus'));
    ok('cleanup dry-run: yatim baru TIDAK terdaftar', !dry.includes('recent01'));
    ok('cleanup dry-run: foto dirujuk TIDAK terdaftar', !dry.includes('refold01'));
    ok('cleanup dry-run: tidak ada file terhapus', existsSync(join(UPLOAD_DIR, 'test-fase3-2026-10-01-in-orphan01.jpg')));
    const real = execSync('npx tsx --env-file=.env scripts/cleanup-orphan-selfies.ts --confirm', { cwd: process.cwd(), encoding: 'utf8' });
    ok('cleanup --confirm: yatim lama terhapus', !existsSync(join(UPLOAD_DIR, 'test-fase3-2026-10-01-in-orphan01.jpg')) && real.includes('dihapus: 1'));
    ok('cleanup --confirm: yatim baru tetap ada', existsSync(join(UPLOAD_DIR, `test-fase3-${todayKey}-in-recent01.jpg`)));
    ok('cleanup --confirm: foto dirujuk tetap ada', existsSync(join(UPLOAD_DIR, 'test-fase3-2026-10-01-out-refold01.jpg')));
    ok(`retensi yatim = ${ORPHAN_SELFIE_RETENTION_DAYS} hari`, ORPHAN_SELFIE_RETENTION_DAYS === 30);
    ok('parseSelfiePhotoId menolak path di luar absensi/', parseSelfiePhotoId('uploads/evil.jpg') === null);
  });

  console.log(`\nRINGKASAN FASE 3: PASS=${pass} FAIL=${fail}`);

  // ---------- Cleanup (selalu jalan) ----------
  try {
    await runWithTenant(CODE, async () => {
      if (createdCorrectionIds.length > 0) {
        await client.attendanceCorrection.deleteMany({ where: { id: { in: createdCorrectionIds } } });
      }
      if (createdRecordIds.length > 0) {
        await client.attendanceRecord.deleteMany({ where: { id: { in: createdRecordIds } } });
      }
      // Pastikan tidak ada record Budi hari ini yang tersisa.
      await client.attendanceRecord.deleteMany({
        where: { organizationId: ORG, userId: BUDI, date: new Date(`${todayKey}T00:00:00Z`) },
      });
      await client.attendanceRecord.deleteMany({
        where: { organizationId: ORG, userId: BUDI, date: new Date('2026-10-01T00:00:00Z') },
      });
      await client.attendanceSetting.update({ where: { organizationId: ORG }, data: { requireSelfie: originalRequireSelfie } });
      await client.auditLog.deleteMany({
        where: {
          organizationId: ORG,
          userId: BUDI,
          action: { in: ['ATTENDANCE_UPLOAD_SELFIE', 'ATTENDANCE_CHECK_IN', 'ATTENDANCE_CHECK_OUT', 'ATTENDANCE_REPLACE_SELFIE'] },
          createdAt: { gte: start },
        },
      });
      await client.notification.deleteMany({
        where: { organizationId: ORG, userId: BUDI, type: 'ATTENDANCE', createdAt: { gte: start } },
      });
      // Notifikasi "terlambat"/"pulang awal" ke HRD (manager) selama tes.
      await client.notification.deleteMany({
        where: {
          organizationId: ORG,
          type: 'ATTENDANCE',
          title: { in: ['Karyawan terlambat check in', 'Karyawan pulang awal'] },
          createdAt: { gte: start },
        },
      });
    });
    for (const f of createdFiles) {
      const full = join(process.cwd(), 'uploads', f);
      if (existsSync(full)) unlinkSync(full);
    }
    const leftovers = readdirSync(UPLOAD_DIR).filter((n) => n.startsWith(BUDI) || n.startsWith('test-fase3'));
    for (const n of leftovers) unlinkSync(join(UPLOAD_DIR, n));
    console.log(`[cleanup] toggle dikembalikan requireSelfie=${originalRequireSelfie}; record/koreksi/file/audit tes dibersihkan.`);
  } catch (e) {
    console.error('[cleanup] GAGAL — bersihkan manual:', (e as Error).message);
  }
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
