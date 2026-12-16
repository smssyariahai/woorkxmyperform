/**
 * Verifikasi Fase 3 audit 2026-12-16 — jalur uang & keandalan
 * B-1..B-14. Uji KONKUREN sungguhan (Promise.all) di DB staging dengan
 * data uji sementara yang dibersihkan di akhir; data tenant asli hanya
 * dibaca (org uji dibuat di satu DB tenant aktif lalu dihapus).
 *
 *   npx tsx --env-file=.env scripts/verify-fase3-audit-jalur-uang.ts
 *   BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-fase3-audit-jalur-uang.ts
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { masterPrisma } from '../lib/tenant/master';
import {
  applyPayment,
  transitionSubscription,
} from '../lib/tenant/subscription-lifecycle';
import {
  expireInvoices,
  issueRenewalInvoice,
  nextInvoiceNumber,
} from '../lib/tenant/subscription-automation';
import {
  applyCreditToInvoice,
  settleManually,
} from '../lib/tenant/bank-reconciliation';
import { settleQrisInvoice } from '../lib/tenant/qris-settlement';
import {
  enqueueUnlockJob,
  retryDueUnlockJobs,
  runUnlockJob,
} from '../lib/tenant/payment-unlock';
import { getTenantClientForCode, runWithTenant } from '../lib/tenant/resolver';
import {
  beginTenantClientUse,
  endTenantClientUse,
  evictIdleClients,
  getTenantClient,
  hasTenantClient,
  touchTenantClient,
} from '../lib/tenant/tenant-db';
import { refundCredit, markFailed, sweepStaleReservations } from '../lib/bot/credits';
import { startOfTodayJakarta, endOfTodayJakarta } from '../lib/date-jakarta';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}
const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const stamp = randomUUID().slice(0, 8);
const settle = (p: Promise<unknown>) =>
  p.then(
    () => 'ok' as const,
    (e: any) => `err:${e?.status ?? e?.code ?? e?.message ?? e}` as const,
  );

async function main() {
  // ---------- inspeksi jalur (statis) ----------
  check('B-3 klaim campaign hanya PENDING/SENDING basi',
    read('lib/campaigns/sender.ts').includes("status: 'SENDING', claimedAt: { lt: staleBefore }"));
  check('B-7 Meta dedupe mid + error 500 (tidak ditelan)',
    read('app/api/webhooks/meta/route.ts').includes('messaging.message?.mid') &&
    read('app/api/webhooks/meta/route.ts').includes('status: 500'));
  check('B-7 WA dedupe key.id',
    read('lib/wa/manager.ts').includes('externalMessageId: waExternalId'));
  check('B-10 klaim signer PENDING->SIGNED',
    read('lib/esign/sign-service.ts').includes("where: { id: signer.id, signingStatus: 'PENDING' }"));
  check('B-11 refund klaim RESERVED->REFUNDED',
    read('lib/bot/credits.ts').includes("where: { id: usageId, status: 'RESERVED' }"));
  check('B-13 pencarian pesan min 3 karakter (trigram)',
    read('lib/inbox/conversations.ts').includes('q.length >= 3'));

  // B-14 unit: awal hari Jakarta = 17:00 UTC hari sebelumnya.
  const probe = new Date('2026-12-16T03:00:00Z'); // 10:00 WIB 16 Des
  check('B-14 startOfTodayJakarta',
    startOfTodayJakarta(probe).toISOString() === '2026-12-15T17:00:00.000Z',
    startOfTodayJakarta(probe).toISOString());
  check('B-14 endOfTodayJakarta',
    endOfTodayJakarta(probe).toISOString() === '2026-12-16T16:59:59.999Z');

  // B-6 unit: eviksi menghormati lastUsed + in-flight.
  const fakeCode = 'woork_t_deadbeef';
  getTenantClient(`postgresql://u:p@localhost:5432/${fakeCode}`);
  touchTenantClient(fakeCode, Date.now() - 31 * 60_000);
  beginTenantClientUse(fakeCode); // in-flight + touch segar
  touchTenantClient(fakeCode, Date.now() - 31 * 60_000); // paksa basi lagi
  evictIdleClients('woork_t_lainnya');
  check('B-6 client in-flight tidak dieviksi', hasTenantClient(fakeCode));
  endTenantClientUse(fakeCode);
  touchTenantClient(fakeCode, Date.now() - 31 * 60_000);
  evictIdleClients('woork_t_lainnya');
  check('B-6 client idle >30mnt dieviksi', !hasTenantClient(fakeCode));

  // ---------- data uji master ----------
  const tenant = await masterPrisma.tenant.create({
    data: {
      tenantCode: `woork_t_${stamp}`,
      companyName: `PT Uji Fase3 ${stamp}`,
      companySlug: `uji-fase3-${stamp}`,
      databaseName: `woork_t_${stamp}`,
      tenantStatus: 'ACTIVE',
    },
  });
  const periodEnd0 = new Date(Date.now() + 30 * 86400000);
  const sub = await masterPrisma.subscription.create({
    data: {
      tenantId: tenant.id,
      lifecycleStatus: 'AKTIF',
      billingCycle: 'MONTHLY',
      currentPeriodEndsAt: periodEnd0,
      moduleKeys: [],
      packageSnapshotJson: JSON.stringify({
        userTier: { monthlyPrice: 100000, yearlyPrice: 1000000 },
        storageTier: { monthlyPrice: 0, yearlyPrice: 0 },
        modules: [],
      }),
    },
  });
  const mkInvoice = (number: string, extra: Record<string, unknown> = {}) =>
    masterPrisma.subscriptionInvoice.create({
      data: {
        tenantId: tenant.id,
        subscriptionId: sub.id,
        number,
        periodStart: periodEnd0,
        periodEnd: new Date(periodEnd0.getTime() + 30 * 86400000),
        billingCycle: 'MONTHLY',
        baseAmount: 100000,
        ppnAmount: 11000,
        uniqueCode: 123,
        status: 'Belum Dibayar',
        validUntil: new Date(Date.now() + 86400000),
        purpose: 'OTHER',
        ...extra,
      } as any,
    });

  try {
    // B-1: pelunasan manual dobel konkuren (lebih bayar -> kredit).
    const inv1 = await mkInvoice(`INV/UJI3/${stamp}/001`);
    const total1 = 100000 + 11000 + 123;
    const results = await Promise.all([
      settle(settleManually({
        invoiceId: inv1.id, amountReceived: total1 + 5000,
        reason: 'Uji pelunasan dobel fase3', actorId: 'uji-fase3',
      })),
      settle(settleManually({
        invoiceId: inv1.id, amountReceived: total1 + 5000,
        reason: 'Uji pelunasan dobel fase3', actorId: 'uji-fase3',
      })),
    ]);
    check('B-1 settle dobel: satu menang satu 409',
      results.filter((r) => r === 'ok').length === 1 &&
      results.some((r) => r.startsWith('err:409')), results.join(','));
    const settlements = await masterPrisma.manualSettlement.count({
      where: { invoiceId: inv1.id },
    });
    check('B-1 settlement hanya satu', settlements === 1, String(settlements));
    const credit1 = await masterPrisma.subscriptionCredit.findUnique({
      where: { tenantId: tenant.id },
    });
    check('B-1 kredit kelebihan bayar sekali (5000)',
      credit1?.balance === 5000, String(credit1?.balance));
    const subAfter1 = await masterPrisma.subscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const expectedEnd = new Date(periodEnd0);
    expectedEnd.setUTCMonth(expectedEnd.getUTCMonth() + 1);
    check('B-1 periode diperpanjang tepat satu siklus',
      subAfter1.currentPeriodEndsAt?.getTime() === expectedEnd.getTime(),
      `${subAfter1.currentPeriodEndsAt} vs ${expectedEnd}`);

    // B-1: applyPayment dobel invoice sama.
    const inv2 = await mkInvoice(`INV/UJI3/${stamp}/002`);
    const payResults = await Promise.all([
      settle(applyPayment(sub.id, {
        invoiceId: inv2.id, amount: total1,
        reason: 'Uji applyPayment dobel fase3', actorId: 'uji-fase3',
      })),
      settle(applyPayment(sub.id, {
        invoiceId: inv2.id, amount: total1,
        reason: 'Uji applyPayment dobel fase3', actorId: 'uji-fase3',
      })),
    ]);
    check('B-1 applyPayment dobel: satu menang satu 409',
      payResults.filter((r) => r === 'ok').length === 1 &&
      payResults.some((r) => r.startsWith('err:409')), payResults.join(','));

    // B-2: expire tidak menimpa Lunas; suspend tidak menimpa AKTIF baru lunas.
    const invPaid = await mkInvoice(`INV/UJI3/${stamp}/003`, {
      status: 'Lunas', validUntil: new Date(Date.now() - 3600000),
      paidAt: new Date(),
    });
    const invDue = await mkInvoice(`INV/UJI3/${stamp}/004`, {
      validUntil: new Date(Date.now() - 3600000),
    });
    await expireInvoices(tenant.id);
    const paidAfter = await masterPrisma.subscriptionInvoice.findUniqueOrThrow({
      where: { id: invPaid.id },
    });
    const dueAfter = await masterPrisma.subscriptionInvoice.findUniqueOrThrow({
      where: { id: invDue.id },
    });
    check('B-2 invoice Lunas tidak jadi Kedaluwarsa', paidAfter.status === 'Lunas');
    check('B-2 invoice jatuh tempo jadi Kedaluwarsa', dueAfter.status === 'Kedaluwarsa');
    // Transisi dari status basi: sub AKTIF, transisi MENUNGGAK->DITANGGUHKAN
    // tidak sah dari AKTIF (allowedTargets) — dan klaim kondisional
    // menjaga status asal. Simulasi: ubah ke MENUNGGAK, lalu pembayaran
    // lunas (AKTIF) bersamaan auto-suspend.
    await masterPrisma.subscription.update({
      where: { id: sub.id },
      data: { lifecycleStatus: 'MENUNGGAK', graceEndsAt: new Date(Date.now() - 1000) },
    });
    const inv3 = await mkInvoice(`INV/UJI3/${stamp}/005`);
    const race = await Promise.all([
      settle(applyPayment(sub.id, {
        invoiceId: inv3.id, amount: total1,
        reason: 'Uji bayar vs suspend fase3', actorId: 'uji-fase3',
      })),
      settle(transitionSubscription(tenant.id, 'DITANGGUHKAN', {
        reason: 'Uji auto-suspend fase3 bersamaan', actorId: 'SYSTEM',
      })),
    ]);
    const subRace = await masterPrisma.subscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const inv3After = await masterPrisma.subscriptionInvoice.findUniqueOrThrow({
      where: { id: inv3.id },
    });
    check('B-2 bayar vs suspend: hasil konsisten (lunas+AKTIF atau suspend+belum lunas)',
      (inv3After.status === 'Lunas' && subRace.lifecycleStatus === 'AKTIF') ||
      (inv3After.status !== 'Lunas' && subRace.lifecycleStatus === 'DITANGGUHKAN'),
      `inv=${inv3After.status} sub=${subRace.lifecycleStatus} race=${race.join(',')}`);
    if (subRace.lifecycleStatus === 'DITANGGUHKAN') {
      // Pulihkan untuk uji berikutnya lewat pembayaran invoice itu.
      await applyPayment(sub.id, {
        invoiceId: inv3.id, amount: total1,
        reason: 'Pemulihan uji fase3 setelah suspend', actorId: 'uji-fase3',
      });
    }

    // B-4: QR lama tercatat sebagai attempt tetap bisa melunasi;
    // QR dobel sesudah lunas jadi kredit sekali.
    const invQ = await mkInvoice(`INV/UJI3/${stamp}/006`, {
      sayaBayarInvoiceId: `sb-baru-${stamp}`,
      sayaBayarPaymentUrl: 'https://example.invalid/qr',
      sayaBayarStatus: 'pending',
    });
    await masterPrisma.qrisPaymentAttempt.createMany({
      data: [
        { invoiceId: invQ.id, tenantId: tenant.id, sayaBayarInvoiceId: `sb-lama-${stamp}`, status: 'pending' },
        { invoiceId: invQ.id, tenantId: tenant.id, sayaBayarInvoiceId: `sb-baru-${stamp}`, status: 'pending' },
      ],
    });
    const creditBeforeQ = (await masterPrisma.subscriptionCredit.findUnique({
      where: { tenantId: tenant.id },
    }))?.balance ?? 0;
    const settledOld = await settleQrisInvoice({
      invoiceId: invQ.id, sayaBayarInvoiceId: `sb-lama-${stamp}`,
      rawStatus: 'paid', sayaBayarAmount: total1, actorId: 'uji-fase3',
    });
    check('B-4 bayar QR lama melunasi invoice (tidak yatim)',
      !settledOld.alreadyPaid &&
      (await masterPrisma.subscriptionInvoice.findUniqueOrThrow({
        where: { id: invQ.id },
      })).status === 'Lunas');
    const dupQ = await Promise.all([
      settleQrisInvoice({
        invoiceId: invQ.id, sayaBayarInvoiceId: `sb-baru-${stamp}`,
        rawStatus: 'paid', sayaBayarAmount: total1, actorId: 'uji-fase3',
      }),
      settleQrisInvoice({
        invoiceId: invQ.id, sayaBayarInvoiceId: `sb-baru-${stamp}`,
        rawStatus: 'paid', sayaBayarAmount: total1, actorId: 'uji-fase3',
      }),
    ]);
    const creditAfterQ = (await masterPrisma.subscriptionCredit.findUnique({
      where: { tenantId: tenant.id },
    }))?.balance ?? 0;
    check('B-4 QR dobel jadi kredit tepat sekali',
      creditAfterQ - creditBeforeQ === total1 &&
      dupQ.filter((d) => d.duplicateCredited).length === 1,
      `delta=${creditAfterQ - creditBeforeQ}`);

    // B-5: unlock gagal tercatat + retry; job DONE idempoten.
    const job = await enqueueUnlockJob({
      tenantId: tenant.id, subscriptionId: sub.id,
      invoiceId: inv1.id, kind: 'UPGRADE',
      payload: { requestId: null, invoiceNumber: inv1.number },
    });
    const jobAgain = await enqueueUnlockJob({
      tenantId: tenant.id, subscriptionId: sub.id,
      invoiceId: inv1.id, kind: 'UPGRADE',
      payload: { requestId: null, invoiceNumber: inv1.number },
    });
    check('B-5 enqueue unlock idempoten per invoice+kind', job.id === jobAgain.id);
    const run1 = await runUnlockJob(job.id, {
      actorId: 'uji-fase3', reason: 'Uji unlock gagal fase3', force: true,
    });
    const jobAfter = await masterPrisma.paymentUnlockJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    check('B-5 unlock gagal tercatat PENDING + lastError + nextRetryAt',
      run1.status === 'PENDING' && jobAfter.status === 'PENDING' &&
      !!jobAfter.lastError && !!jobAfter.nextRetryAt && jobAfter.attempts === 1,
      JSON.stringify(jobAfter));
    const failLog = await masterPrisma.subscriptionAutoActionLog.findFirst({
      where: { tenantId: tenant.id, action: 'PAYMENT_UNLOCK_FAILED' },
    });
    check('B-5 log PAYMENT_UNLOCK_FAILED tertulis', !!failLog);
    await masterPrisma.paymentUnlockJob.update({
      where: { id: job.id },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });
    const retry = await retryDueUnlockJobs();
    const jobRetried = await masterPrisma.paymentUnlockJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    check('B-5 retry otomasi menjalankan job jatuh tempo',
      retry.checked >= 1 && jobRetried.attempts === 2,
      `checked=${retry.checked} attempts=${jobRetried.attempts}`);

    // B-8: renewal dobel konkuren satu invoice + kredit sekali potong.
    await masterPrisma.subscriptionCredit.upsert({
      where: { tenantId: tenant.id },
      update: { balance: 40000 },
      create: { tenantId: tenant.id, balance: 40000 },
    });
    const subFresh = await masterPrisma.subscription.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const renewals = await Promise.all([
      issueRenewalInvoice(subFresh),
      issueRenewalInvoice(subFresh),
    ]);
    check('B-8 renewal konkuren: satu invoice, satu created',
      renewals[0].invoice.id === renewals[1].invoice.id &&
      renewals.filter((r) => r.created).length === 1,
      renewals.map((r) => `${r.invoice.number}:${r.created}`).join(','));
    const creditAfterRenewal = await masterPrisma.subscriptionCredit.findUnique({
      where: { tenantId: tenant.id },
    });
    check('B-8 kredit renewal terpotong sekali (40000->0, dasar 60000)',
      creditAfterRenewal?.balance === 0 &&
      renewals[0].invoice.creditApplied === 40000 &&
      renewals[0].invoice.baseAmount === 60000,
      `balance=${creditAfterRenewal?.balance} creditApplied=${renewals[0].invoice.creditApplied}`);

    // B-8: applyCredit konkuren tidak negatif / dobel.
    await masterPrisma.subscriptionCredit.update({
      where: { tenantId: tenant.id }, data: { balance: 50000 },
    });
    const creditRace = await Promise.all([
      masterPrisma.$transaction((tx) => applyCreditToInvoice(tx as any, tenant.id, 40000)),
      masterPrisma.$transaction((tx) => applyCreditToInvoice(tx as any, tenant.id, 40000)),
    ]);
    const creditFinal = await masterPrisma.subscriptionCredit.findUnique({
      where: { tenantId: tenant.id },
    });
    check('B-8 kredit konkuren total terpakai = saldo, tidak negatif',
      creditRace[0].creditApplied + creditRace[1].creditApplied === 50000 &&
      creditFinal?.balance === 0,
      `${creditRace.map((r) => r.creditApplied).join('+')} balance=${creditFinal?.balance}`);

    // B-9: penomoran konkuren unik + prefix bulan Jakarta.
    const numbers = await Promise.all(
      Array.from({ length: 5 }, () =>
        masterPrisma.$transaction(async (tx) => {
          const number = await nextInvoiceNumber(tx as any);
          await tx.subscriptionInvoice.create({
            data: {
              tenantId: tenant.id, subscriptionId: sub.id, number,
              periodStart: periodEnd0, periodEnd: periodEnd0,
              billingCycle: 'MONTHLY', baseAmount: 1, ppnAmount: 0,
              uniqueCode: 100, status: 'Dibatalkan/Diganti',
              validUntil: new Date(), purpose: 'OTHER',
            },
          });
          return number;
        }),
      ),
    );
    const jakartaParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit',
    }).formatToParts(new Date());
    const jPrefix = `INV/${jakartaParts.find((x) => x.type === 'year')?.value}/${jakartaParts.find((x) => x.type === 'month')?.value}/`;
    check('B-9 nomor invoice konkuren unik semua',
      new Set(numbers).size === 5, numbers.join(','));
    check('B-9 prefix bulan Asia/Jakarta',
      numbers.every((n) => n.startsWith(jPrefix)), `${numbers[0]} vs ${jPrefix}`);
  } finally {
    // Bersihkan data uji master.
    await masterPrisma.paymentUnlockJob.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.qrisPaymentAttempt.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.manualSettlement.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.subscriptionInvoice.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.subscriptionCredit.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.subscriptionAutoActionLog.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.subscriptionStatusLog.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.platformAuditLog.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.subscription.deleteMany({ where: { tenantId: tenant.id } });
    await masterPrisma.tenant.delete({ where: { id: tenant.id } }).catch(() => {});
  }

  // ---------- data uji DB tenant (org uji, dibersihkan) ----------
  const activeTenant = await masterPrisma.tenant.findFirst({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!activeTenant) {
    check('DB tenant aktif tersedia untuk uji', false);
  } else {
    const client: any = await getTenantClientForCode(activeTenant.tenantCode);
    const org = await client.organization.create({
      data: { name: `Uji Fase3 ${stamp}`, slug: `uji-fase3-${stamp}` },
    });
    let masterBalanceBefore: number | null = null;
    const testUsageIds: string[] = [];
    try {
      const customer = await client.customer.create({
        data: { organizationId: org.id, name: 'Pelanggan Uji', phone: '6281200000000' },
      });
      const channel = await client.channel.create({
        data: { organizationId: org.id, type: 'WHATSAPP', name: 'WA Uji' },
      });
      const conv = await client.conversation.create({
        data: {
          organizationId: org.id, customerId: customer.id,
          channelId: channel.id, channelType: 'WHATSAPP', status: 'NEW',
        },
      });

      // B-7 dedupe unique externalMessageId konkuren.
      const msgResults = await Promise.all([
        settle(client.conversationMessage.create({
          data: {
            conversationId: conv.id, senderType: 'CUSTOMER', body: 'halo uji',
            externalMessageId: `uji-msg-${stamp}`,
          },
        })),
        settle(client.conversationMessage.create({
          data: {
            conversationId: conv.id, senderType: 'CUSTOMER', body: 'halo uji',
            externalMessageId: `uji-msg-${stamp}`,
          },
        })),
      ]);
      check('B-7 pesan eksternal dobel: satu masuk satu P2002',
        msgResults.filter((r) => r === 'ok').length === 1 &&
        msgResults.some((r) => r === 'err:P2002'), msgResults.join(','));

      // B-3 klaim campaign konkuren satu pemenang (pola sender).
      const campaign = await client.campaign.create({
        data: {
          organizationId: org.id, name: `Uji ${stamp}`, message: 'halo {{nama}}',
          createdById: 'uji-fase3',
        },
      });
      const recipient = await client.campaignRecipient.create({
        data: {
          campaignId: campaign.id, customerId: customer.id,
          phone: '6281200000000', status: 'PENDING',
        },
      });
      const claim = (token: string) => {
        const staleBefore = new Date(Date.now() - 15 * 60_000);
        return client.campaignRecipient.updateMany({
          where: {
            id: recipient.id,
            OR: [
              { status: 'PENDING' },
              { status: 'SENDING', claimedAt: { lt: staleBefore } },
              { status: 'SENDING', claimedAt: null, sentAt: null },
            ],
          },
          data: { status: 'SENDING', claimedAt: new Date(), claimToken: token },
        });
      };
      const claims = await Promise.all([claim('token-a'), claim('token-b')]);
      check('B-3 klaim campaign konkuren tepat satu pemenang',
        claims.reduce((a: number, c: any) => a + c.count, 0) === 1,
        claims.map((c: any) => c.count).join(','));
      const reclaimFresh = await claim('token-c');
      check('B-3 SENDING segar tidak bisa diklaim ulang', reclaimFresh.count === 0);

      // B-10 unique signer.
      const doc = await client.esignDocument.create({
        data: {
          organizationId: org.id, documentNumber: `UJI3-${stamp}`,
          title: 'Dokumen uji', category: 'UJI', createdById: 'uji-fase3',
          status: 'PENDING_SIGNATURE',
        },
      });
      const signer = await client.esignSigner.create({
        data: {
          documentId: doc.id, userId: `uji-${stamp}`, signerName: 'Penguji',
          signingOrder: 1, signingStatus: 'PENDING',
        },
      });
      const sigData = {
        documentId: doc.id, signerId: signer.id,
        signatureAsset: 'uji.png', signatureMethod: 'CANVAS',
        signatureHash: 'uji', confirmationTimestamp: new Date(),
      };
      const sigResults = await Promise.all([
        settle(client.esignSignature.create({ data: sigData })),
        settle(client.esignSignature.create({ data: sigData })),
      ]);
      check('B-10 tanda tangan dobel: satu masuk satu P2002',
        sigResults.filter((r) => r === 'ok').length === 1 &&
        sigResults.some((r) => r === 'err:P2002'), sigResults.join(','));

      // B-11 refund konkuren + markFailed tidak menimpa RESERVED + sweep.
      const mb = client.masterBalance ? await client.masterBalance.findUnique({ where: { id: 'master' } }).catch(() => null) : null;
      masterBalanceBefore = mb?.balance ?? null;
      await client.botConfig.create({
        data: { organizationId: org.id, creditBalance: 1000 },
      });
      const usage = await client.botUsage.create({
        data: {
          organizationId: org.id, messageId: `uji-usage-${stamp}`,
          status: 'RESERVED', amount: 500,
        },
      });
      testUsageIds.push(usage.id);
      await runWithTenant(activeTenant.tenantCode, async () => {
        await Promise.all([
          refundCredit(usage.id, 'uji refund dobel'),
          refundCredit(usage.id, 'uji refund dobel'),
        ]);
      });
      const cfgAfter = await client.botConfig.findUnique({
        where: { organizationId: org.id },
      });
      check('B-11 refund dobel: saldo kembali tepat sekali (1000+500)',
        cfgAfter.creditBalance === 1500, String(cfgAfter.creditBalance));

      const usage2 = await client.botUsage.create({
        data: {
          organizationId: org.id, messageId: `uji-usage2-${stamp}`,
          status: 'RESERVED', amount: 500,
          createdAt: new Date(Date.now() - 60 * 60_000),
        },
      });
      testUsageIds.push(usage2.id);
      await runWithTenant(activeTenant.tenantCode, async () => {
        await markFailed(`uji-usage2-${stamp}`, org.id, 'duplikat');
      });
      const usage2AfterMark = await client.botUsage.findUnique({
        where: { id: usage2.id },
      });
      check('B-11 markFailed tidak menimpa RESERVED',
        usage2AfterMark.status === 'RESERVED', usage2AfterMark.status);
      await runWithTenant(activeTenant.tenantCode, async () => {
        await sweepStaleReservations(org.id);
      });
      const usage2AfterSweep = await client.botUsage.findUnique({
        where: { id: usage2.id },
      });
      const cfgFinal = await client.botConfig.findUnique({
        where: { organizationId: org.id },
      });
      check('B-11 sweep reservasi basi me-refund',
        usage2AfterSweep.status === 'REFUNDED' && cfgFinal.creditBalance === 2000,
        `${usage2AfterSweep.status} saldo=${cfgFinal.creditBalance}`);
    } finally {
      // Bersihkan org uji + jejak saldo master tenant ini.
      if (testUsageIds.length) {
        await client.masterLedger?.deleteMany({
          where: {
            reference: { in: testUsageIds.map((id) => `mstr_rfd_${id}`) },
          },
        }).catch(() => {});
      }
      if (masterBalanceBefore !== null) {
        await client.masterBalance?.update({
          where: { id: 'master' }, data: { balance: masterBalanceBefore },
        }).catch(() => {});
      }
      await client.esignSignature.deleteMany({ where: { document: { organizationId: org.id } } }).catch(() => {});
      await client.esignSigner.deleteMany({ where: { document: { organizationId: org.id } } }).catch(() => {});
      await client.esignDocument.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.botUsage.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.creditLedger.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.botConfig.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.campaignRecipient.deleteMany({ where: { campaign: { organizationId: org.id } } }).catch(() => {});
      await client.campaign.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.conversationMessage.deleteMany({ where: { conversation: { organizationId: org.id } } }).catch(() => {});
      await client.conversation.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.channel.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.customer.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await client.organization.delete({ where: { id: org.id } }).catch(() => {});
    }
  }

  // HTTP staging (opsional).
  const base = process.env.BASE_URL;
  if (base) {
    for (const path of ['/', '/login']) {
      const res = await fetch(`${base}${path}`).catch(() => null);
      check(`HTTP ${path} 200`, res?.status === 200, String(res?.status));
    }
  }

  console.log(`\n=== FASE3: ${pass} PASS, ${fail} FAIL ===`);
  await masterPrisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(async (e) => {
  console.error('FATAL', e);
  await masterPrisma.$disconnect().catch(() => {});
  process.exit(1);
});
