/**
 * Helper notifikasi terpusat (Fase 0 aplikasi native, 2026-12-17):
 * satu pintu membuat baris Notification (dengan kolom data/deep-link)
 * + mengirim push FCM ke perangkat penerima.
 *
 * Situs pemicu lama (±15 notification.create tersebar) dimigrasi
 * bertahap; fase ini pemicu inbox masuk + jalur mudah memakai helper
 * ini, sisanya dicatat di laporan Fase 0. Notifikasi lama tanpa data
 * tetap tampil seperti biasa di web.
 *
 * Client: default proxy `prisma` (mengikuti tenant context pemanggil).
 * Pemanggil tanpa konteks request (webhook/bot) wajib mengoper client
 * tenant/legacy yang benar secara eksplisit.
 */
import { prisma } from '@/lib/db';
import { sendPushToUsers } from '@/lib/push/fcm';

export interface NotifyInput {
  organizationId: string;
  userIds: string[];
  type: string;
  title: string;
  body?: string | null;
  /** Payload deep-link, mis. {type:'inbox', conversationId}. */
  data?: Record<string, unknown> | null;
  /** Client Prisma tenant/legacy eksplisit; default proxy konteks. */
  client?: any;
  /** false = hanya in-app, tanpa push. Default true. */
  push?: boolean;
}

export async function notify(input: NotifyInput): Promise<{ created: number }> {
  const userIds = [...new Set(input.userIds)].filter(Boolean);
  if (userIds.length === 0) return { created: 0 };
  const client = input.client ?? prisma;
  await client.notification.createMany({
    data: userIds.map((userId) => ({
      organizationId: input.organizationId,
      userId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      data: input.data ?? undefined,
    })),
  });
  if (input.push !== false) {
    // Push tidak boleh menggagalkan tindakan utama.
    await sendPushToUsers({
      organizationId: input.organizationId,
      userIds,
      message: { title: input.title, body: input.body, data: input.data },
    }).catch(() => {});
  }
  return { created: userIds.length };
}
