// Notifikasi provisioning — WOORK Company Management 2.1, Fase 7.
//
// Pola notifikasi in-app yang SUDAH ADA (dipakai Fase 5 untuk verifikasi
// perusahaan, lib/perusahaan/company-verification.ts): baris
// Notification di DB tenant { organizationId, userId, type, title, body }.
// TIDAK ada sistem notifikasi baru — modul ini hanya menentukan
// PENERIMA + ISI untuk dua event provisioning:
// - SUKSES -> OWNER tenant baru (di DB tenant-nya sendiri, type
//   'PROVISIONING'). Dikirim setelah tenant ACTIVE.
// - GAGAL -> Administrator Pusat (PlatformUser.isSuperAdmin, di DB
//   tenant kantor WOORK.ID — organisasi induk Master, companySlug
//   'woork-demo', pola yang sama dipakai app/api/super/users/route.ts
//   untuk keanggotaan WOORK.ID). Isi: alasan + tautan halaman tenant
//   (/admin/tenants/<id>) tempat tombol "Ulangi Provisioning" berada.
//   Notification tidak punya kolom link, jadi tautan ditulis di body.
// Semua fungsi best-effort: TIDAK PERNAH melempar — kegagalan kirim
// hanya di-log, provisioning tidak boleh gagal karena notifikasi.
import type { PrismaClient as TenantPrismaClient } from '@prisma/tenant-client';
import { masterPrisma } from './master';
import { getTenantClientForCode } from './resolver';

/** Slug kantor WOORK.ID (organisasi induk Master) — lihat super/users. */
const MASTER_OFFICE_SLUG = 'woork-demo';

export async function notifyProvisioningSucceeded(
  client: TenantPrismaClient,
  opts: {
    tenantId: string;
    companyName: string;
    ownerUserId: string;
    linkedDocuments: number;
  },
): Promise<void> {
  try {
    const body =
      `Kantor ${opts.companyName} sudah aktif dan siap dipakai.` +
      (opts.linkedDocuments > 0
        ? ` ${opts.linkedDocuments} dokumen pendaftaran telah dipindahkan ke Dokumen Perusahaan.`
        : '');
    await client.notification.create({
      data: {
        organizationId: opts.tenantId,
        userId: opts.ownerUserId,
        type: 'PROVISIONING',
        title: `Kantor ${opts.companyName} aktif`,
        body,
      },
    });
  } catch (e) {
    console.warn('[provisioning-notify] notifikasi sukses ke OWNER gagal:', e);
  }
}

export async function notifyProvisioningFailedMaster(opts: {
  tenantId: string;
  tenantCode: string;
  companyName: string;
  step: string;
  error: string;
}): Promise<void> {
  try {
    const admins = await masterPrisma.platformUser.findMany({
      where: { isSuperAdmin: true, status: 'ACTIVE' },
      select: { id: true },
    });
    if (admins.length === 0) {
      console.warn('[provisioning-notify] tidak ada Administrator Pusat aktif — notifikasi gagal dilewati.');
      return;
    }
    const masterOffice = await masterPrisma.tenant.findUnique({
      where: { companySlug: MASTER_OFFICE_SLUG },
      select: { id: true, tenantCode: true },
    });
    if (!masterOffice) {
      console.warn('[provisioning-notify] kantor WOORK.ID tidak ditemukan — notifikasi gagal dilewati.');
      return;
    }
    const client = await getTenantClientForCode(masterOffice.tenantCode);
    const reason = opts.error.length > 500 ? opts.error.slice(0, 500) + '…' : opts.error;
    const body =
      `Provisioning ${opts.companyName} (${opts.tenantCode}) gagal pada langkah ${opts.step || '?'}. ` +
      `Alasan: ${reason} ` +
      `Ulangi dari halaman tenant: /admin/tenants/${opts.tenantId} (tombol "Ulangi Provisioning").`;
    await client.notification.createMany({
      data: admins.map((a) => ({
        organizationId: masterOffice.id,
        userId: a.id,
        type: 'PROVISIONING',
        title: `Provisioning gagal: ${opts.companyName}`,
        body,
      })),
    });
  } catch (e) {
    console.warn('[provisioning-notify] notifikasi gagal ke Master gagal:', e);
  }
}
