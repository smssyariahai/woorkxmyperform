// One-off debug (2026-11-30): jalankan migrate deploy tenant yang gagal
// provisioning dan cetak output LENGKAP — pesan error di job selalu kosong
// ("prisma migrate deploy failed:") sehingga penyebab sebenarnya tidak
// terlihat dari UI. TIDAK PERNAH mencetak URL/kredensial database.
// Usage (PowerShell, dari root repo):
//   npx tsx scripts/tmp-debug-tenant-migrate.ts woork_t_008c5183
// Hapus file ini setelah dipakai.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { masterPrisma } from '../lib/tenant/master';
import { decryptSecret } from '../lib/tenant/crypto';
import { tenantConnectionString } from '../lib/tenant/tenant-db';

const execFileAsync = promisify(execFile);

async function main(): Promise<void> {
  const code = (process.argv[2] || '').trim();
  if (!code) {
    console.error('Pakai: npx tsx scripts/tmp-debug-tenant-migrate.ts <tenantCode>');
    process.exit(1);
  }
  console.log('platform:', process.platform);
  const enginesDir = path.join(process.cwd(), 'node_modules', '@prisma', 'engines');
  try {
    for (const f of fs.readdirSync(enginesDir)) console.log('  engine file:', f);
  } catch {
    console.log('  engines dir TIDAK ADA:', enginesDir);
  }
  // 1) Apakah npx bisa di-spawn dari Node di PC ini?
  try {
    const v = await execFileAsync('npx', ['prisma', '--version'], { timeout: 60_000 });
    console.log('npx prisma --version OK:', (v.stdout + v.stderr).trim().split('\n').slice(0, 5).join(' | '));
  } catch (e: any) {
    console.log('npx prisma --version GAGAL. code:', e?.code, 'signal:', e?.signal);
    console.log('  message:', e?.message);
    console.log('  stdout:', JSON.stringify(e?.stdout ?? null));
    console.log('  stderr:', JSON.stringify(e?.stderr ?? null));
  }
  // 2) Bangun URL tenant dari registry (tanpa pernah mencetaknya).
  const tenant = await masterPrisma.tenant.findUnique({ where: { tenantCode: code } });
  if (!tenant) {
    console.error(`Tenant ${code} tidak ditemukan di master.`);
    process.exit(1);
  }
  const registry = await masterPrisma.tenantDatabaseRegistry.findUnique({ where: { tenantId: tenant.id } });
  if (!registry?.secretReference) {
    console.error('Registry/secret tidak ditemukan — CREATING_DB belum selesai.');
    process.exit(1);
  }
  const dbPassword = decryptSecret(registry.secretReference);
  const tenantUrl = tenantConnectionString(code, dbPassword);
  const redact = (s: string) => s.split(dbPassword).join('[REDACTED]');
  // 3) Jalankan migrate deploy persis seperti server, tapi dengan output penuh.
  try {
    const { stdout, stderr } = await execFileAsync(
      'npx',
      ['prisma', 'migrate', 'deploy', '--schema=prisma/tenant/schema.prisma'],
      {
        cwd: process.cwd(),
        timeout: 180_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, DATABASE_URL: tenantUrl },
      },
    );
    console.log('MIGRATE DEPLOY BERHASIL.');
    console.log('  stdout:', redact(stdout).slice(0, 2000));
    console.log('  stderr:', redact(stderr).slice(0, 2000));
  } catch (e: any) {
    console.log('MIGRATE DEPLOY GAGAL. code:', e?.code, 'signal:', e?.signal);
    console.log('  message:', redact(String(e?.message ?? e)).slice(0, 2000));
    console.log('  stdout:', redact(JSON.stringify(e?.stdout ?? null)).slice(0, 2000));
    console.log('  stderr:', redact(JSON.stringify(e?.stderr ?? null)).slice(0, 2000));
  }
  await masterPrisma.$disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
