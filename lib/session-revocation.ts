/**
 * Pencabutan sesi JWT (Fase 2 audit 2026-12-16, K-4).
 *
 * JWT sesi berumur 30 hari dan stateless: dulu logout/ganti password
 * tidak mencabut cookie yang sudah terbit (cookie curian tetap sah).
 * Kini tiap identitas punya `tokenVersion` di DB:
 *   - PlatformUser.tokenVersion (master) — otoritas sesi tenant/platform.
 *   - User.tokenVersion (legacy woork_saas) — otoritas sesi legacy.
 * JWT membawa nilai saat login (`tokenVersion` di token; sesi lama
 * tanpa field dianggap 0, sama dengan default DB, jadi tidak ada
 * logout massal saat fitur ini live). `requireAuth` membandingkan
 * nilai JWT dengan DB pada SETIAP panggilan API; callback jwt
 * menandai `_expired` pada refresh berkala (K-17) untuk halaman.
 *
 * Menaikkan versi = mencabut SEMUA sesi pengguna itu di semua
 * perangkat. Itu memang semantik yang dipilih untuk logout, ganti
 * password, dan reset password (oleh sendiri maupun admin): sesudah
 * tindakan itu hanya login baru yang sah.
 *
 * Identitas yang sama bisa ada di kedua penyimpan (email sama di
 * master + legacy) — bump keduanya agar tidak ada jalur yang tertinggal.
 */
import { legacyPrisma } from './db';
import { masterPrisma } from './tenant/master';

/** Nilai tokenVersion dari sesi/JWT; sesi lama tanpa field = 0. */
export function sessionTokenVersion(u: any): number {
  const v = u?.tokenVersion;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * Cabut semua sesi seorang pengguna. Cocokkan berdasarkan id bila
 * diberikan, selain itu email (kedua penyimpan dicoba; yang tidak ada
 * dilewati). Tidak pernah melempar — kegagalan dicatat keras karena
 * berarti sesi lama mungkin masih hidup.
 */
export async function revokeAllSessions(opts: {
  userId?: string | null;
  email?: string | null;
}): Promise<void> {
  const email = opts.email?.toLowerCase().trim() || null;
  const jobs: Array<Promise<unknown>> = [];
  if (opts.userId) {
    jobs.push(
      masterPrisma.platformUser.updateMany({
        where: { id: opts.userId },
        data: { tokenVersion: { increment: 1 } },
      }),
      legacyPrisma.user.updateMany({
        where: { id: opts.userId },
        data: { tokenVersion: { increment: 1 } },
      }),
    );
  }
  if (email) {
    jobs.push(
      masterPrisma.platformUser.updateMany({
        where: { email },
        data: { tokenVersion: { increment: 1 } },
      }),
      legacyPrisma.user.updateMany({
        where: { email },
        data: { tokenVersion: { increment: 1 } },
      }),
    );
  }
  if (jobs.length === 0) return;
  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    if (r.status === 'rejected') {
      console.error(
        '[session-revocation] GAGAL menaikkan tokenVersion — sesi lama mungkin masih berlaku:',
        (r.reason as Error)?.message ?? r.reason,
      );
    }
  }
}
