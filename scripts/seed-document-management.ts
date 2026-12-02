// Seed registry dokumen + profil kompresi — WOORK Company Management 2.1,
// Fase 5. Idempotent: upsert per (businessType, entityTypeCode, docType)
// dan per code profil; aman dijalankan ulang (hitungan tetap sama).
// Data = lib/perusahaan/document-management-seed.ts (satu source of truth).
// Target: master DB (woork_master) SAJA — JANGAN jalankan ke tenant DB.
//   npx tsx scripts/seed-document-management.ts
import { masterPrisma } from '../lib/tenant/master';
import {
  COMPRESSION_PROFILES_SEED,
  DOCUMENT_REQUIREMENTS_SEED,
} from '../lib/perusahaan/document-management-seed';

async function main() {
  for (const r of DOCUMENT_REQUIREMENTS_SEED) {
    // @@unique komposit mengandung entityTypeCode NULL — upsert Prisma
    // tidak bisa memakainya (NULL dianggap berbeda); pakai findFirst.
    const existing = await masterPrisma.documentRequirement.findFirst({
      where: {
        businessType: r.businessType,
        entityTypeCode: r.entityTypeCode,
        docType: r.docType,
      },
      select: { id: true },
    });
    if (existing) {
      await masterPrisma.documentRequirement.update({
        where: { id: existing.id },
        data: {
          label: r.label,
          description: r.description,
          maxBytes: r.maxBytes,
          required: r.required,
          multiple: r.multiple,
          allowedMime: r.allowedMime,
          sortOrder: r.sortOrder,
          isActive: true,
        },
      });
    } else {
      await masterPrisma.documentRequirement.create({ data: { ...r, isActive: true } });
    }
  }
  for (const p of COMPRESSION_PROFILES_SEED) {
    await masterPrisma.compressionProfile.upsert({
      where: { code: p.code },
      update: {
        fileType: p.fileType,
        profile: p.profile,
        targetSizeBytes: p.targetSizeBytes,
        maxInputBytes: p.maxInputBytes,
        minQuality: p.minQuality,
        maxDimension: p.maxDimension,
        engine: p.engine,
        sortOrder: p.sortOrder,
        isActive: true,
      },
      create: { ...p, isActive: true },
    });
  }
  const counts = {
    documentRequirements: await masterPrisma.documentRequirement.count({
      where: { isActive: true },
    }),
    documentRequirementsTotal: await masterPrisma.documentRequirement.count(),
    compressionProfiles: await masterPrisma.compressionProfile.count({
      where: { isActive: true },
    }),
  };
  console.log('SEED_DOCUMENT_MANAGEMENT_OK', JSON.stringify(counts));
}

main().catch((e) => {
  console.error('SEED_DOCUMENT_MANAGEMENT_FAIL', e);
  process.exit(1);
});
