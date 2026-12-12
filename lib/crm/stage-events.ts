// Riwayat perubahan stage CRM (Fase 4) — satu tempat mencatat
// CrmStageEvent agar laporan konversi jujur. Kegagalan pencatatan
// tidak menggagalkan operasi utama (best-effort, pola audit).

export async function recordStageEvent(
  client: any,
  args: {
    organizationId: string;
    customerId: string;
    entityType: 'LEAD' | 'CUSTOMER' | 'DEAL';
    entityId?: string | null;
    fromStage?: string | null;
    toStage: string;
    actorId?: string | null;
    source?: string;
    now?: Date;
  },
): Promise<boolean> {
  if (!client.crmStageEvent || !args.toStage) return false;
  if (args.fromStage && args.fromStage === args.toStage) return false;
  const row = await client.crmStageEvent
    .create({
      data: {
        organizationId: args.organizationId,
        customerId: args.customerId,
        entityType: args.entityType,
        entityId: args.entityId ?? null,
        fromStage: args.fromStage ?? null,
        toStage: args.toStage,
        actorId: args.actorId ?? null,
        source: args.source ?? 'MANUAL',
        ...(args.now ? { createdAt: args.now } : {}),
      },
    })
    .catch(() => null);
  return !!row;
}
