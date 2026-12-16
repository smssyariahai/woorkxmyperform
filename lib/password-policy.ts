// K-33 (Fase 4 audit): kebijakan password baru — minimal 10
// karakter, maksimal 72 BYTE (bcrypt memotong diam-diam di atas
// itu, jadi tolak eksplisit), dan tolak password umum yang bocor
// di mana-mana. Berlaku untuk password BARU; login lama tidak
// terpengaruh.
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72;

const COMMON = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyuiop', '1111111111', '0000000000', 'iloveyou', 'admin123',
  'administrator', 'woork12345', 'indonesia', 'jakarta123', 'bismillah',
  'rahasia123', 'sandi12345', 'katasandi', 'passwordku', 'letmein123',
  'welcome123', 'abc1234567', 'football123', 'sunshine123', 'princess123',
]);

export function passwordPolicyError(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password minimal ${PASSWORD_MIN_LENGTH} karakter.`;
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return 'Password terlalu panjang (maksimal 72 byte).';
  }
  if (COMMON.has(password.toLowerCase())) {
    return 'Password itu terlalu umum. Pilih password lain yang lebih kuat.';
  }
  return null;
}
