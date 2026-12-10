import { prisma } from '@/lib/db';
import type { ParsedIntent } from './intent';

/**
 * Hierarki agent — Fase 2 alur delegasi berjenjang (2026-12-10).
 *
 * Dua aturan yang ditegakkan di sini:
 *  1. Puncak hierarki (Agent Manager): SEMUA perintah user dari Command
 *     Center masuk ke puncak, lalu turun mengikuti `reportsToId`.
 *  2. Delegasi hanya turun SATU level (atasan → bawahan langsung).
 *     Pemeriksaan bawahan langsung dipakai tool `delegasi_tugas`
 *     (lib/agents/tools.ts) dan delegasi manual Command Center
 *     (`delegateToSubordinate` di scheduler.ts).
 *
 * Catatan tipe: proxy `prisma` diketik PrismaClient legacy dan skema
 * legacy TIDAK punya `Agent.reportsToId` (hanya skema tenant) — jadi
 * `reportsToId` dibaca lewat cast, bukan select bertipe. Di konteks
 * tenant, client yang dipakai proxy adalah client tenant sehingga nilai
 * `reportsToId` ADA di hasil query baris penuh; di konteks legacy
 * nilainya undefined → diperlakukan sebagai null (fail-closed: tanpa
 * data hierarki, tidak ada yang dianggap bawahan siapa pun).
 */

export interface HierarchyAgentRow {
  id: string;
  name: string;
  role: string;
  /** id atasan langsung; null = root (tanpa atasan). */
  reportsToId: string | null;
  isEnabled: boolean;
  createdAt: Date;
  /** JSON string daftar tool agent (kolom Agent.tools). */
  tools: string;
}

export type TopAgentRule = 'aria' | 'manager-root' | 'oldest-root' | null;

export const TOP_AGENT_RULE_LABEL: Record<Exclude<TopAgentRule, null>, string> = {
  aria: 'Aria aktif (default Agent Manager)',
  'manager-root': 'root aktif dengan role mengandung Manager/CEO',
  'oldest-root': 'root aktif terlama (tidak ada role Manager/CEO)',
};

/**
 * Aturan puncak hierarki (Agent Manager), sesuai urutan:
 *  1. Agent bernama "Aria" yang aktif — default Agent Manager.
 *     Nama ini dipilih BUKAN karena posisinya di pohon: bila Aria
 *     diberi atasan lewat UI pun aturan ini tetap memilihnya (temuan
 *     Fase 2 — butuh keputusan user bila itu terjadi). Fase 5
 *     mengubah role Aria menjadi "Agent Manager", tetapi aturan ini
 *     tetap berbasis NAMA — pemetaan peran tidak mengubah puncak.
 *  2. Bila tidak ada Aria aktif: root aktif (reportsToId null) yang
 *     role-nya mengandung "Manager" atau "CEO", terlama dulu.
 *     Fase 5: "Agent Manager" dan "Operational Manager" cocok;
 *     "Kepala Divisi …" tidak cocok — sama seperti "Manajer IT"
 *     sebelumnya — jadi tidak ada perubahan perilaku.
 *  3. Bila tidak ada: root aktif terlama.
 *  4. Bila tidak ada root aktif sama sekali (semua agent punya atasan
 *     atau tidak ada agent aktif): null → pemanggil memakai fallback
 *     perilaku lama (parseCommand berdasarkan nama) dan mencatatnya.
 */
export function pickTopAgent(candidates: HierarchyAgentRow[]): {
  agent: HierarchyAgentRow | null;
  rule: TopAgentRule;
} {
  const enabled = candidates.filter((a) => a.isEnabled);
  if (enabled.length === 0) return { agent: null, rule: null };
  const aria = enabled.find((a) => a.name.trim().toLowerCase() === 'aria');
  if (aria) return { agent: aria, rule: 'aria' };
  const roots = enabled
    .filter((a) => !a.reportsToId)
    .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
  const managerRoot = roots.find((a) => /manager|ceo/i.test(a.role));
  if (managerRoot) return { agent: managerRoot, rule: 'manager-root' };
  if (roots.length > 0) return { agent: roots[0], rule: 'oldest-root' };
  return { agent: null, rule: null };
}

/** Baris agent kantor ini sebagai HierarchyAgentRow (baris penuh + cast reportsToId). */
async function loadHierarchyAgents(organizationId: string): Promise<HierarchyAgentRow[]> {
  const rows = await prisma.agent.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    role: a.role,
    isEnabled: a.isEnabled,
    createdAt: a.createdAt,
    tools: a.tools,
    reportsToId: (a as unknown as { reportsToId?: string | null }).reportsToId ?? null,
  }));
}

/** Puncak hierarki kantor ini (null bila tidak ada yang memenuhi aturan). */
export async function resolveTopAgent(
  organizationId: string,
): Promise<{ agent: HierarchyAgentRow | null; rule: TopAgentRule }> {
  const agents = await loadHierarchyAgents(organizationId);
  return pickTopAgent(agents);
}

/** Bawahan langsung seorang agent (reportsToId == agentId), aktif saja. */
export async function getDirectReports(
  organizationId: string,
  agentId: string,
): Promise<HierarchyAgentRow[]> {
  const agents = await loadHierarchyAgents(organizationId);
  return agents.filter((a) => a.isEnabled && a.reportsToId === agentId);
}

export interface CommandTarget {
  /** Agent tujuan perintah. null hanya bila fallback lama pun tidak menemukan nama. */
  agent: HierarchyAgentRow | null;
  /** true bila perintah diarahkan ke puncak (bukan ke agent yang disebut intent). */
  routedToTop: boolean;
  /** Aturan puncak yang dipakai (null bila fallback perilaku lama). */
  topRule: TopAgentRule;
  /** Nama agent yang disebut perintah (null bila tidak ada) — untuk balasan jujur. */
  namedAgent: string | null;
}

/**
 * Bila puncak memegang tool topik perintah, kembalikan toolKey apa adanya;
 * bila tidak (mis. rekap_keuangan milik Dian, status_sistem milik Citra),
 * kembalikan null supaya scheduler merencanakan lewat AI (planWithAI
 * memilih delegasi_tugas ke pemilik tool). Bila AI nonaktif, tugas gagal
 * dengan jujur, bukan FAILED permanen karena "tidak diizinkan memakai tool".
 */
export function adjustToolKeyForTop(agentToolsJson: string, toolKey: string | null): string | null {
  if (!toolKey) return null;
  let allowed: string[] = [];
  try {
    const parsed: unknown = JSON.parse(agentToolsJson || '[]');
    if (Array.isArray(parsed)) allowed = parsed.filter((t) => typeof t === 'string');
  } catch {
    allowed = [];
  }
  return allowed.includes(toolKey) ? toolKey : null;
}

/**
 * Tentukan agent tujuan sebuah perintah Command Center.
 * - Bila ada puncak hierarki → perintah SELALU ke puncak, walau perintah
 *   menyebut nama agent lain (keputusan user: perintah selalu ke puncak).
 * - Bila tidak ada puncak → fallback perilaku lama: agent dari
 *   parseCommand (nama yang disebut, atau default per topik).
 */
export async function resolveCommandTargetAgent(
  organizationId: string,
  intent: ParsedIntent,
): Promise<CommandTarget> {
  const namedAgent = intent.namedAgent ?? null;
  const { agent: top, rule } = await resolveTopAgent(organizationId);
  if (top) {
    return { agent: top, routedToTop: true, topRule: rule, namedAgent };
  }
  const agents = await loadHierarchyAgents(organizationId);
  const named =
    agents.find((a) => a.name.toLowerCase() === intent.agentName.toLowerCase()) ?? null;
  return { agent: named, routedToTop: false, topRule: null, namedAgent };
}
