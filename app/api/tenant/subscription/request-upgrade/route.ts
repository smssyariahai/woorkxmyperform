import { requireAuth } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { masterPrisma } from '@/lib/tenant/master';
import { PAID_MODULE_KEYS } from '@/lib/modular';
import { PACKAGE_GATED_KEYS } from '@/lib/subscription';
import {
  baseFromSnapshot,
  issueUpgradeInvoice,
  shapeInvoice,
} from '@/lib/tenant/subscription-automation';
import { resolveOwnSubscription } from '@/lib/tenant/subscription-lifecycle';
import {
  createPackageChangeRequest,
  getPendingPackageChangeRequest,
} from '@/lib/tenant/package-change-requests';
import {
  computeBasePrice,
  type BillingCycle,
} from '@/lib/pricing-catalog';

export const dynamic = 'force-dynamic';

/**
 * Modul yang bisa ditambah lewat upgrade bayar-dulu (2026-12-04): modul
 * berbayar Bab 9 + modul yang mengikuti paket (opsi A). chat/hris/audit
 * TIDAK termasuk — sync paket tidak menulis barisnya ke DB tenant,
 * sehingga modulnya tidak akan terbuka walau sudah dibayar.
 */
const ALLOWED_UPGRADE_KEYS = new Set<string>([
  ...(PAID_MODULE_KEYS as readonly string[]),
  ...PACKAGE_GATED_KEYS,
]);

async function resolveTenant(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  let tenantId = ctx.organizationId;
  let isOwner = ctx.role === 'OWNER';
  if (!ctx.tenantCode) {
    const own = await resolveOwnSubscription({
      id: ctx.userId,
      email: ctx.email,
    });
    if (!own) return null;
    tenantId = own.tenant.id;
    isOwner = own.isOwner;
  }
  return { tenantId, isOwner };
}

function parseUpgradeRequestId(inv: { packageSnapshotJson: string | null }) {
  try {
    const snap = JSON.parse(inv.packageSnapshotJson ?? '');
    return typeof snap?.upgradeRequestId === 'string'
      ? (snap.upgradeRequestId as string)
      : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/tenant/subscription/request-upgrade — permintaan upgrade
 * PENDING + invoice UPGRADE Belum Dibayar terbaru tenant sendiri (untuk
 * UI /upgrade: menonaktifkan picker bila salah satunya ada).
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    const resolved = await resolveTenant(ctx);
    if (!resolved) return apiErr('Tenant tidak ditemukan.', 404);
    const [pendingRequest, unpaidInvoice] = await Promise.all([
      getPendingPackageChangeRequest(resolved.tenantId),
      masterPrisma.subscriptionInvoice.findFirst({
        where: {
          tenantId: resolved.tenantId,
          purpose: 'UPGRADE',
          status: 'Belum Dibayar',
        },
        orderBy: { issuedAt: 'desc' },
      }),
    ]);
    return apiOk({
      pendingRequest,
      unpaidUpgradeInvoice: unpaidInvoice ? shapeInvoice(unpaidInvoice) : null,
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat status upgrade.', 500);
  }
}

/**
 * POST /api/tenant/subscription/request-upgrade — OWNER mengajukan upgrade
 * modul (tambah modul). Alur bayar-dulu: permintaan dicatat (PENDING) +
 * invoice UPGRADE langsung terbit; modul BARU dibuka setelah Master
 * menandai invoice lunas (applyPayment). 403 bila bukan OWNER.
 * Body { moduleKeys: string[] } — modul yang mau DITAMBAH.
 */
export async function POST(req: Request) {
  try {
    const ctx = await requireAuth();
    const resolved = await resolveTenant(ctx);
    if (!resolved) return apiErr('Tenant tidak ditemukan.', 404);
    if (!resolved.isOwner) {
      return apiErr(
        'Hanya admin kantor (OWNER) yang bisa mengajukan upgrade modul.',
        403,
      );
    }
    const tenantId = resolved.tenantId;
    const body: any = await req.json().catch(() => null);
    const rawKeys: unknown[] = Array.isArray(body?.moduleKeys)
      ? body.moduleKeys
      : [];
    const addedKeys: string[] = [
      ...new Set(
        rawKeys
          .filter((k): k is string => typeof k === 'string')
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    ];
    if (addedKeys.length === 0) {
      return apiErr('Pilih minimal satu modul yang mau ditambah.', 400);
    }

    const subscription = await masterPrisma.subscription.findUnique({
      where: { tenantId },
    });
    if (!subscription) {
      return apiErr('Langganan tidak ditemukan.', 404);
    }
    if (subscription.lifecycleStatus !== 'AKTIF') {
      return apiErr(
        'Upgrade modul hanya bisa diajukan saat langganan aktif (AKTIF).',
        400,
      );
    }
    const currentKeys = subscription.moduleKeys ?? [];
    for (const key of addedKeys) {
      if (!ALLOWED_UPGRADE_KEYS.has(key)) {
        return apiErr(`Modul "${key}" tidak bisa ditambah lewat upgrade.`, 400);
      }
      if (currentKeys.includes(key)) {
        return apiErr(`Modul "${key}" sudah ada di paket Anda.`, 400);
      }
    }
    const cycle = (subscription.billingCycle === 'YEARLY'
      ? 'YEARLY'
      : 'MONTHLY') as BillingCycle;
    if (!subscription.userTierId || !subscription.storageTierId) {
      return apiErr(
        'Paket Anda belum memiliki tier pengguna/storage (paket lama) — hubungi Administrator Pusat untuk upgrade manual.',
        400,
      );
    }

    // Idempotensi: invoice UPGRADE Belum Dibayar yang sudah ada ->
    // kembalikan invoice itu (beserta permintaannya) tanpa membuat baru.
    const existingUnpaid = await masterPrisma.subscriptionInvoice.findFirst({
      where: {
        tenantId,
        purpose: 'UPGRADE',
        status: 'Belum Dibayar',
      },
      orderBy: { issuedAt: 'desc' },
    });
    if (existingUnpaid) {
      const requestId = parseUpgradeRequestId(existingUnpaid);
      const request = requestId
        ? await masterPrisma.packageChangeRequest.findUnique({
            where: { id: requestId },
          })
        : null;
      return apiOk(
        { request, invoice: shapeInvoice(existingUnpaid) },
        200,
      );
    }

    const pending = await getPendingPackageChangeRequest(tenantId);
    if (pending) {
      return apiErr(
        'Masih ada permintaan perubahan paket yang menunggu keputusan Master. Selesaikan dulu sebelum mengajukan upgrade baru.',
        409,
      );
    }

    // Harga katalog modul yang ditambah (harus ACTIVE semua).
    const catalogRows = await masterPrisma.packageModulePrice.findMany({
      where: { moduleKey: { in: addedKeys }, status: 'ACTIVE' },
    });
    const byKey = new Map(catalogRows.map((r) => [r.moduleKey, r]));
    for (const key of addedKeys) {
      if (!byKey.has(key)) {
        return apiErr(`Modul "${key}" tidak tersedia di katalog saat ini.`, 400);
      }
    }
    const newModuleKeys = [...new Set([...currentKeys, ...addedKeys])];
    const newPrice = await computeBasePrice({
      userTier: subscription.userTierId,
      storageTier: subscription.storageTierId,
      moduleKeys: newModuleKeys,
      cycle,
    });
    if (newPrice.hasCustomPrice) {
      return apiErr(
        'Paket baru mengandung harga khusus — hubungi Administrator Pusat untuk upgrade manual.',
        400,
      );
    }
    const oldBase = baseFromSnapshot(subscription).base;
    const baseDifference = newPrice.base - oldBase;
    if (baseDifference <= 0) {
      return apiErr(
        'Selisih harga harus lebih dari 0 — upgrade hanya menambah modul.',
        400,
      );
    }
    const items = addedKeys.map((key) => {
      const row = byKey.get(key)!;
      const amount =
        cycle === 'YEARLY' ? row.yearlyPrice : row.monthlyPrice;
      return { label: `Tambah modul ${row.name}`, amount: amount as number };
    });

    const request = await createPackageChangeRequest(
      tenantId,
      ctx.userId,
      {
        userTierId: subscription.userTierId ?? '',
        storageTierId: subscription.storageTierId ?? '',
        moduleKeys: newModuleKeys,
        billingCycle: cycle,
        note: 'Upgrade modul via /upgrade',
      },
    );
    let issued: Awaited<ReturnType<typeof issueUpgradeInvoice>>;
    try {
      issued = await issueUpgradeInvoice(subscription, {
        addedModuleKeys: addedKeys,
        newModuleKeys,
        requestId: request.id,
        baseDifference,
        newBase: newPrice.base,
        items,
      });
    } catch (e) {
      // Invoice gagal terbit -> hapus permintaan yang baru dibuat supaya
      // tenant bisa mencoba lagi (jangan kunci dengan PENDING tanpa invoice).
      await masterPrisma.packageChangeRequest
        .delete({ where: { id: request.id } })
        .catch(() => undefined);
      throw e;
    }
    return apiOk(
      { request, invoice: shapeInvoice(issued.invoice) },
      201,
    );
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr(e?.message || 'Gagal mengajukan upgrade modul.', 400);
  }
}
