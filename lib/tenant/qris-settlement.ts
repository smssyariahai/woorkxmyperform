// Pelunasan invoice WOORK dari pembayaran QRIS SayaBayar — dipakai
// route check-qris (dan pay-qris bila status SayaBayar sudah lunas).
// Jalur pelunasan SAMA dengan jalur Master (mark-paid): settleManually
// -> applyPayment, sehingga selisih kode unik SayaBayar (1–999) ditangani
// sesuai §9.5 (FORGIVEN_CODE bila selisih == kode unik WOORK, CREDIT bila
// lebih bayar) dan unlock pembayaran pertama / upgrade tetap jalan.
import { masterPrisma } from '@/lib/tenant/master';
import { settleManually } from '@/lib/tenant/bank-reconciliation';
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
}

/**
 * Lunasi invoice WOORK berdasarkan status lunas SayaBayar.
 * - amountReceived: nominal yang dikembalikan SayaBayar bila ada,
 *   fallback ke total transfer invoice WOORK.
 * - Melempar LifecycleError bila invoice sudah bukan 'Belum Dibayar'
 *   atau selisih kurang-bayar melebihi kode unik (butuh tindak lanjut
 *   Master — JANGAN tandai lunas dalam kondisi itu).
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
  if (invoice.sayaBayarInvoiceId !== input.sayaBayarInvoiceId) {
    throw new LifecycleError(
      'Invoice QRIS tidak cocok dengan invoice ini.',
      409,
    );
  }
  if (invoice.status === 'Lunas') {
    return { alreadyPaid: true, invoice: shapeInvoice(invoice), settlement: null };
  }
  if (invoice.status !== 'Belum Dibayar') {
    throw new LifecycleError(
      `Invoice sudah berstatus ${invoice.status}.`,
      409,
    );
  }
  // Simpan status mentah SayaBayar + nominalnya untuk diagnosis.
  await masterPrisma.subscriptionInvoice.update({
    where: { id: invoice.id },
    data: {
      sayaBayarStatus: input.rawStatus,
      sayaBayarAmount: input.sayaBayarAmount,
    },
  });
  const total = invoiceTransferTotal(invoice);
  const amountReceived =
    typeof input.sayaBayarAmount === 'number' && input.sayaBayarAmount > 0
      ? input.sayaBayarAmount
      : total;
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
