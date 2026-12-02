// Seed kebijakan verifikasi perusahaan aktif — WOORK Company Management
// 2.1, Fase 8. Idempotent: upsert per key; aman dijalankan ulang
// (hitungan tetap sama). Target: master DB (woork_master) SAJA.
//   npx tsx scripts/seed-verification-policy.ts
import { masterPrisma } from '../lib/tenant/master';
import { VERIFICATION_POLICIES_SEED } from '../lib/perusahaan/verification-policy-seed';

async function main() {
  let created = 0;
  let updated = 0;
  for (const p of VERIFICATION_POLICIES_SEED) {
    const existing = await masterPrisma.companyVerificationPolicy.findUnique({
      where: { key: p.key },
      select: { id: true },
    });
    if (existing) {
      await masterPrisma.companyVerificationPolicy.update({
        where: { id: existing.id },
        data: { ...p },
      });
      updated += 1;
    } else {
      await masterPrisma.companyVerificationPolicy.create({ data: { ...p } });
      created += 1;
    }
  }
  // Satu default aktif: bila seed ini default, cabut default lain.
  await masterPrisma.companyVerificationPolicy.updateMany({
    where: { isDefault: true, key: { not: 'DEFAULT' } },
    data: { isDefault: false },
  });
  const total = await masterPrisma.companyVerificationPolicy.count();
  console.log(`seed-verification-policy: created=${created} updated=${updated} total=${total}`);
  await masterPrisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
