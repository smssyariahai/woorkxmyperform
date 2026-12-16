// K-7 tuntas (Fase 4 audit 2026-12-16): header x-tenant-code hanya
// dipercaya proxy DB bila disertai tanda tangan HMAC yang hanya bisa
// dibuat middleware (pemegang AUTH_SECRET) dari JWT terverifikasi.
// Header mentah kiriman client — termasuk bila suatu path lolos dari
// matcher middleware — tidak punya tanda tangan valid sehingga proxy
// mengabaikannya (jatuh ke legacy / konteks ALS eksplisit).
// File ini edge-safe (konstanta + string payload saja): penandatanganan
// di middleware memakai WebCrypto, verifikasi di lib/db.ts node:crypto.
export const TENANT_HEADER = 'x-tenant-code';
export const TENANT_HEADER_SIG = 'x-tenant-code-sig';

export function tenantHeaderPayload(code: string): string {
  return `woork-tenant-header-v1:${code}`;
}
