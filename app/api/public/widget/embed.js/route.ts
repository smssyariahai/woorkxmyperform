// GET /api/public/widget/embed.js — script widget publik (Inbox
// Fase 5). Tanpa data tenant di dalamnya (slug dibaca dari atribut
// data-site snippet); boleh di-cache & dimuat dari origin mana pun —
// gerbang sesungguhnya ada di endpoint config/sesi/pesan.
import { WIDGET_EMBED_JS } from '@/lib/inbox/website-widget-script';

export const dynamic = 'force-static';

export async function GET() {
  return new Response(WIDGET_EMBED_JS, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
