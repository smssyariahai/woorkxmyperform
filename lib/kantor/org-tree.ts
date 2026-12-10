/**
 * Helper struktur organisasi — Fase 2 mode Struktur /kantor/agents.
 *
 * buildOrgTree() mengubah array datar agent menjadi pohon:
 * - reportsToId null            → root; tiap root tampil sebagai pohon
 *   sendiri di baris atas chart.
 * - reportsToId menunjuk id yang tidak ada di daftar → orphan, masuk
 *   keranjang "Tanpa atasan". Di DB normalnya tidak terjadi (FK
 *   ON DELETE SET NULL), tapi data API bisa saja terfilter / rusak.
 * - Siklus (A→B→A)             → diputus aman: satu simpul siklus
 *   diangkat jadi root dan siklusnya dicatat di `cycles`. Server sudah
 *   mencegah siklus (validateReportsToId), tapi helper ini defensif:
 *   TIDAK pernah crash / infinite loop apa pun inputnya.
 * - Agent nonaktif             → `inInactiveBranch` true untuk dirinya
 *   dan seluruh subtree di bawahnya; chart meredupkan + memberi badge.
 *
 * Murni fungsi — tanpa DB, tanpa React — supaya bisa diuji headless
 * (scripts/verify-org-tree.ts).
 */

export interface OrgTreeAgentInput {
  id: string;
  name: string;
  role: string;
  avatarColor: string | null;
  isEnabled: boolean;
  reportsToId?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  /** Agent bawaan (tidak bisa dihapus) — dipakai menu aksi node (Fase 3). */
  isBuiltin?: boolean;
}

export interface OrgTreeNode<T extends OrgTreeAgentInput = OrgTreeAgentInput> {
  agent: T;
  children: Array<OrgTreeNode<T>>;
  /** Kedalaman dari root (root = 0). */
  depth: number;
  /** true bila node ini sendiri nonaktif, atau salah satu atasannya nonaktif. */
  inInactiveBranch: boolean;
}

export interface OrgTreeResult<T extends OrgTreeAgentInput = OrgTreeAgentInput> {
  /** Satu pohon per root (reportsToId null, termasuk simpul pemutus siklus). */
  roots: Array<OrgTreeNode<T>>;
  /** reportsToId menunjuk id yang tidak ada di daftar → keranjang "Tanpa atasan". */
  orphans: Array<OrgTreeNode<T>>;
  /** Tiap entri = id-id yang membentuk satu siklus (sudah diputus aman). */
  cycles: string[][];
}

export function buildOrgTree<T extends OrgTreeAgentInput>(
  agents: readonly T[]
): OrgTreeResult<T> {
  const nodes = new Map<string, OrgTreeNode<T>>();
  for (const a of agents) {
    // Id duplikat (tidak boleh terjadi): pakai kemunculan pertama.
    if (!nodes.has(a.id)) {
      nodes.set(a.id, { agent: a, children: [], depth: 0, inInactiveBranch: false });
    }
  }

  const roots: Array<OrgTreeNode<T>> = [];
  const orphans: Array<OrgTreeNode<T>> = [];
  // Penunjuk parent per id (null = root / orphan) — dipakai deteksi siklus.
  const parent = new Map<string, string | null>();

  for (const node of nodes.values()) {
    const to = node.agent.reportsToId ?? null;
    if (to === null || to === node.agent.id) {
      // null = root; menunjuk diri sendiri = data rusak → perlakukan sebagai root.
      parent.set(node.agent.id, null);
      roots.push(node);
      continue;
    }
    const manager = nodes.get(to);
    if (!manager) {
      parent.set(node.agent.id, null);
      orphans.push(node);
      continue;
    }
    parent.set(node.agent.id, to);
    manager.children.push(node);
  }

  // --- Deteksi + pemutusan siklus (defensif) ---
  // Tiap sapuan menemukan paling banyak satu siklus dan memutusnya dengan
  // mengangkat satu simpulnya jadi root; jumlah sapuan dibatasi jumlah
  // simpul, jadi loop ini selalu berakhir.
  const cycles: string[][] = [];
  for (let sweep = 0; sweep <= nodes.size; sweep++) {
    let found: string[] | null = null;
    for (const node of nodes.values()) {
      const path: string[] = [];
      const seenInPath = new Set<string>();
      let cur: string | null = node.agent.id;
      while (cur !== null) {
        if (seenInPath.has(cur)) {
          // Siklus = simpul dari kemunculan pertama cur sampai ujung path.
          found = path.slice(path.indexOf(cur));
          break;
        }
        seenInPath.add(cur);
        path.push(cur);
        cur = parent.get(cur) ?? null;
      }
      if (found) break;
    }
    if (!found) break;
    // Angkat simpul pertama siklus (deterministik, urutan input) jadi root.
    const breakId = found[0];
    const breakNode = nodes.get(breakId);
    if (!breakNode) break;
    const oldParentId = parent.get(breakId);
    if (oldParentId) {
      const oldParent = nodes.get(oldParentId);
      if (oldParent) {
        oldParent.children = oldParent.children.filter((c) => c.agent.id !== breakId);
      }
    }
    parent.set(breakId, null);
    roots.push(breakNode);
    cycles.push(found);
  }

  // --- Depth + penanda subtree nonaktif (iteratif, sekali jalan) ---
  const stack: Array<{
    node: OrgTreeNode<T>;
    depth: number;
    ancestorDisabled: boolean;
  }> = [...roots, ...orphans].map((n) => ({
    node: n,
    depth: 0,
    ancestorDisabled: false,
  }));
  while (stack.length > 0) {
    const { node, depth, ancestorDisabled } = stack.pop()!;
    node.depth = depth;
    node.inInactiveBranch = ancestorDisabled || !node.agent.isEnabled;
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push({
        node: node.children[i],
        depth: depth + 1,
        ancestorDisabled: node.inInactiveBranch,
      });
    }
  }

  return { roots, orphans, cycles };
}

/**
 * Himpunan id semua keturunan seorang agent (Fase 3) — validasi siklus di
 * client, SEBELUM PATCH dikirim: dropdown atasan + drop target drag tidak
 * boleh menawarkan keturunan sendiri (server tetap penegak terakhir via
 * validateReportsToId). Mengembalikan himpunan kosong bila agent tidak
 * ditemukan / tidak punya bawahan. Dirinya sendiri TIDAK termasuk.
 */
export function descendantIds<T extends OrgTreeAgentInput>(
  agents: readonly T[],
  agentId: string
): ReadonlySet<string> {
  const { roots, orphans } = buildOrgTree(agents);
  const out = new Set<string>();
  const find = (nodes: Array<OrgTreeNode<T>>): OrgTreeNode<T> | null => {
    for (const n of nodes) {
      if (n.agent.id === agentId) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  };
  const start = find(roots) ?? find(orphans);
  if (!start) return out;
  const stack = [...start.children];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (out.has(cur.agent.id)) continue;
    out.add(cur.agent.id);
    stack.push(...cur.children);
  }
  return out;
}
