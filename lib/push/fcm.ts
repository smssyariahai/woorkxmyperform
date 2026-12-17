/**
 * Pengirim push FCM HTTP v1 (Fase 0 aplikasi native, 2026-12-17).
 *
 * Konfigurasi lewat env (TIDAK ada kredensial di kode):
 *   FIREBASE_SERVICE_ACCOUNT_JSON  — isi JSON service account, atau
 *   FIREBASE_SERVICE_ACCOUNT_PATH  — path file JSON service account.
 * Tanpa konfigurasi: no-op tercatat di log (sekali per proses), tidak
 * error — notifikasi in-app tetap dibuat, push menyusul begitu user
 * menyediakan proyek Firebase. Token yang ditolak FCM sebagai tidak
 * terdaftar/tidak sah di-prune dari MobileDeviceToken.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { masterPrisma } from '@/lib/tenant/master';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedAccount: ServiceAccount | null | undefined;
let warnedNoConfig = false;
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function loadServiceAccount(): ServiceAccount | null {
  if (cachedAccount !== undefined) return cachedAccount;
  try {
    const raw =
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      (process.env.FIREBASE_SERVICE_ACCOUNT_PATH
        ? readFileSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH, 'utf8')
        : '');
    if (!raw) {
      cachedAccount = null;
      return null;
    }
    const parsed = JSON.parse(raw) as ServiceAccount;
    cachedAccount =
      parsed.project_id && parsed.client_email && parsed.private_key ? parsed : null;
  } catch (e) {
    console.error('[push] FIREBASE_SERVICE_ACCOUNT tidak bisa dibaca:', (e as Error).message);
    cachedAccount = null;
  }
  return cachedAccount;
}

export function isPushConfigured(): boolean {
  return loadServiceAccount() !== null;
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

async function googleAccessToken(account: ServiceAccount): Promise<string | null> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(account.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error('[push] gagal mengambil access token Google:', res.status);
    return null;
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;
  cachedAccessToken = {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

export interface PushMessage {
  title: string;
  body?: string | null;
  /** Payload deep-link; semua nilai dikirim sebagai string ke FCM. */
  data?: Record<string, unknown> | null;
}

/**
 * Kirim push ke semua perangkat pengguna di organisasi ini.
 * Tidak pernah melempar: kegagalan push tidak boleh menggagalkan
 * tindakan utama (pesan masuk, tiket, dsb).
 */
export async function sendPushToUsers(opts: {
  organizationId: string;
  userIds: string[];
  message: PushMessage;
}): Promise<{ sent: number; pruned: number; skipped: boolean }> {
  const userIds = [...new Set(opts.userIds)].filter(Boolean);
  if (userIds.length === 0) return { sent: 0, pruned: 0, skipped: true };
  const account = loadServiceAccount();
  if (!account) {
    if (!warnedNoConfig) {
      warnedNoConfig = true;
      console.warn(
        '[push] FIREBASE_SERVICE_ACCOUNT_JSON/PATH belum diatur — push dilewati ' +
          '(notifikasi in-app tetap dibuat). Isi env untuk mengaktifkan FCM.',
      );
    }
    return { sent: 0, pruned: 0, skipped: true };
  }
  try {
    const devices = await masterPrisma.mobileDeviceToken.findMany({
      where: { userId: { in: userIds }, organizationId: opts.organizationId },
      select: { id: true, fcmToken: true },
    });
    if (devices.length === 0) return { sent: 0, pruned: 0, skipped: true };
    const accessToken = await googleAccessToken(account);
    if (!accessToken) return { sent: 0, pruned: 0, skipped: true };
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.message.data ?? {})) {
      if (v !== null && v !== undefined) data[k] = String(v);
    }
    let sent = 0;
    const pruneIds: string[] = [];
    await Promise.all(
      devices.map(async (device) => {
        try {
          const res = await fetch(
            `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                message: {
                  token: device.fcmToken,
                  notification: {
                    title: opts.message.title,
                    body: opts.message.body ?? '',
                  },
                  data,
                  android: { priority: 'HIGH' },
                },
              }),
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (res.ok) {
            sent++;
            return;
          }
          const text = await res.text().catch(() => '');
          // Token mati (app di-uninstall / token berganti): prune.
          if (
            res.status === 404 ||
            /UNREGISTERED|INVALID_ARGUMENT|registration-token-not-registered/i.test(text)
          ) {
            pruneIds.push(device.id);
          } else {
            console.error('[push] FCM menolak kiriman:', res.status, text.slice(0, 200));
          }
        } catch (e) {
          console.error('[push] kirim FCM gagal:', (e as Error).message);
        }
      }),
    );
    if (pruneIds.length > 0) {
      await masterPrisma.mobileDeviceToken
        .deleteMany({ where: { id: { in: pruneIds } } })
        .catch(() => {});
    }
    return { sent, pruned: pruneIds.length, skipped: false };
  } catch (e) {
    console.error('[push] sendPushToUsers gagal:', (e as Error).message);
    return { sent: 0, pruned: 0, skipped: true };
  }
}
