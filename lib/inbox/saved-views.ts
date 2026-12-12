// SavedView bersama Fase 2 Inbox (2026-12-11): tampilan/filter
// tersimpan pribadi per user. Satu tabel untuk Inbox dan CRM
// (CRM diaktifkan Fase 2 CRM) — module membedakan permukaan, definition JSON
// divalidasi ketat per module di server (bukan JSON bebas klien).
//
// Isolasi: SEMUA query wajib organizationId + ownerId; view user/kantor
// lain terlihat sebagai tidak ada (404), bukan bocor keberadaannya.
import { isConversationPriority, isConversationStatus } from './conversation-meta';
import { validateCrmViewDefinition } from '../crm/customer-list';

export const SAVED_VIEW_MODULES = ['INBOX', 'CRM'] as const;
export type SavedViewModule = (typeof SAVED_VIEW_MODULES)[number];

export const INBOX_CHANNELS = ['WHATSAPP', 'FACEBOOK', 'INSTAGRAM', 'WEBSITE'] as const;
export const INBOX_LIST_FILTERS = [
  'all',
  'unread',
  'new',
  'in_progress',
  'resolved',
  'snoozed',
] as const;

export interface InboxViewDefinition {
  filter?: string;
  status?: string;
  channel?: string;
  priority?: string;
  tagId?: string;
  /** userId agen | 'woo' | 'team' */
  assignee?: string;
  q?: string;
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Validasi definisi view Inbox: hanya kunci dikenal, nilai enum sah,
 * string dibatasi. Kunci kosong dibuang. Null bila tidak valid.
 */
export function validateInboxViewDefinition(input: unknown): InboxViewDefinition | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const allowed = new Set(['filter', 'status', 'channel', 'priority', 'tagId', 'assignee', 'q']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return null;
  }
  const out: InboxViewDefinition = {};
  const str = (key: string): string | null | undefined => {
    const v = raw[key];
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string') return null;
    return v.trim();
  };
  const filter = str('filter');
  if (filter === null || (filter && !(INBOX_LIST_FILTERS as readonly string[]).includes(filter))) {
    return null;
  }
  if (filter && filter !== 'all') out.filter = filter;

  const status = str('status');
  if (status === null || (status && !isConversationStatus(status))) return null;
  if (status) out.status = status;

  const channel = str('channel');
  if (channel === null || (channel && !(INBOX_CHANNELS as readonly string[]).includes(channel))) {
    return null;
  }
  if (channel) out.channel = channel;

  const priority = str('priority');
  if (priority === null || (priority && !isConversationPriority(priority))) return null;
  if (priority) out.priority = priority;

  const tagId = str('tagId');
  if (tagId === null || (tagId && !ID_RE.test(tagId))) return null;
  if (tagId) out.tagId = tagId;

  const assignee = str('assignee');
  if (
    assignee === null ||
    (assignee && assignee !== 'woo' && assignee !== 'team' && !ID_RE.test(assignee))
  ) {
    return null;
  }
  if (assignee) out.assignee = assignee;

  const q = str('q');
  if (q === null || (q && q.length > 100)) return null;
  if (q) out.q = q;

  return out;
}

/**
 * Validasi definisi per module. INBOX: filter percakapan di atas.
 * CRM (diaktifkan Fase 2 CRM): filter+sort+group pelanggan,
 * divalidasi lib/crm/customer-list.ts. Module lain = null.
 */
export function validateViewDefinition(
  module: string,
  input: unknown,
): Record<string, unknown> | null {
  if (module === 'INBOX') {
    const def = validateInboxViewDefinition(input);
    return def ? { ...def } : null;
  }
  if (module === 'CRM') {
    return validateCrmViewDefinition(input);
  }
  return null;
}

/** Satu view milik sendiri (untuk cek izin per-module di route). */
export async function getSavedView(
  client: SavedViewClient,
  organizationId: string,
  ownerId: string,
  id: string,
) {
  const row = await client.savedView.findFirst({
    where: { id, organizationId, ownerId },
  });
  return row ? toSavedViewDto(row) : null;
}

export function validateViewName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 60) return null;
  return clean;
}

export interface SavedViewRow {
  id: string;
  module: string;
  name: string;
  definition: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface SavedViewClient {
  savedView: {
    findMany(args: any): Promise<SavedViewRow[]>;
    findFirst(args: any): Promise<SavedViewRow | null>;
    create(args: any): Promise<SavedViewRow>;
    update(args: any): Promise<SavedViewRow>;
    delete(args: any): Promise<SavedViewRow>;
  };
}

export function toSavedViewDto(row: SavedViewRow) {
  return {
    id: row.id,
    module: row.module,
    name: row.name,
    definition:
      row.definition && typeof row.definition === 'object' ? row.definition : {},
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listSavedViews(
  client: SavedViewClient,
  organizationId: string,
  ownerId: string,
  module: string,
) {
  const rows = await client.savedView.findMany({
    where: { organizationId, ownerId, module },
    orderBy: { name: 'asc' },
  });
  return rows.map(toSavedViewDto);
}

export type SavedViewResult =
  | { ok: true; view: ReturnType<typeof toSavedViewDto> }
  | { ok: false; error: 'NOT_FOUND' | 'DUPLICATE_NAME' | 'INVALID' };

function isUniqueViolation(e: any): boolean {
  return e?.code === 'P2002';
}

export async function createSavedView(
  client: SavedViewClient,
  args: {
    organizationId: string;
    ownerId: string;
    module: string;
    name: unknown;
    definition: unknown;
  },
): Promise<SavedViewResult> {
  const name = validateViewName(args.name);
  const definition = validateViewDefinition(args.module, args.definition);
  if (!name || !definition) return { ok: false, error: 'INVALID' };
  try {
    const row = await client.savedView.create({
      data: {
        organizationId: args.organizationId,
        ownerId: args.ownerId,
        module: args.module,
        name,
        definition,
      },
    });
    return { ok: true, view: toSavedViewDto(row) };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: 'DUPLICATE_NAME' };
    throw e;
  }
}

export async function updateSavedView(
  client: SavedViewClient,
  args: {
    organizationId: string;
    ownerId: string;
    id: string;
    name?: unknown;
    definition?: unknown;
  },
): Promise<SavedViewResult> {
  const existing = await client.savedView.findFirst({
    where: { id: args.id, organizationId: args.organizationId, ownerId: args.ownerId },
  });
  if (!existing) return { ok: false, error: 'NOT_FOUND' };
  const data: Record<string, unknown> = {};
  if (args.name !== undefined) {
    const name = validateViewName(args.name);
    if (!name) return { ok: false, error: 'INVALID' };
    data.name = name;
  }
  if (args.definition !== undefined) {
    const definition = validateViewDefinition(existing.module, args.definition);
    if (!definition) return { ok: false, error: 'INVALID' };
    data.definition = definition;
  }
  if (Object.keys(data).length === 0) return { ok: false, error: 'INVALID' };
  try {
    const row = await client.savedView.update({ where: { id: existing.id }, data });
    return { ok: true, view: toSavedViewDto(row) };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: 'DUPLICATE_NAME' };
    throw e;
  }
}

export async function deleteSavedView(
  client: SavedViewClient,
  args: { organizationId: string; ownerId: string; id: string },
): Promise<{ ok: true } | { ok: false; error: 'NOT_FOUND' }> {
  const existing = await client.savedView.findFirst({
    where: { id: args.id, organizationId: args.organizationId, ownerId: args.ownerId },
    select: { id: true },
  });
  if (!existing) return { ok: false, error: 'NOT_FOUND' };
  await client.savedView.delete({ where: { id: existing.id } });
  return { ok: true };
}
