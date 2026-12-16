/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // K-26 (Fase 2 audit 2026-12-16): header keamanan dasar untuk semua
  // respons. CSP penuh (script-src) bertahap — yang dipasang sekarang
  // hanya direktif yang tidak memutus aplikasi: anti-clickjacking
  // (frame-ancestors 'self'; widget website adalah script, bukan
  // iframe, jadi tidak terdampak), object-src, base-uri, form-action.
  // Kamera/mikrofon/geolokasi tetap boleh untuk origin sendiri
  // (MEET + absensi selfie/GPS).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'",
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
          { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
        ],
      },
    ];
  },
  experimental: {
    serverActions: { bodySizeLimit: '2mb' },
    instrumentationHook: true,
  },
  // Redirect untuk URL TAL lama yang salah (tanpa prefix "tal-"): link di
  // dalam aplikasi sempat mengarah ke /tal/tim-saya/* sehingga 404.
  // Link sudah diperbaiki ke /tal/tal-tim-saya/*; redirect ini menjaga
  // bookmark/riwayat yang masih memakai URL lama.
  async redirects() {
    return [
      {
        source: '/tal/tim-saya/:path*',
        destination: '/tal/tal-tim-saya/:path*',
        permanent: false,
      },
      {
        source: '/karir/:path*',
        destination: '/jobs/:path*',
        permanent: true,
      },
      // Halaman Pengaturan Kantor dihapus 2026-12-01 (isinya pindah ke
      // Website Builder); redirect menjaga bookmark/riwayat lama.
      {
        source: '/admin-kantor/office',
        destination: '/website',
        permanent: true,
      },
      // Halaman Peran Platform digabung ke Admin WOORK 2026-12-07
      // (daftar role + pemegang kini tampil di kartu role sana);
      // redirect menjaga bookmark/riwayat lama.
      {
        source: '/admin/peran-platform',
        destination: '/admin/platform-admins',
        permanent: true,
      },
    ];
  },
};
export default nextConfig;
