import bcrypt from 'bcryptjs';

const ROUNDS = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/**
 * K-16 (Fase 2 audit): hash dummy untuk menyamakan waktu login akun
 * yang tidak ada / tanpa password. Tanpa ini, login email tak dikenal
 * jauh lebih cepat (bcrypt hanya jalan bila user ada) sehingga bisa
 * dipakai menebak email terdaftar. Hash ini dari string acak yang
 * sudah dibuang — bukan kredensial siapa pun.
 */
const DUMMY_HASH = '$2a$12$Y11UKToFAI2Pqd/26cEEbeeDqvLZSq/pqtjhPgCxjKiCTsVa0BdFa';

export async function verifyPasswordDummy(plain: string): Promise<void> {
  await verifyPassword(plain, DUMMY_HASH);
}
