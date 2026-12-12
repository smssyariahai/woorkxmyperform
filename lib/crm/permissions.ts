// Izin endpoint bersama Inbox+CRM (tag, daftar anggota assignable).
// Endpoint yang sama dipakai dua permukaan: permukaan ditentukan query
// `?for=inbox|crm` (default crm) dan izinnya mengikuti permukaan itu —
// INBOX_VIEW/INBOX_REPLY untuk Inbox, CRM_VIEW/CRM_EDIT untuk CRM.
// Keduanya modul paket "chat" (lib/modular.ts) dan gerbang modul/langganan
// ditegakkan requirePermission seperti endpoint lain.
import { requirePermission, type AuthContext } from '@/lib/auth-helpers';

export type SharedSurface = 'inbox' | 'crm';

export function sharedSurface(req: Request): SharedSurface {
  return new URL(req.url).searchParams.get('for') === 'inbox' ? 'inbox' : 'crm';
}

/** Izin baca permukaan bersama: INBOX_VIEW (inbox) / CRM_VIEW (crm). */
export async function requireSharedView(req: Request): Promise<AuthContext> {
  return requirePermission(sharedSurface(req) === 'inbox' ? 'INBOX_VIEW' : 'CRM_VIEW');
}

/** Izin tulis permukaan bersama: INBOX_REPLY (inbox) / CRM_EDIT (crm). */
export async function requireSharedEdit(req: Request): Promise<AuthContext> {
  return requirePermission(sharedSurface(req) === 'inbox' ? 'INBOX_REPLY' : 'CRM_EDIT');
}
