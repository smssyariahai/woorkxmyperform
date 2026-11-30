/**
 * Helper Cloudflare (SERVER ONLY — jangan diimpor di client component).
 * Mengelola DNS subdomain kantor.
 *
 * Kredensial (urutan prioritas):
 *  1) Env CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID — token API Cloudflare
 *     (template "Edit zone DNS", cakupan zona woork.id) + Zone ID zona
 *     tersebut. Cara isi: dashboard Cloudflare → API Tokens → Create Token.
 *  2) ~/.cloudflared/cert.pem (format lama "ARGO TUNNEL TOKEN" berisi
 *     zoneID + apiToken) — fallback bila env tidak diisi.
 * Server utama = PC user (tunnel woork-pc); VPS hanya staging.
 * ID tunnel bisa ditimpa via env OFFICE_TUNNEL_ID bila perlu.
 */
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OFFICE_DOMAIN } from './office-domain';

const TUNNEL_ID =
  process.env.OFFICE_TUNNEL_ID ?? '45416d68-0a9d-427a-89c9-6afacea36c19'; // woork-pc (server utama, PC user)
const DOMAIN = OFFICE_DOMAIN;

interface CfCreds {
  zoneID: string;
  apiToken: string;
}

let credsCache: CfCreds | null = null;

function getCreds(): CfCreds | null {
  if (credsCache) return credsCache;
  // 1) Token API via env (cara yang didukung — lihat header file ini).
  const envToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const envZone = process.env.CLOUDFLARE_ZONE_ID?.trim();
  if (envToken && envZone) {
    credsCache = { zoneID: envZone, apiToken: envToken };
    return credsCache;
  }
  // 2) Fallback: cert.pem format lama.
  try {
    const p = join(homedir(), '.cloudflared', 'cert.pem');
    if (!existsSync(p)) return null;
    const raw = readFileSync(p, 'utf8');
    const b64 = raw
      .split('\n')
      .filter((l) => l && !l.includes('BEGIN') && !l.includes('END'))
      .join('');
    const d = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    if (!d.zoneID || !d.apiToken) return null;
    credsCache = { zoneID: d.zoneID, apiToken: d.apiToken };
    return credsCache;
  } catch {
    return null;
  }
}

async function cf(path: string, method: string, body?: any) {
  const creds = getCreds();
  if (!creds) throw new Error('Kredensial Cloudflare tidak tersedia.');
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${creds.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json();
  return { ok: j.success === true, data: j };
}

/**
 * Pastikan CNAME <subdomain>.woork.id -> tunnel woork-pc (server utama)
 * ada. Mengembalikan { ok, alreadyExisted }.
 */
export async function ensureOfficeDns(
  subdomain: string
): Promise<{ ok: boolean; alreadyExisted: boolean; error?: string }> {
  const name = `${subdomain}.${DOMAIN}`;
  const creds = getCreds();
  if (!creds) {
    return {
      ok: false,
      alreadyExisted: false,
      error:
        'Kredensial Cloudflare belum diatur di server ini — isi CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID di .env (token template "Edit zone DNS" untuk zona woork.id), lalu restart server.',
    };
  }
  try {
    const list = await cf(
      `/zones/${creds.zoneID}/dns_records?type=CNAME&name=${encodeURIComponent(name)}`,
      'GET'
    );
    const existing = (list.data?.result ?? []).find((r: any) => r.name === name);
    if (existing) return { ok: true, alreadyExisted: true };
    const created = await cf(`/zones/${getCreds()!.zoneID}/dns_records`, 'POST', {
      type: 'CNAME',
      name,
      content: `${TUNNEL_ID}.cfargotunnel.com`,
      proxied: true,
      ttl: 1,
      comment: `Subdomain kantor WOORK SaaS (${subdomain})`,
    });
    if (!created.ok) {
      const msg =
        created.data?.errors?.[0]?.message ?? 'Gagal membuat DNS record.';
      return { ok: false, alreadyExisted: false, error: msg };
    }
    return { ok: true, alreadyExisted: false };
  } catch (e: any) {
    return { ok: false, alreadyExisted: false, error: e.message ?? 'Koneksi Cloudflare gagal.' };
  }
}

/** Hapus DNS record subdomain (dipakai saat subdomain diganti/dihapus). */
export async function deleteOfficeDns(subdomain: string): Promise<boolean> {
  const name = `${subdomain}.${DOMAIN}`;
  try {
    const creds = getCreds();
    if (!creds) return false;
    const list = await cf(
      `/zones/${creds.zoneID}/dns_records?type=CNAME&name=${encodeURIComponent(name)}`,
      'GET'
    );
    for (const r of list.data?.result ?? []) {
      if (r.name === name) {
        await cf(`/zones/${creds.zoneID}/dns_records/${r.id}`, 'DELETE');
      }
    }
    return true;
  } catch {
    return false;
  }
}
