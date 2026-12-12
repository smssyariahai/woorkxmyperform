// Gabung duplikat pelanggan CRM Fase 3 (2026-12-11): kandidat dari
// telepon/email ternormalisasi + nama+perusahaan sama; merge atomik
// satu transaksi memindahkan SEMUA relasi ke survivor, konflik
// field dipilih eksplisit (default survivor bila terisi), audit
// CustomerMergeLog + Activity. Idempotent secara alami: merge
// ulang dengan duplikat yang sudah hilang = 404 jujur, bukan
// menggandakan relasi.
import { customerIdentityData, normalizeCompanyName } from './identity';

export const MERGE_FIELDS = [
  'name', 'phone', 'email', 'companyId', 'stage', 'score', 'ownerId',
  'source', 'industry', 'business', 'interest', 'budget',
  'channelIdentity', 'waLid',
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeChoices = Partial<Record<MergeField, 'survivor' | 'duplicate'>>;

export interface MergeClient {
  $transaction<T>(fn: (tx: any) => Promise<T>): Promise<T>;
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
  customer: { findFirst(args: any): Promise<any> };
}

export interface DuplicatePair {
  reason: 'phone' | 'email' | 'name_company';
  customers: Array<{
    id: string; name: string; phone: string | null; email: string | null;
    company: string | null; stage: string; updatedAt: Date;
  }>;
}

/** Kandidat duplikat per kantor (agregat grup, maks 50 grup). */
export async function findDuplicatePairs(
  client: MergeClient,
  organizationId: string,
): Promise<DuplicatePair[]> {
  const select = `"id", "name",
            CASE WHEN "phone" ILIKE 'meta:%' THEN NULL ELSE "phone" END AS "phone",
            "email", "company", "stage", "updatedAt"`;
  const queries: Array<{ reason: DuplicatePair['reason']; sql: string }> = [
    {
      reason: 'phone',
      sql: `SELECT "phoneNormalized" AS k, ${select} FROM "Customer"
             WHERE "organizationId" = $1 AND "phoneNormalized" IS NOT NULL
               AND "phoneNormalized" IN (
                 SELECT "phoneNormalized" FROM "Customer"
                  WHERE "organizationId" = $1 AND "phoneNormalized" IS NOT NULL
                  GROUP BY "phoneNormalized" HAVING count(*) > 1)
             ORDER BY "updatedAt" DESC LIMIT 200`,
    },
    {
      reason: 'email',
      sql: `SELECT "emailNormalized" AS k, ${select} FROM "Customer"
             WHERE "organizationId" = $1 AND "emailNormalized" IS NOT NULL
               AND "emailNormalized" IN (
                 SELECT "emailNormalized" FROM "Customer"
                  WHERE "organizationId" = $1 AND "emailNormalized" IS NOT NULL
                  GROUP BY "emailNormalized" HAVING count(*) > 1)
             ORDER BY "updatedAt" DESC LIMIT 200`,
    },
    {
      reason: 'name_company',
      sql: `SELECT lower(regexp_replace(trim("name"), '\\s+', ' ', 'g')) || '|' ||
                   lower(regexp_replace(trim(coalesce("company", '')), '\\s+', ' ', 'g')) AS k,
                   ${select} FROM "Customer"
             WHERE "organizationId" = $1 AND "company" IS NOT NULL AND trim("company") <> ''
               AND (lower(regexp_replace(trim("name"), '\\s+', ' ', 'g')),
                    lower(regexp_replace(trim("company"), '\\s+', ' ', 'g'))) IN (
                 SELECT lower(regexp_replace(trim("name"), '\\s+', ' ', 'g')),
                        lower(regexp_replace(trim("company"), '\\s+', ' ', 'g'))
                   FROM "Customer"
                  WHERE "organizationId" = $1 AND "company" IS NOT NULL AND trim("company") <> ''
                  GROUP BY 1, 2 HAVING count(*) > 1)
             ORDER BY "updatedAt" DESC LIMIT 200`,
    },
  ];
  const pairs = new Map<string, DuplicatePair>();
  for (const q of queries) {
    const rows = await client.$queryRawUnsafe<Array<any>>(q.sql, organizationId);
    for (const r of rows) {
      const key = `${q.reason}:${r.k}`;
      let pair = pairs.get(key);
      if (!pair) {
        pair = { reason: q.reason, customers: [] };
        pairs.set(key, pair);
      }
      if (!pair.customers.some((c) => c.id === r.id)) {
        pair.customers.push({
          id: r.id, name: r.name, phone: r.phone, email: r.email,
          company: r.company, stage: r.stage, updatedAt: r.updatedAt,
        });
      }
    }
  }
  return [...pairs.values()].filter((p) => p.customers.length > 1).slice(0, 50);
}

function pick(
  field: MergeField,
  survivor: any,
  duplicate: any,
  choices: MergeChoices,
): any {
  const choice = choices[field];
  if (choice === 'duplicate') return duplicate[field] ?? survivor[field] ?? null;
  if (choice === 'survivor') return survivor[field] ?? null;
  const s = survivor[field];
  return s !== null && s !== undefined && s !== '' ? s : duplicate[field] ?? null;
}

export async function mergeCustomers(
  client: MergeClient,
  organizationId: string,
  actorId: string,
  survivorId: string,
  duplicateId: string,
  choices: MergeChoices = {},
): Promise<
  | { ok: true; survivor: any; moved: Record<string, number> }
  | { ok: false; error: string; status: number }
> {
  if (!survivorId || !duplicateId) return { ok: false, error: 'Survivor dan duplikat wajib dipilih.', status: 422 };
  if (survivorId === duplicateId) return { ok: false, error: 'Tidak bisa menggabungkan pelanggan dengan dirinya sendiri.', status: 422 };
  for (const [k, v] of Object.entries(choices)) {
    if (!(MERGE_FIELDS as readonly string[]).includes(k) || !['survivor', 'duplicate'].includes(v as string)) {
      return { ok: false, error: `Pilihan konflik "${k}" tidak valid.`, status: 422 };
    }
  }

  try {
    return await client.$transaction(async (tx: any) => {
      const [survivor, duplicate] = await Promise.all([
        tx.customer.findFirst({ where: { id: survivorId, organizationId } }),
        tx.customer.findFirst({ where: { id: duplicateId, organizationId } }),
      ]);
      if (!survivor || !duplicate) {
        // Termasuk lintas tenant: pelanggan kantor lain tidak terlihat.
        return { ok: false as const, error: 'Pelanggan tidak ditemukan di kantor ini.', status: 404 };
      }

      const moved: Record<string, number> = {};
      const move = async (key: string, model: string, extraWhere: any = {}) => {
        const res = await tx[model].updateMany({
          where: { customerId: duplicateId, ...extraWhere },
          data: { customerId: survivorId },
        });
        moved[key] = res.count;
      };

      // Relasi sederhana: pindah semua.
      await move('conversations', 'conversation');
      await move('notes', 'note');
      await move('deals', 'deal');
      await move('followUps', 'followUp');
      await move('activities', 'activity');
      await move('attachments', 'customerAttachment');

      // Tag: union (join unik customer+tag).
      const dupTags = await tx.customerTag.findMany({ where: { customerId: duplicateId } });
      let tagsMoved = 0;
      for (const t of dupTags) {
        const exists = await tx.customerTag.findFirst({
          where: { customerId: survivorId, tagId: t.tagId },
        });
        if (!exists) {
          await tx.customerTag.create({ data: { customerId: survivorId, tagId: t.tagId } });
          tagsMoved++;
        }
      }
      await tx.customerTag.deleteMany({ where: { customerId: duplicateId } });
      moved.tags = tagsMoved;

      // Lead unik per pelanggan: pindah bila survivor belum punya;
      // bila dua-duanya punya, lead survivor dipertahankan dan lead
      // duplikat dihapus tercatat (tahap pelanggan hasil pilihan).
      const [survLead, dupLead] = await Promise.all([
        tx.lead.findFirst({ where: { customerId: survivorId } }),
        tx.lead.findFirst({ where: { customerId: duplicateId } }),
      ]);
      if (dupLead && !survLead) {
        await tx.lead.update({ where: { id: dupLead.id }, data: { customerId: survivorId } });
        moved.lead = 1;
      } else if (dupLead && survLead) {
        await tx.lead.delete({ where: { id: dupLead.id } });
        moved.leadDeletedConflict = 1;
      } else moved.lead = 0;

      // CampaignRecipient unik (campaign, phone): yang bentrok
      // dengan penerima survivor di campaign sama dihapus tercatat.
      const dupRecipients = await tx.campaignRecipient.findMany({ where: { customerId: duplicateId } });
      let recipientsMoved = 0;
      let recipientsDeleted = 0;
      for (const r of dupRecipients) {
        const clash = await tx.campaignRecipient.findFirst({
          where: { campaignId: r.campaignId, phone: r.phone, customerId: survivorId },
        });
        if (clash) {
          await tx.campaignRecipient.delete({ where: { id: r.id } });
          recipientsDeleted++;
        } else {
          await tx.campaignRecipient.update({ where: { id: r.id }, data: { customerId: survivorId } });
          recipientsMoved++;
        }
      }
      moved.campaignRecipients = recipientsMoved;
      if (recipientsDeleted) moved.campaignRecipientsDeletedConflict = recipientsDeleted;

      // Favorit generik (tanpa FK): pindah, bentrok user sama dilepas.
      const dupFavs = await tx.recordFavorite.findMany({
        where: { organizationId, recordType: 'CUSTOMER', recordId: duplicateId },
      });
      let favsMoved = 0;
      for (const f of dupFavs) {
        const exists = await tx.recordFavorite.findFirst({
          where: { organizationId, userId: f.userId, recordType: 'CUSTOMER', recordId: survivorId },
        });
        if (exists) await tx.recordFavorite.delete({ where: { id: f.id } });
        else {
          await tx.recordFavorite.update({ where: { id: f.id }, data: { recordId: survivorId } });
          favsMoved++;
        }
      }
      moved.favorites = favsMoved;

      // Nilai custom: survivor menang per field, kecuali pilihan
      // eksplisit custom:<key>=duplicate lewat choices di luar tipe
      // (ditangani pemanggil UI sebagai field biasa tidak) — di sini
      // field yang hanya ada di duplikat selalu dipindah.
      const dupValues = await tx.customerCustomValue.findMany({ where: { customerId: duplicateId } });
      let valuesMoved = 0;
      for (const v of dupValues) {
        const exists = await tx.customerCustomValue.findFirst({
          where: { customerId: survivorId, fieldDefId: v.fieldDefId },
        });
        if (exists) {
          await tx.customerCustomValue.delete({ where: { id: v.id } });
        } else {
          await tx.customerCustomValue.update({ where: { id: v.id }, data: { customerId: survivorId } });
          valuesMoved++;
        }
      }
      moved.customValues = valuesMoved;

      // Field hasil gabungan.
      const data: Record<string, unknown> = {};
      for (const f of MERGE_FIELDS) {
        if (f === 'channelIdentity') continue;
        data[f] = pick(f, survivor, duplicate, choices);
      }
      // Identitas kanal + jenisnya bergerak sebagai pasangan.
      const identityFrom =
        choices.channelIdentity === 'duplicate' ||
        (!survivor.channelIdentity && duplicate.channelIdentity)
          ? duplicate
          : survivor;
      data.channelIdentity = identityFrom.channelIdentity ?? null;
      data.channelIdentityType = identityFrom.channelIdentityType ?? null;
      // Teks perusahaan mengikuti companyId hasil; tanpa companyId
      // pertahankan teks survivor/duplikat yang terisi.
      if (data.companyId) {
        const company = await tx.company.findFirst({
          where: { id: data.companyId as string, organizationId },
          select: { name: true },
        });
        data.company = company?.name ?? survivor.company ?? duplicate.company ?? null;
        if (!company) data.companyId = null;
      } else {
        data.company = survivor.company ?? duplicate.company ?? null;
        void normalizeCompanyName;
      }
      Object.assign(data, customerIdentityData({
        phone: data.phone as string | null,
        email: data.email as string | null,
      }));
      data.unreadCount = (survivor.unreadCount ?? 0) + (duplicate.unreadCount ?? 0);
      const lastMsg = [survivor.lastMessageAt, duplicate.lastMessageAt]
        .filter(Boolean)
        .sort((a: Date, b: Date) => +new Date(b) - +new Date(a))[0];
      data.lastMessageAt = lastMsg ?? null;
      data.photoUrl = survivor.photoUrl ?? duplicate.photoUrl ?? null;

      // Hapus duplikat DULU agar indeks unik telepon/email tidak
      // bentrok saat survivor mengambil nilai duplikat.
      await tx.customer.delete({ where: { id: duplicateId } });
      const updated = await tx.customer.update({ where: { id: survivorId }, data });

      await tx.customerMergeLog.create({
        data: {
          organizationId,
          survivorId,
          mergedCustomerId: duplicateId,
          mergedName: duplicate.name,
          actorId,
          detail: { moved, choices },
        },
      });
      await tx.activity.create({
        data: {
          organizationId,
          customerId: survivorId,
          actorId,
          type: 'CUSTOMER_MERGED',
          title: 'Pelanggan duplikat digabungkan',
          description: `${duplicate.name} digabungkan ke ${updated.name}`,
        },
      });
      return { ok: true as const, survivor: updated, moved };
    });
  } catch (e: any) {
    if (e?.code === 'P2002') {
      return { ok: false, error: 'Hasil gabungan bentrok telepon/email pelanggan lain.', status: 409 };
    }
    throw e;
  }
}
