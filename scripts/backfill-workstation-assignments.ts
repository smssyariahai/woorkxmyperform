// Backfill assignment workstation untuk semua agent aktif (Fase 1
// rutinitas harian): tiap agent mendapat deskId dari `deskForSeat`
// (createLayout, urut nama — SAMA dengan seat di snapshot kantor).
//
// Dijalankan sekali setelah migrasi 20261202090000_workstation_assignments:
//   npx tsx scripts/backfill-workstation-assignments.ts
// Idempotent (upsert per agentId): jalankan ulang aman — agent yang sudah
// punya assignment HANYA di-update bila deskId-nya berubah (mis. divisi
// pindah); assignment manual lewat PUT /api/kantor/workstations yang
// deskId-nya masih cocok dengan layout TIDAK berubah.
//
// Bila dua agent jatuh ke deskId yang sama (wrap-around L1 / klaster penuh),
// agent pertama menang; sisanya dicatat sebagai WARNING dan dilewati —
// script TIDAK gagal total.
import { masterPrisma } from '../lib/tenant/master';
import { getTenantClientForCode } from '../lib/tenant/resolver';
import { createLayout, type LayoutAgent } from '../components/kantor/scene/office3d-layout';

/** Lantai + nama ruangan dari deskId layout. */
function deskLocation(deskId: string): { floor: number; room: string } {
  if (deskId.startsWith('tech:')) {
    const name = deskId.split(':')[1] ?? '';
    return { floor: 2, room: name || 'Tech Cluster' };
  }
  if (deskId.startsWith('exec:')) {
    const key = deskId.split(':')[1] ?? '';
    const room =
      key === 'ceo'
        ? 'CEO Office'
        : key === 'strategy'
          ? 'Strategy & PM'
          : key === 'legal'
            ? 'Legal'
            : 'AI Command Center';
    return { floor: 3, room };
  }
  return { floor: 1, room: 'Workspace' };
}

async function main(): Promise<void> {
  const tenants = await masterPrisma.tenant.findMany({
    where: { tenantStatus: 'ACTIVE' },
    select: { tenantCode: true, companyName: true },
    orderBy: { companyName: 'asc' },
  });
  if (tenants.length === 0) {
    console.log('[backfill-workstations] tidak ada tenant ACTIVE — lewati');
    await masterPrisma.$disconnect();
    process.exit(0);
  }
  let totalAgents = 0;
  let totalAssigned = 0;
  let totalWarnings = 0;
  for (const t of tenants) {
    const client = await getTenantClientForCode(t.tenantCode);
    const agents = await client.agent.findMany({
      where: { isEnabled: true },
      orderBy: { name: 'asc' },
      include: { department: { select: { id: true, name: true, floor: true, zone: true } } },
    });
    // Station minimal untuk createLayout: seat (urut nama) + divisi.
    const stations: LayoutAgent[] = agents.map((a, i) => ({
      seat: i + 1,
      department: a.department
        ? { name: a.department.name, floor: a.department.floor, zone: a.department.zone }
        : null,
    }));
    const layout = createLayout(stations);
    const claimed = new Set<string>();
    let assigned = 0;
    let warnings = 0;
    for (let idx = 0; idx < agents.length; idx++) {
      const agent = agents[idx];
      totalAgents++;
      const seat = idx + 1;
      const entry = layout.deskForSeat.get(seat);
      if (!entry) {
        console.log(`[backfill-workstations] ${t.tenantCode} ${agent.name}: WARNING — tidak ada desk untuk seat ${seat}, dilewati`);
        warnings++;
        continue;
      }
      const deskId = entry.deskId;
      if (claimed.has(deskId)) {
        console.log(`[backfill-workstations] ${t.tenantCode} ${agent.name}: WARNING — desk ${deskId} sudah ditempati agent lain (konflik), dilewati`);
        warnings++;
        continue;
      }
      const { floor, room } = deskLocation(deskId);
      try {
        await client.agentWorkstationAssignment.upsert({
          where: { agentId: agent.id },
          update: {
            workstationId: deskId,
            floor,
            room,
            departmentId: agent.departmentId ?? null,
            building: 'office',
          },
          create: {
            organizationId: agent.organizationId,
            agentId: agent.id,
            departmentId: agent.departmentId ?? null,
            building: 'office',
            floor,
            room,
            workstationId: deskId,
          },
        });
        claimed.add(deskId);
        assigned++;
      } catch (e: any) {
        // P2002: workstation sudah ditempati agent lain di DB (mis. sisa
        // run sebelumnya / assignment manual) — catat, lanjut.
        console.log(`[backfill-workstations] ${t.tenantCode} ${agent.name}: WARNING — gagal upsert desk ${deskId} (${String(e?.code ?? e?.message ?? e).slice(0, 120)}), dilewati`);
        warnings++;
      }
    }
    totalAssigned += assigned;
    totalWarnings += warnings;
    console.log(`[backfill-workstations] ${t.tenantCode} (${t.companyName}): agent=${agents.length}, assignment=${assigned}, warning=${warnings}`);
  }
  console.log(`[backfill-workstations] selesai: agent=${totalAgents}, assignment=${totalAssigned}, warning=${totalWarnings}`);
  await masterPrisma.$disconnect();
  process.exit(0);
}

main().catch(async (e) => {
  console.error('[backfill-workstations] GAGAL:', e?.message ?? e);
  try {
    await masterPrisma.$disconnect();
  } catch {
    /* abaikan */
  }
  process.exit(1);
});
