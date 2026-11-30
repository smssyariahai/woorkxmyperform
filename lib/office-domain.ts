// Domain publik untuk situs kantor tenant: <subdomain>.woork.id
// (diputuskan user 2026-11-30 — sebelumnya xsramazys.dev).
// Dipakai lib/cloudflare.ts (pembuatan DNS), lib/office-site.ts (link),
// middleware.ts (rewrite subdomain), dan route API yang menampilkan siteUrl.
// Modul ini tanpa import apa pun agar aman diimpor client component.
export const OFFICE_DOMAIN = 'woork.id';
