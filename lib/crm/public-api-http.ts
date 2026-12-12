// Pembungkus HTTP bersama endpoint /api/public/v1/* (Fase 5):
// auth scope -> body/idempotency -> layanan -> log akses -> respons
// konsisten {success,data} / {success:false,message,code}. Error
// internal tidak pernah bocor (500 generik).
import {
  authenticatePublicApi,
  findIdempotentResponse,
  idempotencyKeyOf,
  logPublicApiAccess,
  publicApiError,
  publicApiJson,
  readPublicApiJsonBody,
  storeIdempotentResponse,
  type PublicApiContext,
} from './public-api';
import { parsePagination, type CrmApiScope } from './public-api-meta';
import { PublicCrmError } from './public-crm';

export async function handlePublicList(
  req: Request,
  scope: CrmApiScope,
  fn: (ctx: PublicApiContext, params: URLSearchParams, page: number, perPage: number) => Promise<unknown>,
): Promise<Response> {
  const auth = await authenticatePublicApi(req, scope);
  if (!auth.ok) return auth.response;
  const params = new URL(req.url).searchParams;
  const paging = parsePagination(params);
  if (!paging) {
    await logPublicApiAccess(auth.ctx, req, 422, scope);
    return publicApiError('Parameter pagination tidak valid (page>=1, per_page 1-100).', 422, 'VALIDATION_ERROR');
  }
  try {
    const data = await fn(auth.ctx, params, paging.page, paging.perPage);
    await logPublicApiAccess(auth.ctx, req, 200, scope);
    return publicApiJson(data);
  } catch (e) {
    return fail(auth.ctx, req, scope, e);
  }
}

export async function handlePublicGet(
  req: Request,
  scope: CrmApiScope,
  fn: (ctx: PublicApiContext) => Promise<unknown | null>,
  notFoundMessage: string,
): Promise<Response> {
  const auth = await authenticatePublicApi(req, scope);
  if (!auth.ok) return auth.response;
  try {
    const data = await fn(auth.ctx);
    if (data === null) {
      await logPublicApiAccess(auth.ctx, req, 404, scope);
      return publicApiError(notFoundMessage, 404, 'NOT_FOUND');
    }
    await logPublicApiAccess(auth.ctx, req, 200, scope);
    return publicApiJson(data);
  } catch (e) {
    return fail(auth.ctx, req, scope, e);
  }
}

export async function handlePublicWrite(
  req: Request,
  scope: CrmApiScope,
  fn: (ctx: PublicApiContext, body: any) => Promise<unknown | null>,
  opts: { status?: number; notFoundMessage?: string; idempotent?: boolean } = {},
): Promise<Response> {
  const auth = await authenticatePublicApi(req, scope);
  if (!auth.ok) return auth.response;
  const read = await readPublicApiJsonBody(req);
  if (!read.ok) {
    await logPublicApiAccess(auth.ctx, req, read.response.status, scope);
    return read.response;
  }
  const status = opts.status ?? 200;
  let idemKey: string | null = null;
  let requestHash = '';
  if (opts.idempotent) {
    idemKey = idempotencyKeyOf(req);
    if (idemKey === '__invalid__') {
      await logPublicApiAccess(auth.ctx, req, 422, scope);
      return publicApiError('Idempotency-Key tidak valid (8-128 karakter alfanumerik/._-).', 422, 'VALIDATION_ERROR');
    }
    if (idemKey) {
      const found = await findIdempotentResponse(auth.ctx, idemKey, read.body);
      if ('response' in found) {
        await logPublicApiAccess(auth.ctx, req, found.response.status, scope);
        return found.response;
      }
      requestHash = found.requestHash;
    }
  }
  try {
    const data = await fn(auth.ctx, read.body);
    if (data === null) {
      await logPublicApiAccess(auth.ctx, req, 404, scope);
      return publicApiError(opts.notFoundMessage ?? 'Data tidak ditemukan.', 404, 'NOT_FOUND');
    }
    if (idemKey) await storeIdempotentResponse(auth.ctx, idemKey, requestHash, status, data);
    await logPublicApiAccess(auth.ctx, req, status, scope);
    return publicApiJson(data, status);
  } catch (e) {
    return fail(auth.ctx, req, scope, e);
  }
}

async function fail(ctx: PublicApiContext, req: Request, scope: string, e: unknown): Promise<Response> {
  if (e instanceof PublicCrmError) {
    await logPublicApiAccess(ctx, req, e.status, scope);
    return Response.json(
      {
        success: false,
        message: e.message,
        code: e.code,
        ...(e.details !== undefined ? { details: e.details } : {}),
      },
      { status: e.status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
    );
  }
  console.error('[public-api] error internal:', (e as Error)?.message);
  await logPublicApiAccess(ctx, req, 500, scope);
  return publicApiError('Terjadi kesalahan. Coba lagi nanti.', 500, 'INTERNAL_ERROR');
}
