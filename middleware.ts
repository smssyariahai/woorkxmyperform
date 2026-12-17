import NextAuth from 'next-auth';
import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';
import { authConfig } from '@/lib/auth.config';
import { TENANT_HEADER, TENANT_HEADER_SIG, tenantHeaderPayload } from '@/lib/tenant-header';
import {
  bearerTokenFromHeader,
  verifyMobileAccessToken,
} from '@/lib/mobile/access-token';

const { auth } = NextAuth(authConfig);

// Header yang membawa kode tenant dari middleware ke aplikasi. HANYA
// middleware yang boleh menulisnya: nilainya diambil dari JWT
// terverifikasi (bukan dari header kiriman client), dihapus bila tidak
// ada sesi tenant yang ACTIVE, dan SELALU disertai tanda tangan HMAC
// (x-tenant-code-sig, K-7) yang diverifikasi proxy DB — header mentah
// tanpa tanda tangan tidak pernah dipercaya lib/db.ts.

/** Tanda tangan HMAC-SHA256 (hex) atas kode tenant, WebCrypto edge. */
async function signTenantCode(code: string): Promise<string | null> {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || '';
  if (!secret) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(tenantHeaderPayload(code)));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Subdomain yang dicadangkan: tidak di-rewrite ke situs kantor.
const RESERVED_SUB = new Set([
  'www', 'api', 'admin', 'app', 'mail', 'ftp', 'blog', 'shop',
  'woork', 'router', 'karir', 'woork-saas',
  // Subdomain aplikasi di woork.id — jangan jadi situs kantor.
  'staging', 'full',
  // Host staging VPS (tunnel woork-full) — cocok pola *.woork.id, wajib dicadangkan.
  'staging-fgprxrfzsuzvhmqc',
]);

const PUBLIC_PATHS = [
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/verify-email', // tautan verifikasi email pendaftaran (K-5)
  '/reset-password',
  '/pricing',
  '/features',
  '/jobs',
  '/o',
  '/daftar-perusahaan', // wizard publik pendaftaran perusahaan (Fase 6)
  '/syarat-ketentuan', // halaman legal publik (Fase 6)
  '/kebijakan-privasi', // halaman legal publik (Fase 6)
  '/esign/sign', // tautan tanda tangan: dicek kedaluwarsanya sebelum login
  '/meet/guest', // tautan undangan tamu WOORK MEET: dicek tokennya sebelum login
  '/meet/live', // room publik tamu WOORK MEET (?token=): tanpa login, dicek tokennya di halaman
  // PWA/TWA: manifest, service worker, ikon, dan assetlinks harus bisa
  // diambil tanpa login (verifikasi domain Android + installable).
  '/manifest.json',
  '/sw.js',
  '/icons',
  '/.well-known',
];

// Halaman login admin (/admin) bersifat publik TAPI persis di path itu saja:
// '/admin/*' (area Administrator Pusat) tetap butuh login.
const PUBLIC_EXACT = new Set(['/admin']);

const innerAuth = auth((req) => {
  const { pathname } = req.nextUrl;
  const isLoggedIn = !!req.auth;


  const isPublic =
    PUBLIC_EXACT.has(pathname) ||
    PUBLIC_PATHS.some(
      (p) => pathname === p || (p !== '/' && pathname.startsWith(p + '/'))
    );

  if (!isLoggedIn && !isPublic && !pathname.startsWith('/api/')) {
    const url = req.nextUrl.clone();
    // Area Administrator Pusat yang belum login -> pintu login admin (/admin),
    // area kantor -> pintu login kantor (/login).
    url.pathname = pathname.startsWith('/admin/') ? '/admin' : '/login';
    url.searchParams.set('callbackUrl', pathname);
    return Response.redirect(url);
  }

  // Pengalihan "sudah login" untuk /login & /admin TIDAK di sini: middleware
  // (edge) tidak bisa melihat peran (isSuperAdmin) dari token. Masing-masing
  // halaman login mengarahkan sendiri secara server-side (lihat
  // app/(auth)/login/page.tsx dan app/(auth)/admin/page.tsx).
  if (isLoggedIn && pathname === '/register') {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    return Response.redirect(url);
  }
});

// Path API yang datanya publik (legacy) — jangan bawa header tenant.
const TENANT_HEADER_SKIP_API = [
  '/api/public/', // data publik lintas perusahaan (lowongan, dsb.)
  '/api/esign/sign/', // tautan tanda tangan publik (token)
  '/api/auth/', // endpoint auth — tidak query data tenant
  '/api/mobile/auth/', // login/refresh/google mobile — master+legacy saja
  '/api/webhooks/', // webhook pihak ketiga — tanpa sesi tenant
];

/**
 * Path yang TIDAK boleh membawa header tenant: halaman/API publik
 * dibaca dari woork_saas (legacy). Bila header ikut terpasang saat
 * pengguna sedang login sebagai tenant, proxy mengarahkan query ke
 * tenant DB — dan query yang memakai relasi yang tidak ada di skema
 * tenant (mis. HrVacancy.organization, _count.candidates) 500.
 * Terbukti live 2026-11-23: /api/public/vacancies 500 dengan cookie
 * tenant, 200 tanpa cookie / dengan cookie legacy.
 */
function skipTenantHeader(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  if (
    PUBLIC_PATHS.some(
      (p) => pathname === p || (p !== '/' && pathname.startsWith(p + '/'))
    )
  ) {
    return true;
  }
  return TENANT_HEADER_SKIP_API.some((p) => pathname.startsWith(p));
}

/**
 * Header request untuk request ini: `x-tenant-code` di-set dari JWT
 * terverifikasi HANYA bila sesi membawa tenantCode DAN tenantStatus
 * ACTIVE — ATAU SUSPENDED bila pemegang sesi adalah OWNER tenant itu
 * (Fase 4: OWNER tetap boleh login saat ditangguhkan untuk melihat status
 * dan menghubungi Master). Bila tidak ada sesi tenant / tenant belum
 * ACTIVE / bukan OWNER yang ditangguhkan → header DIHAPUS (anti-spoofing:
 * apa pun yang dikirim client ditimpa).
 * Gagal decode (tanpa cookie / secret tidak ada) → fail-safe: header
 * dihapus, request jatuh ke legacy. Tanpa DB read di middleware —
 * JWT decode saja; status segar tetap diverifikasi `requireAuth`.
 */
async function tenantHeaders(req: any): Promise<Headers> {
  const modified = new Headers(req.headers);
  // Fase 0 native: Bearer mobile yang sah menerbitkan header tenant
  // ber-HMAC yang SAMA PERSIS dengan jalur cookie (dari klaim token
  // terverifikasi; status segar tetap diverifikasi requireAuth).
  // Bearer tidak sah -> header dihapus (fail-closed, tidak jatuh ke
  // cookie) dan requireAuth menolak 401. Header x-tenant-code kiriman
  // client selalu ditimpa/dihapus di semua jalur (anti-spoofing).
  const bearer = bearerTokenFromHeader(req.headers.get('authorization'));
  if (bearer) {
    const claims = await verifyMobileAccessToken(bearer).catch(() => null);
    const code = claims?.tenantCode ?? undefined;
    const sig =
      code &&
      (claims?.tenantStatus === 'ACTIVE' ||
        (claims?.tenantStatus === 'SUSPENDED' && claims?.role === 'OWNER'))
        ? await signTenantCode(code)
        : null;
    if (code && sig) {
      modified.set(TENANT_HEADER, code);
      modified.set(TENANT_HEADER_SIG, sig);
    } else {
      modified.delete(TENANT_HEADER);
      modified.delete(TENANT_HEADER_SIG);
    }
    return modified;
  }
  try {
    // getToken default secureCookie=false → mencari cookie
    // `authjs.session-token`, padahal aplikasi ini memakai cookie
    // `__Secure-authjs.session-token` (NEXTAUTH_URL https). Coba
    // keduanya agar tahan di semua environment.
    const token =
      (await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie: true })) ??
      (await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie: false }));
    // "Ingat saya" (Fase 5): sesi melewati batas umur absolutnya tidak
    // lagi membawa header tenant; penegakan penuh ada di callback jwt.
    const lifetimeExpired =
      typeof (token as any)?.sessionExpiresAt === 'number' &&
      Date.now() > (token as any).sessionExpiresAt;
    const code = lifetimeExpired
      ? undefined
      : ((token as any)?.tenantCode as string | undefined);
    const status = (token as any)?.tenantStatus as string | undefined;
    const role = (token as any)?.role as string | undefined;
    const sig =
      code && (status === 'ACTIVE' || (status === 'SUSPENDED' && role === 'OWNER'))
        ? await signTenantCode(code)
        : null;
    if (code && sig) {
      modified.set(TENANT_HEADER, code);
      modified.set(TENANT_HEADER_SIG, sig);
    } else {
      // Tanpa secret tidak ada tanda tangan = fail-closed: header
      // dihapus, proxy tidak merutekan ke tenant mana pun.
      modified.delete(TENANT_HEADER);
      modified.delete(TENANT_HEADER_SIG);
    }
  } catch {
    modified.delete(TENANT_HEADER);
    modified.delete(TENANT_HEADER_SIG);
  }
  return modified;
}

// K-24 (Fase 4): batas ukuran body per kelas route dari Content-Length
// SEBELUM handler membuffer file utuh ke memori. Kelas: unggahan
// multipart maks 32 MB (file terbesar sah 10 MB; registrasi publik
// bisa membawa beberapa dokumen sekaligus), JSON privat maks 12 MB
// (foto base64 koperasi 3x2 MB ≈ 8 MB + margin), JSON publik maks
// 2 MB. Body chunked tanpa
// Content-Length tidak tertangkap di sini — route unggahan tetap
// mengecek ukuran file hasil parse (lapis kedua yang sudah ada).
const BODY_LIMITS = { multipart: 32 * 1024 * 1024, json: 12 * 1024 * 1024, publicJson: 2 * 1024 * 1024 };
function bodyTooLarge(req: any): boolean {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const declared = Number(req.headers.get('content-length') || 0);
  if (!Number.isFinite(declared) || declared <= 0) return false;
  const ct = String(req.headers.get('content-type') || '').toLowerCase();
  const path = req.nextUrl.pathname as string;
  const limit = ct.startsWith('multipart/form-data')
    ? BODY_LIMITS.multipart
    : path.startsWith('/api/public/')
      ? BODY_LIMITS.publicJson
      : BODY_LIMITS.json;
  return declared > limit;
}

export default async function middleware(req: any) {
  if (bodyTooLarge(req)) {
    return NextResponse.json(
      { success: false, message: 'Permintaan terlalu besar.', errors: [] },
      { status: 413 },
    );
  }
  // Subdomain kantor -> rewrite ke /o/<subdomain> SEBELUM logika auth.
  // Hanya string matching (edge-safe); validasi DB ada di halaman /o/[subdomain].
  // Jalur rewrite TIDAK disuntik header tenant: halaman /o bersifat
  // publik (tanpa sesi tenant) dan query-nya memakai jalur legacy.
  try {
    const host = String(req.headers.get('host') || '').split(':')[0].toLowerCase();
    // Domain kantor kanonis: woork.id (xsramazys.dev dipertahankan untuk
    // kompatibilitas tautan lama). staging/full sudah dicadangkan di atas.
    const m = host.match(/^([a-z0-9][a-z0-9-]{0,61})\.(woork\.id|xsramazys\.dev)$/);
    if (m && !RESERVED_SUB.has(m[1])) {
      const p = req.nextUrl.pathname;
      // Jangan rewrite API routes & file statis Next — serve langsung.
      // File PWA/TWA juga serve langsung di host mana pun: assetlinks
      // yang ter-rewrite ke /o/<subdomain> akan gagal verifikasi Android.
      if (
        !p.startsWith('/api/') &&
        !p.startsWith('/_next/') &&
        !p.startsWith('/.well-known/') &&
        !p.startsWith('/icons/') &&
        p !== '/manifest.json' &&
        p !== '/sw.js'
      ) {
        const prefix = `/o/${m[1]}`;
        // Hindari prefix ganda bila path sudah /o/<subdomain>/...
        const target = p === '/' ? prefix : (p === prefix || p.startsWith(prefix + '/') ? p : prefix + p);
        const dest = new URL(target, req.url);
        // K-7: jalur rewrite TIDAK boleh meneruskan header tenant
        // kiriman client — halaman /o bersifat publik (legacy), dan
        // header spoof di sini akan merutekan query proxy `prisma`
        // ke DB tenant pilihan penyerang. Strip sebelum rewrite,
        // sama seperti path publik di bawah.
        const headers = new Headers(req.headers);
        headers.delete(TENANT_HEADER);
        headers.delete(TENANT_HEADER_SIG);
        headers.set('x-pathname', target);
        return NextResponse.rewrite(dest, { request: { headers } });
      }
    }
  } catch {
    // abaikan, lanjut ke auth
  }
  // Suntik header tenant dari JWT terverifikasi, lalu jalankan logika
  // auth. Bila auth mengembalikan redirect, pakai apa adanya (header
  // tidak relevan untuk redirect). Bila lanjut, teruskan request dengan
  // header yang sudah dimodifikasi — mutasi `req.headers` saja TIDAK
  // menembus ke handler, harus lewat `NextResponse.next({ request })`.
  // Path publik tidak membawa header tenant sama sekali (data publik =
  // legacy; lihat skipTenantHeader).
  const modified = skipTenantHeader(req.nextUrl.pathname)
    ? (() => {
        const h = new Headers(req.headers);
        h.delete(TENANT_HEADER);
        h.delete(TENANT_HEADER_SIG);
        return h;
      })()
    : await tenantHeaders(req);
  const res = await (innerAuth as any)(req);
  if (res && res.headers?.get('location')) return res;
  // Login-lihat-status (2026-12-03): sesi pendaftar pending HANYA boleh
  // membuka halaman Status Pendaftaran — semua halaman lain (dashboard,
  // modul, /admin) dialihkan ke sana. Jalan API tetap dibuka (API
  // menegakkan otorisasinya sendiri: requireAuth gagal untuk sesi tanpa
  // organizationId) dan halaman publik tetap bebas. Token dibaca langsung
  // dari JWT — authConfig edge-safe tidak menjalankan callback session,
  // jadi flag pending tidak ada di req.auth.user.
  const p = req.nextUrl.pathname;
  if (!p.startsWith('/api/') && !skipTenantHeader(p)) {
    try {
      const token =
        (await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie: true })) ??
        (await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie: false }));
      if ((token as any)?.pendingRegistrationId) {
        return NextResponse.redirect(new URL('/register/status', req.url));
      }
    } catch {
      // abaikan — lanjut seperti biasa
    }
  }
  // Bayar-dulu (2026-12-03): teruskan pathname ke layout dashboard
  // (header `x-pathname`) supaya layout bisa menolak rute modul yang
  // tidak aktif dalam langganan tenant — halaman modul tidak punya
  // gerbang server-side sendiri (client component + data via API).
  modified.set('x-pathname', req.nextUrl.pathname);
  const next = NextResponse.next({ request: { headers: modified } });
  // Pertahankan cookie apa pun yang dipasang wrapper auth (defensif;
  // dengan authConfig edge-safe tanpa callback, normalnya tidak ada).
  try {
    const setCookies: string[] =
      typeof res?.headers?.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res?.headers?.get('set-cookie')
          ? [res.headers.get('set-cookie') as string]
          : [];
    for (const c of setCookies) next.headers.append('set-cookie', c);
  } catch {
    // abaikan
  }
  return next;
}

export const config = {
  // K-7: matcher lama mengecualikan SEMUA path bertitik, sehingga
  // route API bertitik (mis. /api/.../file.json) melewati middleware
  // dan header x-tenant-code kiriman client sampai mentah ke proxy
  // DB. Sekarang: /api/* SELALU lewat middleware (header ditimpa dari
  // JWT / dihapus untuk path publik), dan pengecualian file statis
  // hanya untuk ekstensi aset yang dikenal.
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|mjs|map|txt|xml|json|woff|woff2|ttf|otf|mp3|mp4|webm|wav|ogg|pdf)$).*)',
  ],
};
