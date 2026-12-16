// Permintaan ganti paket tenant → Master (Fase 6 Company Management 2.1).
// Server-only. Tenant HANYA meminta; perubahan paket tetap dilakukan Master
// lewat jalur yang sudah ada (POST /api/super/tenants/[id]/subscription/
// change-package → changePackage → validatePackageSelection). Endpoint ini
// TIDAK mengubah paket apa pun — hanya mencatat permintaan + audit.
import { masterPrisma } from '@/lib/tenant/master';
import { validatePackageSelection } from '@/lib/pricing-catalog';
import { recordPackageAudit } from '@/lib/pricing-catalog';

export interface PackageChangeRequestInput {
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: 'MONTHLY' | 'YEARLY';
  note?: string;
}

export interface PackageChangeRequestRow {
  id: string;
  tenantId: string;
  requestedByUserId: string | null;
  userTierId: string;
  storageTierId: string;
  moduleKeys: string[];
  billingCycle: string;
  note: string | null;
  status: string;
  decidedByUserId: string | null;
  decisionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function shape(
  r: {
    id: string;
    tenantId: string;
    requestedByUserId: string | null;
    userTierId: string;
    storageTierId: string;
    moduleKeys: string[];
    billingCycle: string;
    note: string | null;
    status: string;
    decidedByUserId: string | null;
    decisionReason: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
): PackageChangeRequestRow {
  return { ...r };
}

/**
 * Buat permintaan ganti paket. Validasi pilihan paket memakai validator
 * katalog yang sama dengan jalur Master (tier ada + ACTIVE + storage
 * minimum); validasi penuh berbayar (≥1 modul) tetap di change-package
 * saat Master menerapkan. Permintaan PENDING lama digantikan (REJECTED
 * "Digantikan permintaan baru") agar tenant tidak terkunci satu permintaan.
 */
export async function createPackageChangeRequest(
  tenantId: string,
  requestedByUserId: string | null,
  input: PackageChangeRequestInput,
): Promise<PackageChangeRequestRow> {
  const check = await validatePackageSelection({
    userTierId: input.userTierId,
    storageTierId: input.storageTierId,
    moduleKeys: input.moduleKeys,
    isPaid: false,
  });
  if (!check.ok) {
    throw new Error(check.errors[0] ?? 'Pilihan paket tidak valid.');
  }
  if (input.billingCycle !== 'MONTHLY' && input.billingCycle !== 'YEARLY') {
    throw new Error('Siklus tagihan tidak valid.');
  }
  const note = (input.note ?? '').trim().slice(0, 500) || null;
  const created = await masterPrisma.$transaction(async (tx) => {
    await tx.packageChangeRequest.updateMany({
      where: { tenantId, status: 'PENDING' },
      data: { status: 'REJECTED', decisionReason: 'Digantikan permintaan baru.' },
    });
    return tx.packageChangeRequest.create({
      data: {
        tenantId,
        requestedByUserId,
        userTierId: input.userTierId,
        storageTierId: input.storageTierId,
        moduleKeys: [...new Set(input.moduleKeys.map((k) => String(k).trim()).filter(Boolean))],
        billingCycle: input.billingCycle,
        note,
        status: 'PENDING',
      },
    });
  });
  await recordPackageAudit(requestedByUserId, 'PACKAGE_CHANGE_REQUESTED', {
    tenantId,
    requestId: created.id,
    userTierId: input.userTierId,
    storageTierId: input.storageTierId,
    moduleKeys: input.moduleKeys,
    billingCycle: input.billingCycle,
  }).catch(() => undefined);
  return shape(created);
}

export async function getPendingPackageChangeRequest(
  tenantId: string,
): Promise<PackageChangeRequestRow | null> {
  const row = await masterPrisma.packageChangeRequest.findFirst({
    where: { tenantId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  return row ? shape(row) : null;
}

export async function listPackageChangeRequests(
  tenantId: string,
  limit = 10,
): Promise<PackageChangeRequestRow[]> {
  const rows = await masterPrisma.packageChangeRequest.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return rows.map(shape);
}

export async function resolvePackageChangeRequest(
  id: string,
  input: { status: 'APPLIED' | 'REJECTED'; decidedByUserId: string | null; reason?: string },
): Promise<PackageChangeRequestRow> {
  const row = await masterPrisma.packageChangeRequest.findUnique({ where: { id } });
  if (!row) throw new Error('Permintaan ganti paket tidak ditemukan.');
  if (row.status !== 'PENDING') {
    throw new Error('Permintaan ini sudah diputuskan.');
  }
  const reason = (input.reason ?? '').trim().slice(0, 500) || null;
  // Klaim atomik PENDING -> keputusan (keputusan bersamaan satu pemenang).
  const claimed = await masterPrisma.packageChangeRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: {
      status: input.status,
      decidedByUserId: input.decidedByUserId,
      decisionReason: reason,
    },
  });
  if (claimed.count !== 1) {
    throw new Error('Permintaan ini sudah diputuskan.');
  }
  const updated = await masterPrisma.packageChangeRequest.findUniqueOrThrow({
    where: { id },
  });
  // Upgrade bayar-dulu (2026-12-04): permintaan upgrade yang DITOLAK
  // membatalkan invoice UPGRADE-nya yang masih Belum Dibayar, supaya
  // tenant tidak bisa membayar upgrade yang sudah ditolak (dan invoice
  // batal otomatis hilang dari daftar bayar: getLatestUnpaidInvoice,
  // TagihanClient, dan payment-report semua memfilter 'Belum Dibayar').
  // Best-effort: kegagalan di sini tidak menggagalkan penolakan.
  if (input.status === 'REJECTED') {
    try {
      const unpaidUpgrades =
        await masterPrisma.subscriptionInvoice.findMany({
          where: {
            tenantId: row.tenantId,
            purpose: 'UPGRADE',
            status: 'Belum Dibayar',
          },
          select: { id: true, number: true, packageSnapshotJson: true },
        });
      for (const inv of unpaidUpgrades) {
        let linked = false;
        try {
          const snap = JSON.parse(inv.packageSnapshotJson ?? '');
          linked = snap?.upgradeRequestId === row.id;
        } catch {
          linked = false;
        }
        if (linked) {
          await masterPrisma.subscriptionInvoice.update({
            where: { id: inv.id },
            data: { status: 'Dibatalkan' },
          });
          await recordPackageAudit(
            input.decidedByUserId,
            'UPGRADE_INVOICE_VOIDED',
            { tenantId: row.tenantId, requestId: row.id, invoiceNumber: inv.number, reason },
          ).catch(() => undefined);
        }
      }
    } catch (e) {
      console.error(
        '[resolvePackageChangeRequest] gagal membatalkan invoice upgrade:',
        (e as Error)?.message ?? String(e),
      );
    }
  }
  await recordPackageAudit(input.decidedByUserId, `PACKAGE_CHANGE_${input.status}`, {
    tenantId: row.tenantId,
    requestId: row.id,
    reason,
  }).catch(() => undefined);
  return shape(updated);
}
