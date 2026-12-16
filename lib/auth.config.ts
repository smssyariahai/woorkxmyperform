import type { NextAuthConfig } from 'next-auth';

// Konfigurasi edge-safe untuk middleware (tanpa node:crypto, tanpa prisma).
//
// K-18 (Fase 2 audit 2026-12-16): secret sesi wajib ada di production —
// tanpa AUTH_SECRET server menolak start, bukan diam-diam memakai
// secret turunan/default. NEXTAUTH_SECRET lama tetap diterima sebagai
// sumber yang sama agar deploy PC yang masih memakai nama lama tidak
// putus. trustHost dipertahankan: WOORK selalu di belakang Cloudflare
// Tunnel (host diteruskan tunnel), tanpa ini Auth.js menolak host
// woork.id/subdomain tenant.
const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || '';
if (!secret && process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
  throw new Error(
    'AUTH_SECRET belum diatur. Isi AUTH_SECRET di .env lalu restart server.',
  );
}

export const authConfig = {
  trustHost: true,
  ...(secret ? { secret } : {}),
  // Umur JWT 30 hari dipertahankan: risiko utamanya (cookie curian tak
  // bisa dicabut) ditutup tokenVersion K-4 yang dicek requireAuth tiap
  // panggilan; memendekkan umur hanya menambah login ulang bulanan.
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
  // K-35: atribut cookie sesi eksplisit (tidak mengandalkan default
  // Auth.js beta): httpOnly + sameSite lax; secure mengikuti skema
  // NEXTAUTH_URL (https di produksi/tunnel, http hanya dev lokal).
  cookies: {
    sessionToken: {
      name:
        process.env.NEXTAUTH_URL?.startsWith('https://')
          ? '__Secure-authjs.session-token'
          : 'authjs.session-token',
      options: {
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/',
        secure: process.env.NEXTAUTH_URL?.startsWith('https://') ?? false,
      },
    },
  },
  pages: { signIn: '/login', error: '/login' },
  providers: [],
} satisfies NextAuthConfig;
