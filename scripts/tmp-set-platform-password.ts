// One-off helper (2026-11-30): set password PlatformUser (master) untuk
// admin tenant baru yang dibuat tanpa password saat approve pendaftaran.
//
// Latar: forgot-password TIDAK mengirim email (hanya mencatat link reset di
// console server) dan hanya mencari di tabel User legacy — akun Client Admin
// baru hanya ada sebagai PlatformUser di master, jadi reset tidak pernah
// jalan untuk mereka. Script ini mengisi passwordHash PlatformUser langsung.
//
// Usage (PowerShell, dari root repo):
//   $s = Read-Host 'Password baru untuk admin (min 8 karakter)' -AsSecureString
//   $env:WOORK_NEW_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
//   npx tsx scripts/tmp-set-platform-password.ts ramaytx@gmail.com
//   Remove-Item Env:WOORK_NEW_PASSWORD
// Password tidak pernah dicetak. Hapus file ini setelah dipakai.
import { masterPrisma } from '../lib/tenant/master';
import { hashPassword } from '../lib/password';

async function main(): Promise<void> {
  const email = (process.argv[2] || '').toLowerCase().trim();
  const password = process.env.WOORK_NEW_PASSWORD || '';
  if (!email || !email.includes('@')) {
    console.error('Pakai: npx tsx scripts/tmp-set-platform-password.ts <email>');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('WOORK_NEW_PASSWORD belum di-set atau kurang dari 8 karakter.');
    process.exit(1);
  }
  const user = await masterPrisma.platformUser.findUnique({ where: { email } });
  if (!user) {
    console.error(`PlatformUser ${email} tidak ditemukan di master.`);
    process.exit(1);
  }
  await masterPrisma.platformUser.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(password) },
  });
  console.log(`OK — password ${email} sudah diatur. Admin bisa login di https://woork.id/login.`);
  await masterPrisma.$disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
