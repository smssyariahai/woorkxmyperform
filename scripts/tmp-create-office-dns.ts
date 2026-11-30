// One-off (2026-11-30): buatkan DNS subdomain kantor untuk tenant Jalur B
// yang sudah disetujui tapi record-nya tidak pernah dibuat (approve flow
// lama tidak memanggil ensureOfficeDns). Dijalankan dari VM karena kredensial
// Cloudflare (~/.cloudflared/cert.pem) hanya ada di sana.
// Usage: npx tsx scripts/tmp-create-office-dns.ts <subdomain>
// Hapus file ini setelah dipakai.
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
