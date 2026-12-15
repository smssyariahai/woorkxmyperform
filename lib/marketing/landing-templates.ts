/**
 * Registry template landing page woork.id.
 *
 * File ini sengaja murni (tanpa akses database/server) agar aman diimpor
 * Server Component, route API, dan UI Master Admin. Untuk menambah template
 * berikutnya: tambahkan entri di sini, buat komponen landing-nya, lalu
 * daftarkan renderer-nya di app/(marketing)/page.tsx.
 */
export const LANDING_TEMPLATES = [
  {
    key: 'klasik',
    name: 'Klasik',
    description:
      'Landing page sebelumnya: tampilan terang profesional dengan hero workspace, modul, fitur, pipeline, harga, dan FAQ.',
    metadata: {
      title: 'WOORK — Platform Operasional Bisnis Terpadu',
      description:
        'WOORK menyatukan CRM omnichannel (WhatsApp, Instagram, Facebook), HR, koperasi, emas, dan kantor virtual AI dalam satu workspace untuk bisnis Indonesia. Trial 30 hari gratis, tanpa kartu kredit.',
    },
  },
  {
    key: 'enam-dunia',
    name: 'Enam Dunia',
    description:
      'Landing page animasi penuh: Jobs, HR, Sign, Meet, Space, dan Board sebagai enam ruang kantor virtual yang dipandu WOO.',
    metadata: {
      title: 'WOORK.id — Enam Dunia, Satu Kantor Virtual',
      description:
        'Jobs, HR, Sign, Meet, Space, dan Board sebagai enam ruang dalam satu kantor virtual, dipandu WOO lewat WhatsApp 24/7. WOORK menyatukan CRM omnichannel (WhatsApp, Instagram, Facebook), HR, koperasi, emas, dan kantor virtual AI dalam satu workspace untuk bisnis Indonesia. Trial 30 hari gratis, tanpa kartu kredit.',
    },
  },
] as const;

export type LandingTemplateKey = (typeof LANDING_TEMPLATES)[number]['key'];
export type LandingTemplate = (typeof LANDING_TEMPLATES)[number];

export const DEFAULT_LANDING_TEMPLATE: LandingTemplateKey = 'klasik';

export function isLandingTemplateKey(value: unknown): value is LandingTemplateKey {
  return (
    typeof value === 'string' &&
    LANDING_TEMPLATES.some((template) => template.key === value)
  );
}

/** Nilai tidak dikenal dari database/query selalu jatuh ke template default. */
export function normalizeLandingTemplate(value: unknown): LandingTemplateKey {
  return isLandingTemplateKey(value) ? value : DEFAULT_LANDING_TEMPLATE;
}

export function getLandingTemplate(value: unknown): LandingTemplate {
  const key = normalizeLandingTemplate(value);
  return LANDING_TEMPLATES.find((template) => template.key === key) ?? LANDING_TEMPLATES[0];
}
