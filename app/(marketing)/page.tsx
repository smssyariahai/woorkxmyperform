import { cache } from 'react';
import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import KlasikLanding from '@/components/marketing/klasik/KlasikLanding';
import { getAuthContext } from '@/lib/auth-helpers';
import {
  getActiveLandingTemplate,
  getLandingTrialEnabled,
} from '@/lib/marketing/landing-template-server';
import { metaDescriptionWithTrial } from '@/lib/marketing/trial-copy';
import {
  getLandingTemplate,
  isLandingTemplateKey,
  type LandingTemplateKey,
} from '@/lib/marketing/landing-templates';
import type {
  CatalogModule,
  CatalogStorageTier,
  CatalogUserTier,
  PricingCatalog,
} from '@/components/marketing/PricingCalculator';

// Chunk animasi Enam Dunia hanya dimuat bila template itu yang tampil,
// agar pengunjung template Klasik tidak ikut mengunduhnya.
const EnamDuniaLanding = dynamic(
  () => import('@/components/marketing/enam-dunia/EnamDuniaLanding')
);

type LandingSearchParams = {
  previewTemplate?: string | string[];
};

/**
 * Template aktif dibaca dari database master pada setiap request.
 * Override pratinjau hanya dihormati untuk sesi Administrator Pusat;
 * pengunjung publik (dan user biasa) selalu melihat template aktif.
 * React cache hanya mendeduplikasi pembacaan generateMetadata + page
 * dalam request yang sama — bukan cache antar-request.
 */
const resolveLandingTemplate = cache(
  async (previewTemplate?: string): Promise<LandingTemplateKey> => {
    if (isLandingTemplateKey(previewTemplate)) {
      const ctx = await getAuthContext().catch(() => null);
      if (ctx?.isSuperAdmin) return previewTemplate;
    }
    return getActiveLandingTemplate();
  }
);

function previewTemplateOf(searchParams?: LandingSearchParams): string | undefined {
  const value = searchParams?.previewTemplate;
  return Array.isArray(value) ? value[0] : value;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams?: LandingSearchParams;
}): Promise<Metadata> {
  const [template, trialEnabled] = await Promise.all([
    resolveLandingTemplate(previewTemplateOf(searchParams)).then(getLandingTemplate),
    getLandingTrialEnabled(),
  ]);
  return {
    ...template.metadata,
    description: metaDescriptionWithTrial(template.metadata.description, trialEnabled),
  };
}

/* --------------------------- katalog: live + fallback --------------------------- */

/**
 * Katalog harga diambil live dari GET /api/public/pricing (sumber yang sama
 * dengan formulir pendaftaran). Bila fetch gagal, dipakai FALLBACK_CATALOG —
 * nilai yang sudah terverifikasi live dari API yang sama.
 */
const FALLBACK_CATALOG: PricingCatalog = {
  userTiers: [
    { id: 'fallback-u1', name: 'Sampai 10 pengguna', maxUsers: 10, monthlyPrice: 250000, yearlyPrice: 2500000, isCustomPrice: false, minStorageGb: 100 },
    { id: 'fallback-u2', name: 'Sampai 25 pengguna', maxUsers: 25, monthlyPrice: 450000, yearlyPrice: 4500000, isCustomPrice: false, minStorageGb: 100 },
    { id: 'fallback-u3', name: 'Sampai 50 pengguna', maxUsers: 50, monthlyPrice: 750000, yearlyPrice: 7500000, isCustomPrice: false, minStorageGb: 250 },
    { id: 'fallback-u4', name: 'Sampai 100 pengguna', maxUsers: 100, monthlyPrice: 1250000, yearlyPrice: 12500000, isCustomPrice: false, minStorageGb: 250 },
    { id: 'fallback-u5', name: 'Sampai 200 pengguna', maxUsers: 200, monthlyPrice: 2000000, yearlyPrice: 20000000, isCustomPrice: false, minStorageGb: 500 },
    { id: 'fallback-u6', name: 'Sampai 500 pengguna', maxUsers: 500, monthlyPrice: 4000000, yearlyPrice: 40000000, isCustomPrice: false, minStorageGb: 1000 },
    { id: 'fallback-u7', name: 'Di atas 500 pengguna', maxUsers: null, monthlyPrice: null, yearlyPrice: null, isCustomPrice: true, minStorageGb: 1000 },
  ],
  storageTiers: [
    { id: 'fallback-s1', name: '100 GB', capacityGb: 100, monthlyPrice: 100000, yearlyPrice: 1000000, isCustomPrice: false },
    { id: 'fallback-s2', name: '250 GB', capacityGb: 250, monthlyPrice: 200000, yearlyPrice: 2000000, isCustomPrice: false },
    { id: 'fallback-s3', name: '500 GB', capacityGb: 500, monthlyPrice: 350000, yearlyPrice: 3500000, isCustomPrice: false },
    { id: 'fallback-s4', name: '1 TB', capacityGb: 1000, monthlyPrice: 600000, yearlyPrice: 6000000, isCustomPrice: false },
    { id: 'fallback-s5', name: '2 TB', capacityGb: 2000, monthlyPrice: 1000000, yearlyPrice: 10000000, isCustomPrice: false },
    { id: 'fallback-s6', name: 'Di atas 2 TB', capacityGb: null, monthlyPrice: null, yearlyPrice: null, isCustomPrice: true },
  ],
  modules: [
    { id: 'fallback-m1', moduleKey: 'tal', name: 'TAL', monthlyPrice: 300000, yearlyPrice: 3000000 },
    { id: 'fallback-m2', moduleKey: 'koperasi', name: 'Koperasi Keanggotaan', monthlyPrice: 250000, yearlyPrice: 2500000 },
    { id: 'fallback-m3', moduleKey: 'emas', name: 'Simulasi Emas', monthlyPrice: 250000, yearlyPrice: 2500000 },
    { id: 'fallback-m4', moduleKey: 'islami', name: 'Ekosistem Islami', monthlyPrice: 100000, yearlyPrice: 1000000 },
    { id: 'fallback-m5', moduleKey: 'kantor', name: 'AI Workspace', monthlyPrice: 150000, yearlyPrice: 1500000 },
  ],
  ppnRateBps: 1100,
  trialEnabled: false,
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function toNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function toStr(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function parseCatalog(json: unknown): PricingCatalog | null {
  if (!isRecord(json) || json.success !== true) return null;
  const data = json.data;
  if (!isRecord(data)) return null;

  const userTiers: CatalogUserTier[] = [];
  if (Array.isArray(data.userTiers)) {
    for (const t of data.userTiers) {
      if (!isRecord(t)) continue;
      const id = toStr(t.id);
      const name = toStr(t.name);
      if (!id || !name) continue;
      userTiers.push({
        id,
        name,
        maxUsers: toNum(t.maxUsers),
        monthlyPrice: toNum(t.monthlyPrice),
        yearlyPrice: toNum(t.yearlyPrice),
        isCustomPrice: t.isCustomPrice === true,
        minStorageGb: toNum(t.minStorageGb) ?? 0,
      });
    }
  }

  const storageTiers: CatalogStorageTier[] = [];
  if (Array.isArray(data.storageTiers)) {
    for (const t of data.storageTiers) {
      if (!isRecord(t)) continue;
      const id = toStr(t.id);
      const name = toStr(t.name);
      if (!id || !name) continue;
      storageTiers.push({
        id,
        name,
        capacityGb: toNum(t.capacityGb),
        monthlyPrice: toNum(t.monthlyPrice),
        yearlyPrice: toNum(t.yearlyPrice),
        isCustomPrice: t.isCustomPrice === true,
      });
    }
  }

  const modules: CatalogModule[] = [];
  if (Array.isArray(data.modules)) {
    for (const m of data.modules) {
      if (!isRecord(m)) continue;
      const id = toStr(m.id);
      const moduleKey = toStr(m.moduleKey);
      const name = toStr(m.name);
      const monthlyPrice = toNum(m.monthlyPrice);
      if (!id || !moduleKey || !name || monthlyPrice === null) continue;
      modules.push({
        id,
        moduleKey,
        name,
        monthlyPrice,
        yearlyPrice: toNum(m.yearlyPrice) ?? monthlyPrice * 10,
      });
    }
  }

  const settings = isRecord(data.settings) ? data.settings : {};
  const ppnRateBps = toNum(settings.ppnRateBps) ?? 1100;
  if (userTiers.length === 0 || storageTiers.length === 0) return null;
  // trialEnabled diisi server-side dari BillingSettings di LandingPage
  // (bukan dari respons katalog) agar klaim landing selalu jujur.
  return { userTiers, storageTiers, modules, ppnRateBps, trialEnabled: false };
}

async function loadCatalog(): Promise<PricingCatalog> {
  const base =
    (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '') ||
    `http://localhost:${process.env.PORT || 6753}`;
  try {
    const res = await fetch(`${base}/api/public/pricing`, { next: { revalidate: 3600 } });
    if (!res.ok) return FALLBACK_CATALOG;
    const json: unknown = await res.json();
    return parseCatalog(json) ?? FALLBACK_CATALOG;
  } catch {
    return FALLBACK_CATALOG;
  }
}

export default async function LandingPage({
  searchParams,
}: {
  searchParams?: LandingSearchParams;
}) {
  const [loadedCatalog, template, trialEnabled] = await Promise.all([
    loadCatalog(),
    resolveLandingTemplate(previewTemplateOf(searchParams)),
    getLandingTrialEnabled(),
  ]);
  const catalog: PricingCatalog = { ...loadedCatalog, trialEnabled };

  if (template === 'klasik') {
    return <KlasikLanding catalog={catalog} />;
  }

  return (
    <>
      {/* Font Enam Dunia via <link> + fallback stack di CSS (bukan next/font,
          agar build tidak bergantung jaringan). */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link
        href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
        rel="stylesheet"
      />
      <EnamDuniaLanding catalog={catalog} />
    </>
  );
}
