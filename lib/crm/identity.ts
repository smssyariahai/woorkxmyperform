// Identitas pelanggan CRM Fase 3 (2026-12-11): kolom ternormalisasi
// (phoneNormalized/emailNormalized) untuk lookup terindeks, identitas
// kanal Meta terpisah dari phone, dan normalisasi nama perusahaan.
//
// Aturan normalisasi telepon/email SATU sumber: lib/crm/duplicates.ts
// (normalizePhone/normalizeEmail) — file ini hanya memakainya.
import { normalizeEmail, normalizePhone } from './duplicates';

export { normalizeEmail, normalizePhone };

/** Data kolom ternormalisasi untuk create/update pelanggan. */
export function customerIdentityData(input: {
  phone?: string | null;
  email?: string | null;
}): { phoneNormalized: string | null; emailNormalized: string | null } {
  return {
    phoneNormalized: normalizePhone(input.phone),
    emailNormalized: normalizeEmail(input.email),
  };
}

/**
 * Normalisasi nama perusahaan: trim + rapatkan spasi + lowercase.
 * HANYA itu — "PT Sari", "Sari", "Sari PT" tetap perusahaan berbeda
 * (tidak menggabung nama mirip ambigu secara agresif).
 */
export function normalizeCompanyName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  return name ? name.toLowerCase() : null;
}

export function cleanCompanyName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  return name || null;
}

export interface IdentityClient {
  customer: {
    findFirst(args: any): Promise<any>;
  };
}

/**
 * Cari pelanggan WA dengan query terindeks (Fase 3): phoneNormalized
 * dulu, lalu waLid — TIDAK memuat semua pelanggan org ke memori
 * (pola lama lib/wa/manager.ts). Fallback baris lama yang belum
 * punya phoneNormalized: cocokkan phone persis bentuk kanonis.
 */
export async function findCustomerByWaIdentity(
  client: IdentityClient,
  organizationId: string,
  input: { phone: string; lid?: string | null },
): Promise<{ id: string; name: string; phone: string | null; waLid: string | null } | null> {
  const select = { id: true, name: true, phone: true, waLid: true };
  const normalized = normalizePhone(input.phone);
  if (normalized) {
    const byPhone = await client.customer.findFirst({
      where: { organizationId, phoneNormalized: normalized },
      select,
    });
    if (byPhone) return byPhone;
    // Baris lama belum ter-backfill (phoneNormalized NULL) tetapi
    // phone tersimpan persis bentuk kanonis 0... — tetap ketemu.
    const legacy = await client.customer.findFirst({
      where: { organizationId, phoneNormalized: null, phone: normalized },
      select,
    });
    if (legacy) return legacy;
  }
  if (input.lid) {
    const byLid = await client.customer.findFirst({
      where: { organizationId, waLid: input.lid },
      select,
    });
    if (byLid) return byLid;
  }
  return null;
}

/** Cari pelanggan Meta lewat channelIdentity terindeks (+fallback legacy meta:). */
export async function findCustomerByChannelIdentity(
  client: IdentityClient,
  organizationId: string,
  channelType: 'FACEBOOK' | 'INSTAGRAM',
  externalId: string,
): Promise<{ id: string } | null> {
  const byIdentity = await client.customer.findFirst({
    where: { organizationId, channelIdentityType: channelType, channelIdentity: externalId },
    select: { id: true },
  });
  if (byIdentity) return byIdentity;
  // Baris belum termigrasi (phone='meta:<id>') — dedup lama utuh.
  return client.customer.findFirst({
    where: { organizationId, phone: `meta:${externalId}` },
    select: { id: true },
  });
}

/**
 * Id penerima Meta untuk outbound: channelIdentity utama, fallback
 * phone 'meta:<id>' lama. Null bila tidak diketahui (jujur, tidak
 * mengarang nomor).
 */
export function metaRecipientId(customer: {
  phone?: string | null;
  channelIdentity?: string | null;
}): string | null {
  if (customer.channelIdentity) return customer.channelIdentity;
  const phone = customer.phone ?? '';
  if (/^meta:/i.test(phone)) return phone.replace(/^meta:/i, '') || null;
  return null;
}

/** Telepon untuk ditampilkan: identitas meta: lama bukan telepon. */
export function displayPhone(customer: { phone?: string | null }): string | null {
  if (!customer.phone || /^meta:/i.test(customer.phone)) return null;
  return customer.phone;
}
