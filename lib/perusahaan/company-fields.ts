// Field baru Bagian 2 "Informasi Perusahaan" — Fase 7 tambahan 2
// (Company Management 2.1, 2026-12-02): Nama Brand / Merek Dagang,
// Website Perusahaan, dan Akun Media Sosial.
//
// SATU SUMBER validasi + normalisasi untuk ketiga permukaan form
// (CompanyInfoTab /perusahaan, wizard publik, OfficeWizard) DAN server
// (profil route, tenant-registration, /api/super/offices). File ini
// client-safe (tanpa dependensi Node) supaya bisa diimpor komponen.
//
// Penyimpanan media sosial: SATU kolom JSON (bukan kolom per platform).
// Alasan:
//   1. "Lainnya" butuh nama platform BEBAS + URL — kolom tetap
//      (instagram/facebook/tiktok/x) tidak bisa menampung platform apa pun.
//   2. Jumlah akun tidak tetap (pengguna boleh menambah/menghapus baris).
//   3. Mengikuti pola JSON-string yang sudah ada di repo (Organization.
//      modules, TenantRegistration.packageSnapshotJson/consentJson).
// Bentuk: [{ platform: 'Instagram', url: 'https://...' }, ...]
//   - platform: nama platform bebas (kanonis untuk 4 yang dikenal).
//   - url: selalu dinormalisasi ke http(s) absolut (lihat normalizeWebsite).
// Kolom: Organization.socialLinks (tenant + legacy, JSON string),
// TenantRegistration.socialLinksJson (master, JSON string).

export interface SocialLink {
  platform: string;
  url: string;
}

/** Platform yang dikenal — tampil sebagai pilihan; "Lainnya" = bebas. */
export const SOCIAL_PLATFORMS = ['Instagram', 'Facebook', 'TikTok', 'X'] as const;

/** Batas baris media sosial per perusahaan. */
export const MAX_SOCIAL_LINKS = 10;

export const MAX_BRAND_NAME_LENGTH = 200;
export const MAX_WEBSITE_LENGTH = 500;

/**
 * Normalisasi URL website/media sosial.
 * - Kosong (null/undefined/'') -> null (field opsional, boleh kosong).
 * - Tanpa skema ("perusahaan.com") -> "https://perusahaan.com".
 * - Hanya http/https; hostname wajib mengandung titik (menolak "contoh",
 *   "localhost", "htp://..." dsb.).
 * - Mengembalikan URL kanonis (URL.href). Melempar Error berbahasa
 *   Indonesia bila tidak valid — pemanggil menampilkan pesannya.
 */
export function normalizeWebsite(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_WEBSITE_LENGTH) {
    throw new Error('Alamat website terlalu panjang (maks 500 karakter).');
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(
      'Alamat website tidak valid. Contoh yang benar: https://perusahaan.com',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Alamat website harus memakai http:// atau https://.');
  }
  if (!parsed.hostname.includes('.')) {
    throw new Error(
      'Alamat website tidak valid. Contoh yang benar: https://perusahaan.com',
    );
  }
  return parsed.href;
}

/** Kanonisasi ejaan platform yang dikenal (case-insensitive); sisanya apa adanya. */
function canonicalPlatform(platform: string): string {
  const found = SOCIAL_PLATFORMS.find(
    (p) => p.toLowerCase() === platform.toLowerCase(),
  );
  return found ?? platform;
}

/**
 * Normalisasi daftar media sosial. Menerima array SocialLink ATAU string
 * JSON array (dari FormData / kolom DB). Mengembalikan array bersih
 * (platform kanonis, URL ternormalisasi, duplikat dibuang). Kosong -> [].
 * Melempar Error berbahasa Indonesia bila ada baris yang tidak valid.
 */
export function normalizeSocialLinks(input: unknown): SocialLink[] {
  if (input === null || input === undefined) return [];
  let arr: unknown;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return [];
    try {
      arr = JSON.parse(trimmed);
    } catch {
      throw new Error('Daftar media sosial tidak valid.');
    }
  } else {
    arr = input;
  }
  if (!Array.isArray(arr)) throw new Error('Daftar media sosial tidak valid.');
  if (arr.length > MAX_SOCIAL_LINKS) {
    throw new Error(`Maksimal ${MAX_SOCIAL_LINKS} akun media sosial.`);
  }
  const seen = new Set<string>();
  const out: SocialLink[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') {
      throw new Error('Daftar media sosial tidak valid.');
    }
    const platform = String(
      (item as { platform?: unknown }).platform ?? '',
    ).trim();
    if (!platform) throw new Error('Nama platform media sosial wajib diisi.');
    if (platform.length > 50) {
      throw new Error('Nama platform media sosial terlalu panjang (maks 50 karakter).');
    }
    const rawUrl = (item as { url?: unknown }).url;
    const url = normalizeWebsite(
      typeof rawUrl === 'string' ? rawUrl : null,
    );
    if (!url) {
      throw new Error(`URL media sosial "${platform}" wajib diisi.`);
    }
    const key = `${platform.toLowerCase()}|${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ platform: canonicalPlatform(platform), url });
  }
  return out;
}

/** Serialisasi daftar media sosial ke JSON string untuk kolom DB. */
export function socialLinksToJson(
  links: SocialLink[] | null | undefined,
): string | null {
  if (!links || links.length === 0) return null;
  return JSON.stringify(normalizeSocialLinks(links));
}

/**
 * Parse kolom JSON media sosial (Organization.socialLinks /
 * TenantRegistration.socialLinksJson) menjadi array. Aman: JSON rusak
 * atau bentuk salah -> [] (bukan throw — data lama tidak boleh merusak
 * tampilan profil).
 */
export function parseSocialLinksJson(
  json: string | null | undefined,
): SocialLink[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return normalizeSocialLinks(parsed);
  } catch {
    return [];
  }
}
