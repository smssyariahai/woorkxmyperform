// Website Builder 2.0 (Fase 1) — renderer publik bersama.
//
// SATU renderer dipakai editor (preview Puck), preview privat, dan situs
// publik — <Render> dengan `websiteConfig` yang sama. Data Puck JSON
// (root/content/zones) dirender apa adanya; tidak ada transformasi
// khusus publik vs editor.
'use client';

import { Render, type Data } from '@measured/puck';
import { websiteConfig } from '@/lib/website/puck-config';

/** Render dokumen Puck (WebsiteDocument.content / snapshot publikasi). */
export function WebsiteRenderer({ data }: { data: Data }) {
  return (
    <div className="min-h-screen bg-canvas">
      <Render config={websiteConfig} data={data} />
    </div>
  );
}
