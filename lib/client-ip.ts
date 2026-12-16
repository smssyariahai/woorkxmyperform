/**
 * IP client yang dapat dipercaya di belakang Cloudflare Tunnel (K-14).
 *
 * WOORK selalu diakses lewat Cloudflare (tunnel woork-pc di produksi,
 * tunnel woork-full di staging), jadi header yang ditulis Cloudflare
 * sendiri — `CF-Connecting-IP` — adalah sumber kebenaran. Header itu
 * ditimpa Cloudflare pada setiap request yang melewatinya, sehingga
 * client tidak bisa memalsukannya lewat tunnel.
 *
 * `X-Forwarded-For` TIDAK dipercaya mentah: entri pertamanya bisa diisi
 * client sendiri (Cloudflare hanya menambahkan IP asli di belakangnya),
 * jadi fallback-nya adalah entri TERAKHIR (yang ditambahkan proxy
 * terdekat), bukan yang pertama. `x-real-ip` tidak dipakai — tidak ada
 * proxy di rantai WOORK yang menulisnya, jadi isinya murni kiriman
 * client bila ada.
 *
 * Fungsi murni (tanpa DB/Node API) agar bisa dipakai di route handler,
 * server action (lewat headers()), dan authorize NextAuth.
 */

type HeaderGetter = (name: string) => string | null | undefined;

const IP_RE = /^[0-9a-fA-F:.]+$/;

function cleanIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ip = raw.trim();
  // Tolak nilai aneh (spasi, koma, teks bebas) agar tidak masuk bucket
  // rate-limit / kolom audit sebagai string sembarangan.
  if (!ip || ip.length > 45 || !IP_RE.test(ip)) return null;
  return ip;
}

export function clientIpFromHeaders(get: HeaderGetter): string {
  const cf = cleanIp(get('cf-connecting-ip'));
  if (cf) return cf;
  const xff = get('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
    // Entri terakhir = ditambahkan proxy terdekat (Cloudflare/tunnel);
    // entri awal bisa dipalsukan client.
    const last = cleanIp(parts[parts.length - 1]);
    if (last) return last;
  }
  return 'unknown';
}

export function getClientIpFromRequest(req: Request): string {
  return clientIpFromHeaders((n) => req.headers.get(n));
}
