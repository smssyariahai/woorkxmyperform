// Seed master data perusahaan — WOORK Company Management 2.1, Fase 1.
// Idempotent: upsert per code; aman dijalankan ulang (hitungan tetap sama).
// Data = lib/perusahaan/master-data-seed.ts (satu source of truth).
// Target: master DB (woork_master) SAJA — JANGAN jalankan ke tenant DB.
//   npx tsx scripts/seed-company-master-data.ts
import { masterPrisma } from '../lib/tenant/master';
import {
  MASTER_INDUSTRIES,
  MASTER_BUSINESS_TYPES,
  MASTER_BUSINESS_ENTITY_TYPES,
} from '../lib/perusahaan/master-data-seed';

async function main() {
  for (const ind of MASTER_INDUSTRIES) {
    await masterPrisma.masterIndustry.upsert({
      where: { code: ind.code },
      update: {
        name: ind.name,
        slug: ind.slug,
        description: ind.description,
        category: ind.category,
        searchKeywords: ind.searchKeywords,
        aliases: ind.aliases,
        sortOrder: ind.sortOrder,
        isActive: true,
      },
      create: { ...ind, isActive: true },
    });
  }
  for (const bt of MASTER_BUSINESS_TYPES) {
    await masterPrisma.masterBusinessType.upsert({
      where: { code: bt.code },
      update: { name: bt.name, description: bt.description, sortOrder: bt.sortOrder, isActive: true },
      create: { ...bt, isActive: true },
    });
  }
  for (const et of MASTER_BUSINESS_ENTITY_TYPES) {
    await masterPrisma.masterBusinessEntityType.upsert({
      where: { code: et.code },
      update: { name: et.name, description: et.description, sortOrder: et.sortOrder, isActive: true },
      create: { ...et, isActive: true },
    });
  }
  const counts = {
    industries: await masterPrisma.masterIndustry.count({ where: { isActive: true } }),
    industriesTotal: await masterPrisma.masterIndustry.count(),
    businessTypes: await masterPrisma.masterBusinessType.count({ where: { isActive: true } }),
    entityTypes: await masterPrisma.masterBusinessEntityType.count({ where: { isActive: true } }),
  };
  console.log('SEED_COMPANY_MASTER_DATA_OK', JSON.stringify(counts));
}

main().catch((e) => {
  console.error('SEED_COMPANY_MASTER_DATA_FAIL', e);
  process.exit(1);
});
