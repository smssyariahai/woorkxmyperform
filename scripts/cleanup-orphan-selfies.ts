// Hapus foto selfie YATIM (Fase 3 — retensi).
//
// Foto yatim = file di uploads/absensi/ yang TIDAK dirujuk record absensi
// mana pun (tidak ada di checkInPhotoPath/checkOutPhotoPath di SEMUA
// database tenant + legacy) DAN tanggal di nama file lebih tua dari
// ORPHAN_SELFIE_RETENTION_DAYS (30 hari). Foto yang masih dirujuk record
// TIDAK PERNAH dihapus skrip ini, berapa pun usianya — foto adalah bukti
// kehadiran. File yatim tidak punya pemilik dan tidak bisa dilihat siapa
// pun (GET /api/absensi/photo mengembalikan 404), jadi penghapusannya
// tidak menghilangkan bukti apa pun.
//
// Keamanan:
//   - Hanya file yang cocok pola nama selfie (SELFIE_NAME_RE) yang
//     dipertimbangkan; file lain di uploads/absensi disentuh.
//   - Daftar rujukan dikumpulkan dari semua tenant AKTIF + DB legacy
//     sebelum ada file yang dihapus.
//   - Default = DRY-RUN (hanya daftar). Hapus beneran HANYA dengan
//     --confirm. Tanpa cron di v1 — jalankan manual/berkala dari VM.
//
//   npx tsx --env-file=.env scripts/cleanup-orphan-selfies.ts           # dry-run
//   npx tsx --env-file=.env scripts/cleanup-orphan-selfies.ts --confirm # hapus
import { unlink } from 'fs/promises';
import { join } from 'path';
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { legacyPrisma } from '../lib/db';
import {
  ORPHAN_SELFIE_RETENTION_DAYS,
  SELFIE_UPLOAD_DIR,
  findOrphanSelfies,
} from '../lib/attendance/photo';

/** Semua path foto yang masih dirujuk record (semua tenant + legacy). */
export async function collectReferencedSelfiePaths(): Promise<Set<string>> {
  const referenced = new Set<string>();
  const add = (rows: Array<{ checkInPhotoPath: string | null; checkOutPhotoPath: string | null }>) => {
    for (const r of rows) {
      if (r.checkInPhotoPath) referenced.add(r.checkInPhotoPath);
      if (r.checkOutPhotoPath) referenced.add(r.checkOutPhotoPath);
    }
  };
  // Legacy (org lama).
  try {
    add(
      await legacyPrisma.attendanceRecord.findMany({
        select: { checkInPhotoPath: true, checkOutPhotoPath: true },
      })
    );
  } catch (e) {
    console.log(`[cleanup-selfies] legacy tidak terbaca (lanjut): ${(e as Error).message}`);
  }
  // Semua tenant AKTIF.
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true },
  });
  for (const t of tenants) {
    try {
      const client = await getTenantClientForCode(t.tenantCode);
      add(
        await client.attendanceRecord.findMany({
          select: { checkInPhotoPath: true, checkOutPhotoPath: true },
        })
      );
    } catch (e) {
      console.log(`[cleanup-selfies] ${t.tenantCode} tidak terbaca (lanjut): ${(e as Error).message}`);
    }
  }
  return referenced;
}

async function main(): Promise<void> {
  const confirm = process.argv.includes('--confirm');
  const dir = join(process.cwd(), 'uploads', SELFIE_UPLOAD_DIR);
  console.log(
    `[cleanup-selfies] retensi yatim ${ORPHAN_SELFIE_RETENTION_DAYS} hari; mode: ${confirm ? 'HAPUS' : 'dry-run (tambah --confirm untuk menghapus)'}`
  );
  const referenced = await collectReferencedSelfiePaths();
  console.log(`[cleanup-selfies] path foto dirujuk record: ${referenced.size}`);
  const orphans = findOrphanSelfies({ dir, referenced });
  console.log(`[cleanup-selfies] file yatim > ${ORPHAN_SELFIE_RETENTION_DAYS} hari: ${orphans.length}`);
  let deleted = 0;
  for (const o of orphans) {
    console.log(`[cleanup-selfies] ${confirm ? 'hapus' : 'akan hapus'}: ${o.fileName} (${o.dateKey})`);
    if (confirm) {
      await unlink(o.fullPath);
      deleted++;
    }
  }
  console.log(`[cleanup-selfies] selesai — ${confirm ? `dihapus: ${deleted}` : `kandidat: ${orphans.length} (dry-run, tidak ada yang dihapus)`}`);
  await masterPrisma.$disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('[cleanup-selfies] GAGAL:', e);
  process.exit(1);
});
