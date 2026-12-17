// Follow-up lengkap — Fase 1 CRM milestone C (2026-12-11).
//
// Status: PENDING -> DONE (selesai) / CANCELLED (batal); jadwal-ulang
// mengembalikan ke PENDING dengan scheduledAt baru + remindedAt
// dikosongkan (pengingat boleh berbunyi lagi untuk jadwal baru).
// Customer.nextFollowUp selalu = scheduledAt PENDING terdekat (atau
// NULL bila tidak ada) — dibersihkan/diperbarui di setiap transisi,
// bukan hanya diisi saat buat (cacat lama).
//
// Pengingat jatuh tempo: processDueFollowUpReminders dipanggil cron
// yang SUDAH berjalan (scripts/calendar-reminders.ts, tiap 5 menit,
// pola Notification yang sama dengan pengingat kalender) — bukan cron
// liar baru. Anti-dobel: klaim atomik updateMany(remindedAt NULL ->
// now) sebelum Notification dibuat; hanya pemenang klaim yang
// mengirim, jalan dua kali bersamaan pun satu notifikasi.

import { notify } from '../notify';

export const FOLLOWUP_STATUSES = ['PENDING', 'DONE', 'CANCELLED'] as const;
export type FollowUpStatus = (typeof FOLLOWUP_STATUSES)[number];

export interface FollowUpRow {
  id: string;
  organizationId: string;
  customerId: string;
  assignedToId: string | null;
  scheduledAt: Date;
  status: string;
  notes: string | null;
  remindedAt: Date | null;
  completedAt: Date | null;
}

export interface FollowUpClient {
  followUp: {
    findFirst(args: {
      where: { id: string; organizationId: string };
    }): Promise<FollowUpRow | null>;
    findMany(args: {
      where: Record<string, unknown>;
      include?: { customer: { select: { id: true; name: true; ownerId: true } } };
      orderBy: { scheduledAt: 'asc' };
      take: number;
    }): Promise<Array<FollowUpRow & { customer?: { id: string; name: string; ownerId: string | null } }>>;
    update(args: {
      where: { id: string };
      data: Record<string, unknown>;
    }): Promise<FollowUpRow>;
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
  customer: {
    update(args: {
      where: { id: string };
      data: { nextFollowUp: Date | null };
      select: { id: true };
    }): Promise<{ id: string }>;
  };
  notification: {
    create(args: {
      data: { organizationId: string; userId: string; type: string; title: string; body: string };
      select: { id: true };
    }): Promise<{ id: string }>;
  };
}

/** nextFollowUp pelanggan = PENDING terdekat, atau NULL. */
export async function refreshCustomerNextFollowUp(
  client: FollowUpClient,
  customerId: string,
): Promise<Date | null> {
  const pending = await client.followUp.findMany({
    where: { customerId, status: 'PENDING' },
    orderBy: { scheduledAt: 'asc' },
    take: 1,
  });
  const next = pending[0]?.scheduledAt ?? null;
  await client.customer.update({ where: { id: customerId }, data: { nextFollowUp: next }, select: { id: true } });
  return next;
}

export type FollowUpAction = 'complete' | 'cancel' | 'reschedule';

export interface FollowUpActionResult {
  followUp: FollowUpRow;
  nextFollowUp: Date | null;
}

/**
 * Transisi follow-up. Mengembalikan null bila tidak ditemukan di kantor
 * ini; melempar Error berpesan Indonesia bila transisi tidak sah
 * (selesai/batal dari status akhir) atau jadwal-ulang tanpa tanggal.
 */
export async function applyFollowUpAction(
  client: FollowUpClient,
  args: {
    organizationId: string;
    followUpId: string;
    action: FollowUpAction;
    scheduledAt?: Date | null;
    notes?: string | null;
    now?: Date;
  },
): Promise<FollowUpActionResult | null> {
  const existing = await client.followUp.findFirst({
    where: { id: args.followUpId, organizationId: args.organizationId },
  });
  if (!existing) return null;
  const now = args.now ?? new Date();
  let data: Record<string, unknown>;
  if (args.action === 'complete' || args.action === 'cancel') {
    if (existing.status !== 'PENDING') {
      throw new Error(
        existing.status === 'DONE'
          ? 'Follow up ini sudah selesai.'
          : 'Follow up ini sudah dibatalkan.',
      );
    }
    data =
      args.action === 'complete'
        ? { status: 'DONE', completedAt: now }
        : { status: 'CANCELLED', completedAt: null };
  } else {
    if (!args.scheduledAt || Number.isNaN(args.scheduledAt.getTime())) {
      throw new Error('Jadwal baru wajib diisi untuk jadwal ulang.');
    }
    data = {
      status: 'PENDING',
      scheduledAt: args.scheduledAt,
      remindedAt: null,
      completedAt: null,
    };
  }
  if (args.notes !== undefined) data.notes = args.notes;
  const followUp = await client.followUp.update({ where: { id: existing.id }, data });
  const nextFollowUp = await refreshCustomerNextFollowUp(client, existing.customerId);
  return { followUp, nextFollowUp };
}

/**
 * Kirim pengingat untuk follow-up PENDING yang jatuh tempo dan belum
 * pernah diingatkan. Penerima = assignedToId, fallback pemilik
 * pelanggan; tanpa penerima, klaim tetap dicatat (tidak diulang).
 * `excludeOrgIds` untuk pass legacy cron (org bermigrasi diproses
 * pass tenant-nya, pola calendar-reminders).
 */
export async function processDueFollowUpReminders(
  client: FollowUpClient,
  now: Date,
  opts?: { excludeOrgIds?: Set<string>; take?: number },
): Promise<{ due: number; sent: number; claimed: number }> {
  const rows = await client.followUp.findMany({
    where: { status: 'PENDING', remindedAt: null, scheduledAt: { lte: now } },
    include: { customer: { select: { id: true, name: true, ownerId: true } } },
    orderBy: { scheduledAt: 'asc' },
    take: opts?.take ?? 200,
  });
  const due = opts?.excludeOrgIds
    ? rows.filter((r) => !opts.excludeOrgIds!.has(r.organizationId))
    : rows;
  let sent = 0;
  let claimed = 0;
  for (const row of due) {
    // Klaim atomik: hanya satu proses yang menang mengubah
    // remindedAt NULL -> now untuk baris ini.
    const claim = await client.followUp.updateMany({
      where: { id: row.id, status: 'PENDING', remindedAt: null },
      data: { remindedAt: now },
    });
    if (claim.count !== 1) continue;
    claimed += 1;
    const userId = row.assignedToId ?? row.customer?.ownerId ?? null;
    if (!userId) continue;
    await notify({
      organizationId: row.organizationId,
      userIds: [userId],
      type: 'FOLLOWUP_DUE',
      title: 'Follow up jatuh tempo',
      body: `${row.customer?.name ?? 'Pelanggan'} — terjadwal ${row.scheduledAt.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB${row.notes ? `. ${row.notes}` : ''}`,
      data: { type: 'followup', followUpId: row.id },
      client,
    });
    sent += 1;
  }
  return { due: due.length, sent, claimed };
}
