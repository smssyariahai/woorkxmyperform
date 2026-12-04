import { auth } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import {
  LifecycleError,
  resolveOwnSubscription,
} from '@/lib/tenant/subscription-lifecycle';
import {
  invoiceTransferTotal,
  shapeInvoice,
} from '@/lib/tenant/subscription-automation';
import {
  SayaBayarError,
  createSayaBayarInvoice,
  getSayaBayarConfig,
  getSayaBayarInvoice,
  isSayaBayarPaid,
  isSayaBayarTerminalUnpaid,
  normalizeSayaBayarStatus,
  sayaBayarAmountOf,
  sayaBayarPaymentUrlOf,
} from '@/lib/sayabayar';
import { settleQrisInvoice } from '@/lib/tenant/qris-settlement';

export const dynamic = 'force-dynamic';

/** POST /api/tenant/subscription/invoices/[id]/pay-qris — OWNER membuat
 *  (atau memakai ulang) invoice QRIS SayaBayar untuk satu invoice WOORK
 *  'Belum Dibayar'. Nominal yang dikirim = total transfer invoice WOORK
 *  apa adanya (dasar + PPN + kode unik WOORK); kode unik SayaBayar
 *  (1–999) ditambahkan di sisi SayaBayar dan TIDAK dicocokkan sen demi
 *  sen saat pelunasan — yang menentukan lunas adalah STATUS SayaBayar.
 *
 *  Bila invoice WOORK ini sudah punya sayaBayarInvoiceId yang statusnya
 *  belum lunas/kedaluwarsa, paymentUrl yang sudah ada dikembalikan
 *  (tidak dibuat ganda). */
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
        'Hanya admin kantor (OWNER) yang bisa membayar dengan QRIS.',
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
        invoice: shapeInvoice(invoice),
        status: invoice.sayaBayarStatus ?? 'paid',
      });
    }
    if (invoice.status !== 'Belum Dibayar') {
      return apiErr(`Invoice sudah berstatus ${invoice.status}.`, 409);
    }
    const cfg = await getSayaBayarConfig();
    if (!cfg.keyConfigured) {
      return apiErr(
        'Pembayaran QRIS belum diaktifkan — Administrator Pusat belum mengatur API key SayaBayar.',
        400,
      );
    }
    if (!cfg.qrisEnabled || !cfg.apiKey) {
      return apiErr(
        'Pembayaran QRIS sedang nonaktif. Hubungi Administrator Pusat.',
        400,
      );
    }

    // Pakai ulang invoice SayaBayar yang masih berlaku (jangan buat ganda).
    if (invoice.sayaBayarInvoiceId && invoice.sayaBayarPaymentUrl) {
      const stored = normalizeSayaBayarStatus(invoice.sayaBayarStatus);
      if (!stored || !isSayaBayarTerminalUnpaid(stored)) {
        try {
          const live = await getSayaBayarInvoice(
            cfg.apiKey,
            invoice.sayaBayarInvoiceId,
          );
          const liveStatus = normalizeSayaBayarStatus(live.status);
          if (isSayaBayarPaid(liveStatus)) {
            // Sudah lunas di SayaBayar tapi WOORK belum — lunasi sekarang.
            const actorId = await resolveActorId(u);
            const settled = await settleQrisInvoice({
              invoiceId: invoice.id,
              sayaBayarInvoiceId: invoice.sayaBayarInvoiceId,
              rawStatus: String(live.status ?? ''),
              sayaBayarAmount: sayaBayarAmountOf(live),
              actorId,
            });
            return apiOk({
              paid: true,
              invoice: settled.invoice,
              status: liveStatus,
              sayaBayarInvoiceId: invoice.sayaBayarInvoiceId,
            });
          }
          if (!isSayaBayarTerminalUnpaid(liveStatus)) {
            await masterPrisma.subscriptionInvoice.update({
              where: { id: invoice.id },
              data: {
                sayaBayarStatus: String(live.status ?? ''),
                sayaBayarAmount: sayaBayarAmountOf(live),
              },
            });
            return apiOk({
              paymentUrl: invoice.sayaBayarPaymentUrl,
              sayaBayarInvoiceId: invoice.sayaBayarInvoiceId,
              status: liveStatus || stored || 'pending',
            });
          }
          // Terminal (kedaluwarsa/gagal) — lanjut buat invoice QRIS baru.
        } catch (e: any) {
          if (e instanceof SayaBayarError && e.status === 404) {
            // Invoice SayaBayar tidak ditemukan — buat baru di bawah.
          } else if (e instanceof LifecycleError) {
            return apiErr(e.message, e.status);
          } else if (e instanceof SayaBayarError) {
            return apiErr(e.message, e.status);
          } else {
            throw e;
          }
        }
      }
    }

    // Customer = PIC/admin tenant (nama + email dari akun pemanggil).
    const customer = await resolveCustomer(u, own.tenant.companyName);
    const total = invoiceTransferTotal(invoice);
    const origin = req.headers.get('origin') ?? '';
    const slug = own.tenant.companySlug?.trim();
    const redirectUrl = slug
      ? `https://${slug}.woork.id/langganan?qris=${invoice.id}`
      : origin
        ? `${origin.replace(/\/$/, '')}/langganan?qris=${invoice.id}`
        : `/langganan?qris=${invoice.id}`;
    const created = await createSayaBayarInvoice(cfg.apiKey, {
      customerName: customer.name,
      customerEmail: customer.email,
      amount: total,
      description: `WOORK ${invoice.number} — ${own.tenant.companyName}`,
      redirectUrl,
    });
    const paymentUrl = sayaBayarPaymentUrlOf(created);
    if (!paymentUrl) {
      throw new SayaBayarError(
        'SayaBayar tidak mengembalikan halaman pembayaran.',
        502,
      );
    }
    const updated = await masterPrisma.subscriptionInvoice.update({
      where: { id: invoice.id },
      data: {
        sayaBayarInvoiceId: created.id,
        sayaBayarPaymentUrl: paymentUrl,
        sayaBayarStatus: String(created.status ?? 'pending'),
        sayaBayarAmount: sayaBayarAmountOf(created),
      },
    });
    return apiOk({
      paymentUrl,
      sayaBayarInvoiceId: created.id,
      status: String(created.status ?? 'pending'),
      invoice: shapeInvoice(updated),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    if (e instanceof LifecycleError) return apiErr(e.message, e.status);
    if (e instanceof SayaBayarError) return apiErr(e.message, e.status);
    console.error('[pay-qris] gagal:', e?.message ?? String(e));
    return apiErr('Gagal membuat pembayaran QRIS.', 500);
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

/** Nama + email customer untuk SayaBayar (akun pemanggil, fallback nama perusahaan). */
async function resolveCustomer(
  u: { id?: string | null; email?: string | null },
  companyName: string,
): Promise<{ name: string; email: string }> {
  let name: string | null = null;
  let email: string | null = null;
  if (u.id) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { id: u.id },
      select: { name: true, email: true },
    });
    if (pu) {
      name = pu.name;
      email = pu.email;
    }
  }
  if ((!name || !email) && u.email) {
    const pu = await masterPrisma.platformUser.findUnique({
      where: { email: u.email.toLowerCase() },
      select: { name: true, email: true },
    });
    if (pu) {
      name = name ?? pu.name;
      email = email ?? pu.email;
    }
  }
  return {
    name: (name ?? '').trim() || companyName,
    email: (email ?? '').trim() || (typeof u.email === 'string' ? u.email : ''),
  };
}
