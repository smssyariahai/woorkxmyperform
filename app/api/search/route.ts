import { prisma } from '@/lib/db';
import { hasPermission, requireAuth } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/search?q= — pencarian global.
 * Fase 1 CRM milestone C: hasil DISARING per izin (sebelumnya hanya
 * requireAuth — user tanpa izin CRM/Inbox bisa menemukan nama/telepon
 * pelanggan dan percakapan). Pelanggan hanya untuk CRM_VIEW, percakapan
 * hanya INBOX_VIEW; gerbang modul paket "chat" tetap berlaku lewat
 * hasPermission. Perilaku user berizin tidak berubah.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireAuth();
    const q = new URL(req.url).searchParams.get('q')?.trim() ?? '';
    if (q.length < 2) return apiOk({ customers: [], conversations: [] });

    const [canCrm, canInbox] = await Promise.all([
      hasPermission(ctx, 'CRM_VIEW'),
      hasPermission(ctx, 'INBOX_VIEW'),
    ]);

    const [customers, conversations] = await Promise.all([
      canCrm
        ? prisma.customer.findMany({
            where: {
              organizationId: ctx.organizationId,
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: { id: true, name: true, phone: true },
            take: 5,
          })
        : Promise.resolve([]),
      canInbox
        ? prisma.conversation.findMany({
            where: {
              organizationId: ctx.organizationId,
              customer: {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { phone: { contains: q } },
                ],
              },
            },
            include: {
              customer: { select: { name: true } },
              messages: { orderBy: { createdAt: 'desc' }, take: 1 },
            },
            take: 5,
          })
        : Promise.resolve([]),
    ]);

    return apiOk({
      // Identitas Meta (meta:<id>) bukan nomor telepon — jangan tampilkan.
      customers: customers.map((c) => ({
        ...c,
        phone: c.phone && /^meta:/i.test(c.phone) ? null : c.phone,
      })),
      conversations: conversations.map((c) => ({
        id: c.id,
        customerName: c.customer.name,
        preview: c.messages[0]?.body.slice(0, 60) ?? '',
      })),
    });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return apiErr('Pencarian gagal.', 500);
  }
}
