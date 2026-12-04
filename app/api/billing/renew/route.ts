import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { audit, getClientIp } from '@/lib/audit';
import { masterPrisma } from '@/lib/tenant/master';
import {
  issueRenewalInvoice,
  shapeInvoice,
} from '@/lib/tenant/subscription-automation';

export const dynamic = 'force-dynamic';

/**
 * POST /api/billing/renew — buat invoice perpanjangan MASTER untuk
 * langganan kantor saat ini (periode berikut: jatuh tempo -> +1 siklus),
 * memakai `issueRenewalInvoice` yang sama dengan otomasi T-7.
 *
 * PERBAIKAN 2026-12-04: versi lama membuat invoice di database TENANT
 * dengan total dari `getModulePrices()` (legacy, hanya chat/hris/audit)
 * sehingga tenant bermodul berbayar (mis. TAL) mendapat total Rp 0.
 * Route ini TIDAK LAGI membuat invoice tenant-DB apa pun — invoice
 * perpanjangan diterbitkan di master (dasar paket + PPN + kode unik),
 * tampil di kartu Tagihan (/upgrade + /langganan), bisa dibayar via
 * transfer/QRIS, dan periode diperpanjang saat lunas lewat `applyPayment`.
 *
 * Aturan:
 * - Tanpa baris Subscription master -> 422 (fail-closed, jangan buat
 *   invoice Rp 0; perpanjangan ditangani Master).
 * - Lifecycle DITANGGUHKAN / NONAKTIF / DIHAPUS -> 422 (hubungi Master).
 * - Lifecycle TRIAL -> 422 (trial berakhir otomatis; paket berbayar
 *   diatur Master).
 * - Sudah ada invoice RENEWAL 'Belum Dibayar' -> kembalikan itu (200,
 *   idempoten, tanpa duplikat). Dicek SEBELUM penolakan MENUNGGAK supaya
 *   tenant yang menunggak karena renewal belum dibayar tetap bisa
 *   melihat/membayar invoice itu.
 * - Lifecycle MENUNGGAK (tanpa renewal belum dibayar) -> 422, arahkan ke
 *   Tagihan (tagihan yang menunggu adalah FIRST/UPGRADE).
 * - Lifecycle AKTIF -> terbitkan via `issueRenewalInvoice` (boleh kapan
 *   saja, tanpa guard waktu H-7 — guard waktu hanya berlaku untuk
 *   otomasi; tombol ini memang untuk perpanjang manual). `created: false`
 *   (sudah ada untuk periode itu) -> 200 dengan invoice yang ada.
 * - `issueRenewalInvoice` melempar untuk paket harga khusus / tanpa
 *   tanggal jatuh tempo -> 422 dengan pesannya (diserahkan ke Master).
 */
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission('SETTINGS_MANAGE', req);
    const masterSub = await masterPrisma.subscription.findUnique({
      where: { tenantId: ctx.organizationId },
    });
    if (!masterSub) {
      return apiErr('Perpanjangan dikelola Administrator Pusat — hubungi Master.', 422);
    }
    const lifecycle = masterSub.lifecycleStatus;
    if (
      lifecycle === 'DITANGGUHKAN' ||
      lifecycle === 'NONAKTIF' ||
      lifecycle === 'DIHAPUS'
    ) {
      return apiErr('Langganan ini tidak aktif — hubungi Administrator Pusat.', 422);
    }
    if (lifecycle === 'TRIAL') {
      return apiErr(
        'Masa trial berakhir otomatis — hubungi Administrator Pusat untuk paket berbayar.',
        422,
      );
    }
    // Invoice RENEWAL yang belum dibayar sudah ada -> kembalikan (200).
    const existing = await masterPrisma.subscriptionInvoice.findFirst({
      where: {
        tenantId: ctx.organizationId,
        purpose: 'RENEWAL',
        status: 'Belum Dibayar',
      },
      orderBy: { issuedAt: 'desc' },
    });
    if (existing) {
      return apiOk({ invoice: shapeInvoice(existing), created: false });
    }
    if (lifecycle === 'MENUNGGAK') {
      return apiErr(
        'Masih ada tagihan yang menunggu pembayaran. Lihat Tagihan untuk membayarnya.',
        422,
      );
    }
    let issued: Awaited<ReturnType<typeof issueRenewalInvoice>>;
    try {
      issued = await issueRenewalInvoice(masterSub, {
        actorType: 'TENANT',
        actorUserId: ctx.userId,
      });
    } catch (e: any) {
      // Kesalahan bisnis dari penerbitan (tanpa jatuh tempo / harga khusus)
      // -> 422 dengan pesannya; bukan 500.
      return apiErr(e?.message || 'Gagal membuat invoice perpanjangan.', 422);
    }
    const invoice = shapeInvoice(issued.invoice);
    await audit({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: 'INVOICE_RENEW',
      module: 'BILLING',
      description: `Admin kantor membuat invoice perpanjangan ${invoice.number} (Rp${invoice.transferTotal.toLocaleString('id-ID')}, ${invoice.billingCycle === 'YEARLY' ? 'tahunan' : 'bulanan'})`,
      ipAddress: getClientIp(req),
    });
    return apiOk({ invoice, created: issued.created }, issued.created ? 201 : 200);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal membuat invoice perpanjangan.', 500);
  }
}
