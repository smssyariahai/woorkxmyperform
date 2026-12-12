// Peringatan pelanggan duplikat — Fase 1 CRM milestone C (2026-12-11).
//
// Buat pelanggan manual dengan telepon/email sama dengan pelanggan lain
// di kantor yang sama -> peringatan jelas SEBELUM simpan (API 409 +
// daftar pelanggan mirip), dengan jalan keluar sadar (kirim ulang
// confirmDuplicate=true). BUKAN blokir mutlak, BUKAN unique constraint
// (dedup WA/Meta yang berjalan tidak disentuh).
//
// Normalisasi telepon: abaikan format +62/62/0/spasi/strip; bentuk
// kanonis = 0 + digit pelanggan (mis. 0812...). Identitas Meta di kolom
// phone ('meta:<id>') BUKAN nomor telepon: normalizePhone mengembalikan
// null untuknya, sehingga tidak pernah memicu/mengacaukan peringatan.

/** Bentuk kanonis nomor telepon Indonesia, atau null bila bukan nomor. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^meta:/i.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('62')) digits = '0' + digits.slice(2);
  else if (digits.startsWith('8')) digits = '0' + digits;
  // Nomor valid minimal 9 digit (0 + 8); di bawah itu bukan nomor penuh.
  if (!digits.startsWith('0') || digits.length < 9 || digits.length > 15) return null;
  return digits;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const email = raw.trim().toLowerCase();
  return email.includes('@') ? email : null;
}

export interface DuplicateCandidate {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  match: 'phone' | 'email' | 'both';
}

export interface DuplicateClient {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}

/**
 * Pelanggan lain di kantor yang sama dengan telepon (ternormalisasi)
 * atau email sama. Kandidat diambil SQL org-scoped dengan
 * regexp_replace (digit saja) LIKE akhiran nomor — format tersimpan
 * apa pun (+62/0/spasi/strip) tertangkap; kecocokan persis diputuskan
 * normalisasi di JS. Tanpa kolom/index baru.
 */
export async function findDuplicateCustomers(
  client: DuplicateClient,
  organizationId: string,
  input: { phone?: string | null; email?: string | null; excludeId?: string },
): Promise<DuplicateCandidate[]> {
  const phone = normalizePhone(input.phone);
  const email = normalizeEmail(input.email);
  if (!phone && !email) return [];
  // Akhiran tanpa 0 awal: tersimpan sebagai 0.../62.../8... semuanya
  // berakhiran digit pelanggan yang sama.
  const phoneSuffix = phone ? phone.slice(1) : null;
  // Fase 3: query terindeks atas phoneNormalized/emailNormalized;
  // fallback regexp hanya untuk baris lama belum ter-backfill
  // (phoneNormalized NULL).
  const rows = await client.$queryRawUnsafe<
    Array<{ id: string; name: string; phone: string | null; email: string | null; company: string | null }>
  >(
    `SELECT "id", "name", "phone", "email", "company" FROM "Customer"
     WHERE "organizationId" = $1
       AND (
         ($2::text IS NOT NULL AND ("emailNormalized" = $2
             OR ("emailNormalized" IS NULL AND lower("email") = $2)))
         OR ($4::text IS NOT NULL AND "phoneNormalized" = $4)
         OR ($3::text IS NOT NULL AND "phoneNormalized" IS NULL AND "phone" IS NOT NULL
             AND "phone" NOT ILIKE 'meta:%'
             AND regexp_replace("phone", '\\D', '', 'g') LIKE '%' || $3)
       )
       AND ($5::text IS NULL OR "id" <> $5)
     LIMIT 50`,
    organizationId,
    email,
    phoneSuffix,
    phone,
    input.excludeId ?? null,
  );
  const out: DuplicateCandidate[] = [];
  for (const row of rows) {
    const phoneMatch = !!phone && normalizePhone(row.phone) === phone;
    const emailMatch = !!email && normalizeEmail(row.email) === email;
    if (!phoneMatch && !emailMatch) continue;
    out.push({
      ...row,
      // Jangan tampilkan identitas meta:<id> sebagai "telepon".
      phone: row.phone && /^meta:/i.test(row.phone) ? null : row.phone,
      match: phoneMatch && emailMatch ? 'both' : phoneMatch ? 'phone' : 'email',
    });
  }
  return out;
}
