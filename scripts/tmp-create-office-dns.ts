// One-off (2026-11-30): buatkan DNS subdomain kantor untuk tenant Jalur B
// yang sudah disetujui tapi record-nya tidak pernah dibuat (approve flow
// lama tidak memanggil ensureOfficeDns). Dijalankan dari server yang punya
// kredensial Cloudflare (CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID di .env).
// Usage: npx tsx scripts/tmp-create-office-dns.ts <subdomain>
// Hapus file ini setelah dipakai.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Muat .env (tsx tidak memuat otomatis) agar CLOUDFLARE_* terbaca.
const envPath = join(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '').trim();
    }
  }
}

import { ensureOfficeDns } from '../lib/cloudflare';

async function main(): Promise<void> {
  const subdomain = (process.argv[2] || '').trim();
  if (!subdomain) {
    console.error('Pakai: npx tsx scripts/tmp-create-office-dns.ts <subdomain>');
    process.exit(1);
  }
  const res = await ensureOfficeDns(subdomain);
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
