import { auth } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import {
  LifecycleError,
  resolveOwnSubscription,
} from '@/lib/tenant/subscription-lifecycle';
import { shapeInvoice } from '@/lib/tenant/subscription-automation';
import {
  SayaBayarError,
  confirmSayaBayarInvoice,
  getSayaBayarConfig,
  getSayaBayarInvoice,
  isSayaBayarPaid,
  isSayaBayarTerminalUnpaid,
  normalizeSayaBayarStatus,
  sayaBayarAmountOf,
} from '@/lib/sayabayar';
import { settleQrisInvoice } from '@/lib/tenant/qris-settlement';

export const dynamic = 'force-dynamic';

/** POST /api/tenant/subscription/invoices/[id]/check-qris — OWNER mengecek
 *  status pembayaran QRIS SayaBayar ("Saya Sudah Bayar").
 *  - Status lunas (paid/success/successful/completed/lunas, case-insensitive):
 *    POST /confirm ke SayaBayar (best-effort), lalu lunasi invoice WOORK
 *    lewat jalur yang SAMA dengan Master (settleManually -> applyPayment,
 *    termasuk unlock pembayaran pertama / upgrade).
 *  - Belum lunas: kembalikan { paid: false, status } apa adanya (status
 *    mentah disimpan di invoice untuk diagnosis).
 *  - Kedaluwarsa/gagal: kembalikan status + expired: true; UI boleh
 *    membuat invoice QRIS baru lewat pay-qris. */
export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  try {
    const session = await auth();
    const u = session?.user as any;
    if (!u?.id && !u?.email) {
      return apiErr('Belum login. Silakan masuk kembali.', 401);
    }
    const own = await resolveOwnSubscription({ id: u.id, email: u.email });
    if (!own) {
      return apiErr('Tenant tidak ditemukan.', 404);
    }
    if (!own.isOwner) {
      return apiErr(
        'Hanya admin kantor (OWNER) yang bisa mengecek pembayaran QRIS.',
        403,
      );
    }
    const invoice = await masterPrisma.subscriptionInvoice.findUnique({
      where: { id: params.id },
    });
    if (!invoice || invoice.tenantId !== own.tenant.id) {
      return apiErr('Invoice tidak ditemukan.', 404);
    }
    if (invoice.status === 'Lunas') {
      return apiOk({
        paid: true,
        status: invoice.sayaBayarStatus ?? 'paid',
        invoice: shapeInvoice(invoice),
      });
    }
    if (invoice.status !== 'Belum Dibayar') {
      return apiErr(`Invoice sudah berstatus ${invoice.status}.`, 409);
    }
    // B-4: cek SEMUA attempt QRIS invoice ini (terbaru dulu) — bayar
    // ke QR lama tetap terdeteksi lunas, tidak yatim.
    const attempts = await masterPrisma.qrisPaymentAttempt.findMany({
      where: { invoiceId: invoice.id },
      orderBy: { createdAt: 'desc' },
      select: { sayaBayarInvoiceId: true },
    });
    const candidateIds = [
      ...new Set(
        [
          invoice.sayaBayarInvoiceId,
          ...attempts.map((a) => a.sayaBayarInvoiceId),
        ].filter((x): x is string => !!x),
      ),
    ];
    if (candidateIds.length === 0) {
      return apiErr(
        'Invoice ini belum punya pembayaran QRIS. Buat pembayaran QRIS dulu.',
        400,
      );
    }
    const cfg = await getSayaBayarConfig();
    if (!cfg.apiKey) {
      return apiErr(
        'Pembayaran QRIS belum diaktifkan — Administrator Pusat belum mengatur API key SayaBayar.',
        400,
      );
    }
    let paidId: string | null = null;
    let live: Awaited<ReturnType<typeof getSayaBayarInvoice>> | null = null;
    for (const candidateId of candidateIds) {
      const candidate = await getSayaBayarInvoice(cfg.apiKey, candidateId);
      if (!live) live = candidate;
      if (isSayaBayarPaid(normalizeSayaBayarStatus(candidate.status))) {
        paidId = candidateId;
        live = candidate;
        break;
      }
    }
    if (!live) {
      return apiErr('Status QRIS tidak bisa dibaca.', 502);
    }
    const checkedId = paidId ?? candidateIds[0];
    const rawStatus = String(live.status ?? '');
    const status = normalizeSayaBayarStatus(rawStatus);
    const amount = sayaBayarAmountOf(live);

    if (!isSayaBayarPaid(status)) {
      // Simpan status mentah untuk diagnosis, kembalikan apa adanya.
      await masterPrisma.subscriptionInvoice.update({
        where: { id: invoice.id },
        data: { sayaBayarStatus: rawStatus, sayaBayarAmount: amount },
      });
      const terminal = isSayaBayarTerminalUnpaid(status);
      return apiOk({
        paid: false,
        status: rawStatus || 'pending',
        expired: terminal,
        invoice: shapeInvoice({
          ...invoice,
          sayaBayarStatus: rawStatus,
          sayaBayarAmount: amount,
        }),
      });
    }

    // Lunas di SayaBayar: konfirmasi dulu (best-effort — status yang
    // menentukan lunas; kegagalan confirm dicatat, tidak membatalkan).
    try {
      await confirmSayaBayarInvoice(cfg.apiKey, checkedId);
    } catch (e: any) {
      console.warn(
        '[check-qris] confirm SayaBayar gagal (lanjut lunasi dari status):',
        e?.message ?? String(e),
      );
    }
    const actorId = await resolveActorId(u);
    const settled = await settleQrisInvoice({
      invoiceId: invoice.id,
      sayaBayarInvoiceId: checkedId,
      rawStatus,
      sayaBayarAmount: amount,
      actorId,
    });
    return apiOk({
      paid: true,
      status: rawStatus,
      invoice: settled.invoice,
      settlement: settled.settlement,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e instanceof LifecycleError) return apiErr(e.message, e.status);
    if (e instanceof SayaBayarError) return apiErr(e.message, e.status);
    console.error('[check-qris] gagal:', e?.message ?? String(e));
    return apiErr('Gagal mengecek status QRIS.', 500);
  }
}

/** ID PlatformUser pemanggil (untuk actorId audit). */
async function resolveActorId(u: { id?: string | null; email?: string | null }): Promise<string> {
  if (u.id) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { id: u.id },
      select: { id: true },
    });
    if (pu) return pu.id;
  }
  if (u.email) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { email: u.email.toLowerCase() },
      select: { id: true },
    });
    if (pu) return pu.id;
  }
  return typeof u.id === 'string' && u.id ? u.id : 'qris-tenant';
}
