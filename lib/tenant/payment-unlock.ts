// Fase 3 audit B-5: membuka modul setelah pembayaran lunas TIDAK lagi
// best-effort console.error. Setiap unlock (pembayaran pertama /
// upgrade) dicatat sebagai PaymentUnlockJob SEBELUM dicoba:
// - sukses -> DONE + log FIRST_PAYMENT_UNLOCKED / UPGRADE_UNLOCKED;
// - gagal  -> tetap PENDING + lastError + nextRetryAt (backoff), log
//   PAYMENT_UNLOCK_FAILED, terlihat di monitoring Master, dan di-retry
//   otomasi langganan per jam (retryDueUnlockJobs) sampai berhasil
//   atau attempts habis (-> FAILED, tetap terlihat, tidak hilang).
// Satu job per (invoiceId, kind): applyPayment yang diulang tidak
// membuat job ganda, dan menjalankan job yang sudah DONE = no-op.
import { masterPrisma } from './master';
import { syncPackageModulesToTenant } from './package-sync';
import { resolvePackageChangeRequest } from './package-change-requests';

export type UnlockKind = 'FIRST' | 'UPGRADE';

/** Batas percobaan otomatis sebelum job ditandai FAILED (perlu Master). */
export const UNLOCK_MAX_ATTEMPTS = 10;

function backoffMs(attempts: number): number {
  // 5 mnt, 10, 20, 40, ... maks 6 jam.
  return Math.min(5 * 60_000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60_000);
}

export async function enqueueUnlockJob(input: {
  tenantId: string;
  subscriptionId: string;
  invoiceId: string | null;
  kind: UnlockKind;
  payload: Record<string, unknown>;
}): Promise<{ id: string; status: string }> {
  if (input.invoiceId) {
    const job = await masterPrisma.paymentUnlockJob.upsert({
      where: {
        invoiceId_kind: { invoiceId: input.invoiceId, kind: input.kind },
      },
      update: {},
      create: {
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId,
        invoiceId: input.invoiceId,
        kind: input.kind,
        payloadJson: JSON.stringify(input.payload),
      },
      select: { id: true, status: true },
    });
    return job;
  }
  return masterPrisma.paymentUnlockJob.create({
    data: {
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      invoiceId: null,
      kind: input.kind,
      payloadJson: JSON.stringify(input.payload),
    },
    select: { id: true, status: true },
  });
}

async function logUnlock(
  job: { tenantId: string; subscriptionId: string; invoiceId: string | null; kind: string },
  action: string,
  reason: string,
  detail: string,
  actorId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await masterPrisma.subscriptionAutoActionLog
    .create({
      data: {
        tenantId: job.tenantId,
        subscriptionId: job.subscriptionId,
        action,
        detail,
        reason,
        actorType: actorId === 'SYSTEM' ? 'SYSTEM' : 'MASTER',
        actorUserId: actorId,
        metadataJson: JSON.stringify({ invoiceId: job.invoiceId, kind: job.kind, ...metadata }),
      },
    })
    .catch(() => {
      /* log gagal tidak boleh menggagalkan unlock itu sendiri */
    });
}

/**
 * Jalankan satu job unlock. Klaim atomik lewat attempts: hanya pemanggil
 * yang berhasil menaikkan attempts dari nilai terbaca yang mengeksekusi;
 * pemanggil bersamaan lain kembali tanpa mengerjakan ulang.
 * Tidak pernah melempar — hasil tercatat di job + log.
 */
export async function runUnlockJob(
  jobId: string,
  opts: { actorId: string; reason: string; force?: boolean },
): Promise<{ status: string; error?: string }> {
  const job = await masterPrisma.paymentUnlockJob.findUnique({
    where: { id: jobId },
  });
  if (!job) return { status: 'NOT_FOUND' };
  if (job.status === 'DONE') return { status: 'DONE' };
  if (
    !opts.force &&
    job.nextRetryAt &&
    job.nextRetryAt.getTime() > Date.now()
  ) {
    return { status: job.status };
  }
  const claimed = await masterPrisma.paymentUnlockJob.updateMany({
    where: { id: job.id, status: job.status, attempts: job.attempts },
    data: { attempts: { increment: 1 }, status: 'PENDING' },
  });
  if (claimed.count !== 1) return { status: 'CLAIMED_BY_OTHER' };
  const attempts = job.attempts + 1;

  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(job.payloadJson || '{}');
  } catch {
    payload = {};
  }

  try {
    if (job.kind === 'FIRST') {
      const moduleKeys: string[] = Array.isArray(payload.moduleKeys)
        ? payload.moduleKeys
        : [];
      await syncPackageModulesToTenant(job.tenantId, {
        moduleKeys,
        subscriptionStatus: 'ACTIVE',
        // Percobaan pertama di jalur request jangan menggantung 30 dtk;
        // job retry otomasi yang menunggu DB tenant siap.
        waitForProvisioningMs: 5000,
      });
      await masterPrisma.paymentUnlockJob.update({
        where: { id: job.id },
        data: { status: 'DONE', lastError: null, nextRetryAt: null },
      });
      await logUnlock(
        job,
        'FIRST_PAYMENT_UNLOCKED',
        opts.reason,
        'Pembayaran pertama divalidasi — modul paket dibuka.',
        opts.actorId,
        { moduleKeys, attempts },
      );
      return { status: 'DONE' };
    }

    // UPGRADE: buka modul baru via changePackage lalu tandai request
    // APPLIED. changePackage diimpor dinamis (subscription-lifecycle
    // mengimpor modul ini — hindari siklus statis).
    const requestId =
      typeof payload.requestId === 'string' ? payload.requestId : null;
    if (!requestId) {
      throw new Error(
        `Invoice UPGRADE ${payload.invoiceNumber ?? job.invoiceId ?? ''} tanpa upgradeRequestId — modul tidak bisa dibuka otomatis, perlu tindakan Master.`,
      );
    }
    const req = await masterPrisma.packageChangeRequest.findUnique({
      where: { id: requestId },
    });
    if (!req) {
      throw new Error(
        `Permintaan upgrade ${requestId} tidak ditemukan — perlu tindakan Master.`,
      );
    }
    if (req.status === 'APPLIED') {
      // Sudah diterapkan (mis. manual oleh Master) — job selesai.
      await masterPrisma.paymentUnlockJob.update({
        where: { id: job.id },
        data: { status: 'DONE', lastError: null, nextRetryAt: null },
      });
      return { status: 'DONE' };
    }
    if (req.status !== 'PENDING') {
      throw new Error(
        `Permintaan upgrade ${requestId} sudah ${req.status} — modul tidak dibuka otomatis, perlu tindakan Master.`,
      );
    }
    const { changePackage } = await import('./subscription-lifecycle');
    const changed = await changePackage(
      job.tenantId,
      {
        userTierId: req.userTierId,
        storageTierId: req.storageTierId,
        moduleKeys: req.moduleKeys,
        billingCycle: req.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
      },
      opts.actorId,
    );
    if (changed.packageSyncWarning) {
      throw new Error(
        `Sinkronisasi modul upgrade gagal: ${changed.packageSyncWarning}`,
      );
    }
    await resolvePackageChangeRequest(req.id, {
      status: 'APPLIED',
      decidedByUserId: opts.actorId,
      reason: `Pembayaran invoice ${payload.invoiceNumber ?? ''} divalidasi — modul upgrade dibuka.`,
    });
    await masterPrisma.paymentUnlockJob.update({
      where: { id: job.id },
      data: { status: 'DONE', lastError: null, nextRetryAt: null },
    });
    await logUnlock(
      job,
      'UPGRADE_UNLOCKED',
      opts.reason,
      `Invoice upgrade ${payload.invoiceNumber ?? ''} lunas — modul ${req.moduleKeys.join(', ')} dibuka.`,
      opts.actorId,
      { requestId: req.id, moduleKeys: req.moduleKeys, attempts },
    );
    return { status: 'DONE' };
  } catch (e) {
    const message = (e as Error)?.message ?? String(e);
    const exhausted = attempts >= UNLOCK_MAX_ATTEMPTS;
    await masterPrisma.paymentUnlockJob
      .update({
        where: { id: job.id },
        data: {
          status: exhausted ? 'FAILED' : 'PENDING',
          lastError: message.slice(0, 1000),
          nextRetryAt: exhausted
            ? null
            : new Date(Date.now() + backoffMs(attempts)),
        },
      })
      .catch(() => {});
    console.error(
      `[payment-unlock] job ${job.id} (${job.kind}) gagal percobaan ${attempts}:`,
      message,
    );
    await logUnlock(
      job,
      'PAYMENT_UNLOCK_FAILED',
      opts.reason,
      `Membuka modul (${job.kind}) gagal percobaan ${attempts}${exhausted ? ' — berhenti retry otomatis, perlu Master' : ' — akan di-retry otomatis'}: ${message.slice(0, 300)}`,
      opts.actorId,
      { attempts, error: message.slice(0, 500) },
    );
    return { status: exhausted ? 'FAILED' : 'PENDING', error: message };
  }
}

/**
 * Retry semua job unlock yang jatuh tempo. Dipanggil otomasi langganan
 * per jam (scripts/subscription-automation.ts -> runAutomationAll),
 * termasuk saat otomasi langganan dimatikan Master — pembayaran yang
 * sudah lunas tetap wajib membuka modul.
 */
export async function retryDueUnlockJobs(
  limit = 20,
): Promise<{ checked: number; done: number; failed: number }> {
  const now = new Date();
  const due = await masterPrisma.paymentUnlockJob.findMany({
    where: {
      status: 'PENDING',
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true },
  });
  let done = 0;
  let failed = 0;
  for (const j of due) {
    const res = await runUnlockJob(j.id, {
      actorId: 'SYSTEM',
      reason: 'Retry otomatis membuka modul setelah pembayaran lunas.',
    });
    if (res.status === 'DONE') done++;
    else if (res.status === 'PENDING' || res.status === 'FAILED') failed++;
  }
  return { checked: due.length, done, failed };
}
