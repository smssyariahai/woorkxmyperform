import { legacyPrisma } from './db';
import { getClientIpFromRequest } from './client-ip';
import { masterPrisma } from './tenant/master';
import { getTenantClientForCode } from './tenant/resolver';

interface AuditInput {
  organizationId: string;
  userId?: string | null;
  action: string;
  module: string;
  description?: string;
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Catat aktivitas penting ke AuditLog (PostgreSQL).
 *
 * 2026-12-03 — perbaikan FK: `organizationId` tenant (id Organization di
 * DB tenant == id Tenant di master) TIDAK ADA di tabel Organization legacy
 * (woork_saas hanya punya 4 org lama), sehingga semua audit tenant yang
 * ditulis lewat proxy `prisma` di luar request scope (scheduler Kantor
 * Virtual, script, background job — tanpa konteks tenant ALS/header)
 * jatuh ke legacy dan ditolak FK `AuditLog_organizationId_fkey`.
 * Karena itu target ditulis ditentukan eksplisit dari organizationId:
 *   1. Tenant (id cocok dengan Tenant master) -> AuditLog di DB tenant
 *      itu (model tenant TIDAK punya FK, jadi userId apa pun aman;
 *      halaman /audit tenant membaca dari DB tenant via proxy).
 *   2. Org legacy -> AuditLog legacy; userId yang bukan User legacy
 *      di-nol-kan supaya FK user tidak ikut gagal.
 *   3. Org tidak dikenal di mana pun -> lewati diam-diam (sebelumnya
 *      insert yang pasti gagal + spam console.error tiap kejadian).
 * Fungsi ini tidak pernah melempar (best-effort).
 */
export async function audit(input: AuditInput): Promise<void> {
  try {
    // 1) Tenant: organizationId == Tenant.id (provisioning men-seed
    //    Organization tenant dengan id Tenant master).
    const tenant = await masterPrisma.tenant.findUnique({
      where: { id: input.organizationId },
      select: { tenantCode: true },
    });
    if (tenant) {
      const client = await getTenantClientForCode(tenant.tenantCode);
      await client.auditLog.create({ data: input });
      return;
    }

    // 2) Legacy: org harus ada; user harus User legacy bila terisi.
    const legacyOrg = await legacyPrisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { id: true },
    });
    if (!legacyOrg) return;
    let userId = input.userId ?? null;
    if (userId) {
      const user = await legacyPrisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!user) userId = null;
    }
    await legacyPrisma.auditLog.create({ data: { ...input, userId } });
  } catch (e) {
    console.error('[audit] gagal mencatat:', (e as Error).message);
  }
}

export function getClientIp(req: Request): string {
  // K-14: di belakang Cloudflare Tunnel, CF-Connecting-IP adalah IP
  // client yang ditulis Cloudflare sendiri; X-Forwarded-For entri
  // pertama bisa dipalsukan client. Lihat lib/client-ip.ts.
  return getClientIpFromRequest(req);
}
