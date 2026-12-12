// Transisi status percakapan Fase 4: SATU tempat mencatat
// ConversationStatusEvent + resolvedAt + firstResponseAt agar laporan
// jujur. Dipakai PATCH percakapan, balasan agen, otomasi inbox
// (set_status), dan pembukaan kembali oleh pesan masuk.
//
// Aturan:
// - resolvedAt diisi saat transisi KE RESOLVED; dikosongkan saat
//   percakapan dibuka kembali (bukan RESOLVED) agar durasi resolusi
//   lama tidak menempel pada episode baru.
// - Event hanya dicatat bila status benar-benar berubah.
// - Kegagalan pencatatan event tidak menggagalkan operasi utama
//   (pemanggil membungkus try/catch bila perlu), tetapi fungsi ini
//   sendiri tidak menelan error update status.

export interface StatusTransition {
  changed: boolean;
  fromStatus: string | null;
  toStatus: string;
}

export async function recordConversationStatus(
  client: any,
  args: {
    organizationId: string;
    conversationId: string;
    toStatus: string;
    actorId?: string | null;
    source?: string;
    now?: Date;
    /** Data tambahan yang ikut di-update bersama status. */
    extraData?: Record<string, unknown>;
  },
): Promise<StatusTransition | null> {
  const conv = await client.conversation.findFirst({
    where: { id: args.conversationId, organizationId: args.organizationId },
    select: { id: true, status: true },
  });
  if (!conv) return null;
  const now = args.now ?? new Date();
  const changed = conv.status !== args.toStatus;
  const data: Record<string, unknown> = { ...(args.extraData ?? {}) };
  if (changed) {
    data.status = args.toStatus;
    data.resolvedAt = args.toStatus === 'RESOLVED' ? now : null;
  }
  if (Object.keys(data).length > 0) {
    await client.conversation.update({ where: { id: conv.id }, data });
  }
  if (changed && client.conversationStatusEvent) {
    await client.conversationStatusEvent
      .create({
        data: {
          organizationId: args.organizationId,
          conversationId: conv.id,
          fromStatus: conv.status,
          toStatus: args.toStatus,
          actorId: args.actorId ?? null,
          source: args.source ?? 'MANUAL',
          createdAt: now,
        },
      })
      .catch(() => null);
  }
  return { changed, fromStatus: conv.status, toStatus: args.toStatus };
}

/**
 * Catat firstResponseAt bila belum ada (balasan AGENT/WOO pertama).
 * updateMany bersyarat NULL = atomik, balasan berikutnya tidak menimpa.
 */
export async function recordFirstResponse(
  client: any,
  conversationId: string,
  at: Date = new Date(),
): Promise<boolean> {
  if (!client.conversation?.updateMany) return false;
  const res = await client.conversation
    .updateMany({
      where: { id: conversationId, firstResponseAt: null },
      data: { firstResponseAt: at },
    })
    .catch(() => ({ count: 0 }));
  return res.count === 1;
}
