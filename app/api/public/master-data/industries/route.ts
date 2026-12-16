import { cachedPublic, publicReadRateLimit, PUBLIC_CACHE_TTL_MS } from '@/lib/public-cache';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { MASTER_INDUSTRIES } from '@/lib/perusahaan/master-data-seed';

export const dynamic = 'force-dynamic';

type IndustryRow = {
  code: string;
  name: string;
  slug: string;
  description: string | null;
  category: string | null;
  aliases: string[];
  searchKeywords: string[];
  sortOrder: number;
};

function toRow(r: {
  code: string;
  name: string;
  slug: string;
  description: string | null;
  category: string | null;
  aliases: string[];
  searchKeywords: string[];
  sortOrder: number;
}): IndustryRow {
  return {
    code: r.code,
    name: r.name,
    slug: r.slug,
    description: r.description,
    category: r.category,
    aliases: r.aliases,
    searchKeywords: r.searchKeywords,
    sortOrder: r.sortOrder,
  };
}

/**
 * GET /api/public/master-data/industries[?q=...] — daftar industri aktif
 * untuk form registrasi / perusahaan (Smart Autocomplete, Fase 1).
 * Tanpa auth (seperti /api/public/pricing). `q` difilter server-side
 * terhadap nama, code, slug, alias, keyword, dan kategori.
 * Fallback: bila tabel belum termigrasi, kembalikan data seed statis agar
 * form tetap jalan (sumber kebenaran yang sama dengan seed).
 */
export async function GET(req: Request) {
  const limited = await publicReadRateLimit(req);
  if (limited) return limited;
  try {
    const q = new URL(req.url).searchParams.get('q')?.trim().toLowerCase() || '';
    let rows: IndustryRow[];
    try {
      const data = await cachedPublic('master-data:industries', PUBLIC_CACHE_TTL_MS, () =>
        masterPrisma.masterIndustry.findMany({
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
        }),
      );
      rows = data.map(toRow);
    } catch (e) {
      console.warn('[master-data/industries] DB belum termigrasi, pakai data seed:', e);
      rows = MASTER_INDUSTRIES.map((i) => ({ ...i, description: i.description ?? null }));
    }
    if (q) {
      rows = rows.filter((r) => {
        const haystack = [
          r.name,
          r.code,
          r.slug,
          r.category ?? '',
          ...r.aliases,
          ...r.searchKeywords,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
    }
    return apiOk(rows);
  } catch {
    return apiErr('Gagal memuat daftar industri.', 500);
  }
}
