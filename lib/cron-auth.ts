// K-45: perbandingan CRON_SECRET timing-safe + fail-closed.
import { timingSafeEqual } from 'node:crypto';

export function isValidCronSecret(req: Request): boolean {
  const secret = process.env.CRON_SECRET || '';
  const got = req.headers.get('x-cron-secret') || '';
  if (!secret || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
