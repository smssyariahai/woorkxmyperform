// Pelunasan invoice WOORK dari pembayaran QRIS SayaBayar — dipakai
// route check-qris (dan pay-qris bila status SayaBayar sudah lunas).
// Jalur pelunasan SAMA dengan jalur Master (mark-paid): settleManually
// -> applyPayment, sehingga selisih kode unik SayaBayar (1–999) ditangani
// sesuai §9.5 (FORGIVEN_CODE bila selisih == kode unik WOORK, CREDIT bila
// lebih bayar) dan unlock pembayaran pertama / upgrade tetap jalan.
//
// B-4: ID SayaBayar yang sah = QR aktif di invoice ATAU attempt mana pun
// yang tercatat untuk invoice ini (QrisPaymentAttempt) — pembayaran ke
// QR lama tidak yatim. Bila invoice sudah lunas lewat QR lain dan QR ini
// juga dibayar (bayar dobel), nominalnya jadi saldo kredit sekali saja
// (klaim status attempt), bukan hilang.
import { masterPrisma } from '@/lib/tenant/master';
import { addCredit, settleManually } from '@/lib/tenant/bank-reconciliation';
import { LifecycleError } from '@/lib/tenant/subscription-lifecycle';
import {
  invoiceTransferTotal,
  logAutoAction,
  shapeInvoice,
} from '@/lib/tenant/subscription-automation';

export interface QrisSettleResult {
  alreadyPaid: boolean;
  invoice: ReturnType<typeof shapeInvoice>;
  settlement: {
    id: string;
    handling: string;
    difference: number;
    followUpInvoiceId: string | null;
  } | null;
  /** true bila pembayaran QR dobel dijadikan saldo kredit. */
  duplicateCredited?: boolean;
}

/**
 * Lunasi invoice WOORK berdasarkan status lunas SayaBayar.
 * - amountReceived: nominal yang dikembalikan SayaBayar bila ada,
 *   fallback ke total transfer invoice WOORK.
 * - Melempar LifecycleError bila invoice sudah bukan 'Belum Dibayar'
 *   (selain kasus bayar dobel di atas) atau selisih kurang-bayar
 *   melebihi kode unik (butuh tindak lanjut Master — JANGAN tandai
 *   lunas dalam kondisi itu).
 */
export async function settleQrisInvoice(input: {
  invoiceId: string;
  sayaBayarInvoiceId: string;
  rawStatus: string;
  sayaBayarAmount: number | null;
  actorId: string;
}): Promise<QrisSettleResult> {
  const invoice = await masterPrisma.subscriptionInvoice.findUnique({
    where: { id: input.invoiceId },
  });
  if (!invoice) {
    throw new LifecycleError('Invoice tidak ditemukan.', 404);
  }
  const attempt = await masterPrisma.qrisPaymentAttempt.findUnique({
    where: { sayaBayarInvoiceId: input.sayaBayarInvoiceId },
  });
  const isKnownAttempt =
    invoice.sayaBayarInvoiceId === input.sayaBayarInvoiceId ||
    (attempt !== null && attempt.invoiceId === invoice.id);
  if (!isKnownAttempt) {
    throw new LifecycleError(
      'Invoice QRIS tidak cocok dengan invoice ini.',
      409,
    );
  }
  const total = invoiceTransferTotal(invoice);
  const amountReceived =
    typeof input.sayaBayarAmount === 'number' && input.sayaBayarAmount > 0
      ? input.sayaBayarAmount
      : total;

  if (invoice.status === 'Lunas') {
    // QR yang sama dengan yang melunasi: idempoten.
    if (invoice.sayaBayarInvoiceId === input.sayaBayarInvoiceId) {
      return { alreadyPaid: true, invoice: shapeInvoice(invoice), settlement: null };
    }
    // Bayar dobel lewat QR lama: jadikan kredit SEKALI (klaim attempt).
    if (attempt && attempt.status !== 'paid-credited') {
      const claimed = await masterPrisma.qrisPaymentAttempt.updateMany({
        where: { id: attempt.id, status: { not: 'paid-credited' } },
        data: { status: 'paid-credited', amount: amountReceived },
      });
      if (claimed.count === 1) {
        await addCredit(invoice.tenantId, amountReceived, {
          source: 'QRIS_DUPLICATE',
          actorType: 'SYSTEM',
          actorUserId: input.actorId,
          dedupeKey: `qris-attempt:${attempt.id}`,
        });
        await logAutoAction(masterPrisma, {
          tenantId: invoice.tenantId,
          subscriptionId: invoice.subscriptionId,
          action: 'QRIS_DUPLICATE_CREDIT',
          reason: `Pembayaran QRIS dobel via SayaBayar ${input.sayaBayarInvoiceId} untuk invoice ${invoice.number} yang sudah lunas — dijadikan saldo kredit.`,
          detail: `Kredit Rp${amountReceived.toLocaleString('id-ID')} dari QR dobel ${input.sayaBayarInvoiceId}`,
          actorType: 'TENANT',
          actorUserId: input.actorId,
          metadata: {
            invoiceId: invoice.id,
            sayaBayarInvoiceId: input.sayaBayarInvoiceId,
            amountReceived,
          },
        });
        return {
          alreadyPaid: true,
          invoice: shapeInvoice(invoice),
          settlement: null,
          duplicateCredited: true,
        };
      }
    }
    return { alreadyPaid: true, invoice: shapeInvoice(invoice), settlement: null };
  }
  if (invoice.status !== 'Belum Dibayar') {
    throw new LifecycleError(
      `Invoice sudah berstatus ${invoice.status}.`,
      409,
    );
  }
  // Simpan status mentah SayaBayar + nominalnya untuk diagnosis, dan
  // jadikan QR yang dibayar ini sebagai QR aktif tercatat.
  await masterPrisma.subscriptionInvoice.update({
    where: { id: invoice.id },
    data: {
      sayaBayarInvoiceId: input.sayaBayarInvoiceId,
      sayaBayarStatus: input.rawStatus,
      sayaBayarAmount: input.sayaBayarAmount,
    },
  });
  if (attempt) {
    await masterPrisma.qrisPaymentAttempt
      .update({
        where: { id: attempt.id },
        data: { status: input.rawStatus, amount: input.sayaBayarAmount },
      })
      .catch(() => {});
  }
  const settled = await settleManually({
    invoiceId: invoice.id,
    amountReceived,
    reason: `Pembayaran QRIS via SayaBayar (invoice ${input.sayaBayarInvoiceId}).`,
    actorId: input.actorId,
    proofNote: `QRIS SayaBayar ${input.sayaBayarInvoiceId}`,
  });
  await logAutoAction(masterPrisma, {
    tenantId: invoice.tenantId,
    subscriptionId: invoice.subscriptionId,
    action: 'QRIS_PAYMENT_CONFIRMED',
    reason: `Pembayaran QRIS via SayaBayar (invoice ${input.sayaBayarInvoiceId}).`,
    detail: `Invoice ${invoice.number} lunas via QRIS SayaBayar ${input.sayaBayarInvoiceId} (status ${input.rawStatus}), diterima Rp${amountReceived.toLocaleString('id-ID')}, selisih Rp${settled.settlement.difference.toLocaleString('id-ID')} (${settled.settlement.handling}).`,
    actorType: 'TENANT',
    actorUserId: input.actorId,
    metadata: {
      invoiceId: invoice.id,
      sayaBayarInvoiceId: input.sayaBayarInvoiceId,
      sayaBayarStatus: input.rawStatus,
      amountReceived,
      settlementId: settled.settlement.id,
      handling: settled.settlement.handling,
    },
  });
  const fresh = await masterPrisma.subscriptionInvoice.findUnique({
    where: { id: invoice.id },
  });
  return {
    alreadyPaid: false,
    invoice: shapeInvoice(fresh ?? settled.invoice),
    settlement: settled.settlement,
  };
}
