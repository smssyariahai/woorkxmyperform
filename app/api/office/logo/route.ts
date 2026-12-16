import { uploadImageHeaders } from '@/lib/file-serve';
import { legacyPrisma } from '@/lib/db';
import { masterPrisma } from '@/lib/tenant/master';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import { getAuthContext } from '@/lib/auth-helpers';
import { readFile } from 'fs/promises';
import { join, extname } from 'path';
import { existsSync } from 'fs';

export const dynamic = 'force-dynamic';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * Serve logo kantor untuk aplikasi (sidebar). Butuh login + membership aktif
 * di kantor itu (atau Administrator Pusat). Berbeda dengan rute publik
 * /api/o/[subdomain]/logo: rute ini tidak butuh subdomain, jadi kantor yang
 * belum punya subdomain (mis. WOORK.ID) tetap bisa menampilkan logonya.
 *
 * Tenant-aware: sesi tenant (ctx.tenantCode) membaca Membership +
 * Organization mirror di DB tenant — logo yang diunggah lewat
 * /api/admin/office/branding tersimpan di sana, bukan di legacy.
 * Fallback: Administrator Pusat yang meminta orgId sebuah tenant (id =
 * Tenant.id master) tetap mendapat logo dari DB tenant itu.
 */
export async function GET(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) {
    return new Response('Unauthorized', { status: 401 });
  }
  const orgId = new URL(req.url).searchParams.get('orgId') || '';
  if (!orgId) {
    return new Response('Not found', { status: 404 });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client: any = ctx.tenantCode
    ? await getTenantClientForCode(ctx.tenantCode).catch(() => null)
    : legacyPrisma;
  if (!client) {
    return new Response('Not found', { status: 404 });
  }
  const membership = await client.membership.findFirst({
    where: { userId: ctx.userId, organizationId: orgId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!membership && !ctx.isSuperAdmin) {
    return new Response('Not found', { status: 404 });
  }
  let org = await client.organization.findUnique({
    where: { id: orgId },
    select: { logoPath: true },
  });
  // orgId milik tenant tapi sesi legacy (mis. Administrator Pusat):
  // logo tersimpan di DB tenant, bukan legacy.
  if (!org?.logoPath && !ctx.tenantCode) {
    try {
      const tenant = await masterPrisma.tenant.findUnique({
        where: { id: orgId },
        select: { tenantCode: true, tenantStatus: true },
      });
      if (tenant?.tenantStatus === 'ACTIVE') {
        const tenantClient = await getTenantClientForCode(tenant.tenantCode);
        const tenantOrg = await tenantClient.organization.findUnique({
          where: { id: orgId },
          select: { logoPath: true },
        });
        if (tenantOrg?.logoPath) org = tenantOrg;
      }
    } catch {
      // Tetap 404 di bawah.
    }
  }
  if (!org?.logoPath) {
    return new Response('Not found', { status: 404 });
  }
  // Cegah path traversal: hanya basename
  const safe = org.logoPath.split('/').pop()!.split('\\').pop()!;
  const full = join(process.cwd(), 'uploads', 'offices', safe);
  if (!existsSync(full)) {
    return new Response('Not found', { status: 404 });
  }
  const buf = await readFile(full);
  const ext = extname(safe).toLowerCase();
  return new Response(buf, {
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600',
      // K-2: SVG lama/media disajikan CSP sandbox + nosniff.
      ...uploadImageHeaders(ext),
    },
  });
}
