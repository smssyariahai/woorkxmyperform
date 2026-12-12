import { requirePermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import { getTenantClientForCode } from '@/lib/tenant/resolver';
import {
  createSavedView,
  listSavedViews,
  SAVED_VIEW_MODULES,
} from '@/lib/inbox/saved-views';

export const dynamic = 'force-dynamic';

/**
 * SavedView pribadi per user — satu tabel Inbox + CRM (CRM
 * diaktifkan Fase 2 CRM). Izin mengikuti module: INBOX_VIEW untuk
 * INBOX, CRM_VIEW untuk CRM (keduanya modul paket "chat", gerbang
 * ditegakkan requirePermission). Semua query ter-scope
 * organizationId + ownerId (lib/inbox/saved-views).
 */
async function resolveClient(ctx: { tenantCode?: string }) {
  if (!ctx.tenantCode) return null;
  return getTenantClientForCode(ctx.tenantCode);
}

function permissionForModule(module: string) {
  return module === 'CRM' ? ('CRM_VIEW' as const) : ('INBOX_VIEW' as const);
}

export async function GET(req: Request) {
  try {
    const module = new URL(req.url).searchParams.get('module') ?? 'INBOX';
    if (!(SAVED_VIEW_MODULES as readonly string[]).includes(module)) {
      return apiErr('Module tampilan tidak valid.', 422);
    }
    const ctx = await requirePermission(permissionForModule(module));
    const client: any = await resolveClient(ctx);
    if (!client) return apiOk([]);
    return apiOk(await listSavedViews(client, ctx.organizationId, ctx.userId, module));
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat tampilan tersimpan.', 500);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const module = typeof body.module === 'string' ? body.module : 'INBOX';
    if (!(SAVED_VIEW_MODULES as readonly string[]).includes(module)) {
      return apiErr('Module tampilan tidak valid.', 422);
    }
    const ctx = await requirePermission(permissionForModule(module));
    const client: any = await resolveClient(ctx);
    if (!client) return apiErr('Tampilan tersimpan hanya tersedia untuk kantor tenant.', 400);
    const result = await createSavedView(client, {
      organizationId: ctx.organizationId,
      ownerId: ctx.userId,
      module,
      name: body.name,
      definition: body.definition,
    });
    if (!result.ok) {
      if (result.error === 'DUPLICATE_NAME') {
        return apiErr('Nama tampilan sudah dipakai. Gunakan nama lain.', 409);
      }
      return apiErr('Nama atau definisi tampilan tidak valid.', 422);
    }
    return apiOk(result.view, 201);
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Gagal menyimpan tampilan.', 500);
  }
}
