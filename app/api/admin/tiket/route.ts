import { prisma } from '@/lib/db';
import { requirePlatformPermission } from '@/lib/auth-helpers';
import { apiOk, apiErr } from '@/lib/utils';
import {
  hydrateTickets,
  mapTicket,
  ticketInclude,
  TICKET_STATUSES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
} from '@/lib/tiket/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/tiket — semua tiket semua kantor (Administrator Pusat).
 * Filter: organizationId, status, kategori, prioritas, pencarian.
 * Mengembalikan juga daftar kantor untuk dropdown filter halaman.
 */
export async function GET(req: Request) {
  try {
    await requirePlatformPermission('PLATFORM_TICKETS_VIEW', req);
    const url = new URL(req.url);
    const organizationId = url.searchParams.get('organizationId') || undefined;
    const status = url.searchParams.get('status') || undefined;
    const category = url.searchParams.get('category') || undefined;
    const priority = url.searchParams.get('priority') || undefined;
    const q = (url.searchParams.get('q') || '').trim();
    const limitRaw = Number(url.searchParams.get('limit') || 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
    const where: Record<string, unknown> = {};
    if (organizationId) where.organizationId = organizationId;
    if (status && (TICKET_STATUSES as readonly string[]).includes(status)) where.status = status;
    if (category && (TICKET_CATEGORIES as readonly string[]).includes(category)) where.category = category;
    if (priority && (TICKET_PRIORITIES as readonly string[]).includes(priority)) where.priority = priority;
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }
    const [rows, organizations, total, terbuka, mendesak, selesai] = await Promise.all([
      hydrateTickets(
        await prisma.ticket.findMany({
          where: where as never,
          orderBy: { createdAt: 'desc' },
          take: limit,
          include: ticketInclude,
        })
      ),
      prisma.organization.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      // Ringkasan global (tidak ikut filter halaman) untuk kartu statistik.
      prisma.ticket.count(),
      prisma.ticket.count({ where: { status: { in: ['TERBUKA', 'DIPROSES', 'MENUNGGU_BALASAN'] } } }),
      prisma.ticket.count({
        where: { priority: 'mendesak', status: { notIn: ['SELESAI', 'DITUTUP'] } },
      }),
      prisma.ticket.count({ where: { status: { in: ['SELESAI', 'DITUTUP'] } } }),
    ]);
    return apiOk({
      tickets: rows.map((r) => mapTicket(r as never)),
      organizations,
      summary: { total, terbuka, mendesak, selesai },
    });
  } catch (e: unknown) {
    if (e instanceof Response) return e;
    return apiErr('Gagal memuat tiket.', 500);
  }
}
