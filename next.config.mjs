/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
