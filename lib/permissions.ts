// RBAC: roles & permissions untuk WOORK
//
// Kunci lama (INBOX_VIEW, dst) dipertahankan agar seluruh endpoint lama tetap
// berfungsi. Kunci baru mengikuti pola MODUL_AKSI dan dikelompokkan per modul
// untuk halaman Role Management.

export const PERMISSIONS = {
  // --- modul yang sudah ada ---
  INBOX_VIEW: 'INBOX_VIEW',
  INBOX_REPLY: 'INBOX_REPLY',
  CRM_VIEW: 'CRM_VIEW',
  CRM_EDIT: 'CRM_EDIT',
  BROADCAST_CREATE: 'BROADCAST_CREATE',
  BOT_MANAGE: 'BOT_MANAGE',
  TEAM_MANAGE: 'TEAM_MANAGE',
  AUDIT_VIEW: 'AUDIT_VIEW',
  SETTINGS_MANAGE: 'SETTINGS_MANAGE',
  HR_VIEW: 'HR_VIEW',
  HR_MANAGE: 'HR_MANAGE',
  // --- granular: pengguna ---
  USERS_VIEW: 'USERS_VIEW',
  USERS_CREATE: 'USERS_CREATE',
  USERS_UPDATE: 'USERS_UPDATE',
  USERS_DEACTIVATE: 'USERS_DEACTIVATE',
  USERS_ASSIGN_ROLE: 'USERS_ASSIGN_ROLE',
  USERS_DELETE: 'USERS_DELETE',
  // --- granular: role & permission ---
  ROLES_VIEW: 'ROLES_VIEW',
  ROLES_CREATE: 'ROLES_CREATE',
  ROLES_UPDATE: 'ROLES_UPDATE',
  ROLES_DELETE: 'ROLES_DELETE',
  PERMISSIONS_MANAGE: 'PERMISSIONS_MANAGE',
  // --- granular: divisi ---
  DEPARTMENTS_VIEW: 'DEPARTMENTS_VIEW',
  DEPARTMENTS_MANAGE: 'DEPARTMENTS_MANAGE',
  // --- kantor (Administrator Pusat) ---
  OFFICES_VIEW: 'OFFICES_VIEW',
  OFFICES_MANAGE: 'OFFICES_MANAGE',
  // --- ekspor & persetujuan (Fase 2 RBAC) ---
  CRM_EXPORT: 'CRM_EXPORT',
  HR_EXPORT: 'HR_EXPORT',
  APPROVALS_REVIEW: 'APPROVALS_REVIEW',
  // --- E-Sign ---
  ESIGN_VIEW: 'ESIGN_VIEW',
  ESIGN_CREATE: 'ESIGN_CREATE',
  ESIGN_MANAGE: 'ESIGN_MANAGE',
  ESIGN_SIGN: 'ESIGN_SIGN',
  ESIGN_APPROVE: 'ESIGN_APPROVE',
  // --- Tiket ---
  TIKET_VIEW: 'TIKET_VIEW',
  TIKET_CREATE: 'TIKET_CREATE',
  TIKET_MANAGE: 'TIKET_MANAGE',
  // --- E-Arsip ---
  EARSIP_VIEW: 'EARSIP_VIEW',
  EARSIP_CREATE: 'EARSIP_CREATE',
  EARSIP_MANAGE: 'EARSIP_MANAGE',
  // --- WOORK MEET ---
  MEET_VIEW: 'MEET_VIEW',
  MEET_CREATE: 'MEET_CREATE',
  MEET_MANAGE: 'MEET_MANAGE',
  // --- Manajemen Perusahaan ---
  PERUSAHAAN_VIEW: 'PERUSAHAAN_VIEW',
  PERUSAHAAN_MANAGE: 'PERUSAHAAN_MANAGE',
  // --- Work Calendar ---
  CALENDAR_VIEW: 'CALENDAR_VIEW',
  CALENDAR_CREATE: 'CALENDAR_CREATE',
  CALENDAR_MANAGE: 'CALENDAR_MANAGE',
  // --- Daily Workspace ---
  DAILY_VIEW: 'DAILY_VIEW',
  DAILY_MANAGE: 'DAILY_MANAGE',
  // --- Attendance ---
  ATTENDANCE_VIEW: 'ATTENDANCE_VIEW',
  ATTENDANCE_CHECKIN: 'ATTENDANCE_CHECKIN',
  ATTENDANCE_MANAGE: 'ATTENDANCE_MANAGE',
  // --- Pengumuman ---
  PENGUMUMAN_MANAGE: 'PENGUMUMAN_MANAGE',
  // --- Website Builder ---
  WEBSITE_VIEW: 'WEBSITE_VIEW',
  WEBSITE_MANAGE: 'WEBSITE_MANAGE',
  WEBSITE_PUBLISH: 'WEBSITE_PUBLISH',
  // --- platform (Admin WOORK, Fase 1 RBAC) ---
  // Hanya dipakai lewat requirePlatformPermission; TIDAK masuk ROLE_PERMISSIONS
  // agar tidak pernah tersinkron ke role tenant oleh sync-rbac.
  PLATFORM_TENANTS_VIEW: 'PLATFORM_TENANTS_VIEW',
  PLATFORM_TENANTS_MANAGE: 'PLATFORM_TENANTS_MANAGE',
  PLATFORM_PACKAGES_MANAGE: 'PLATFORM_PACKAGES_MANAGE',
  PLATFORM_REGISTRATIONS_VIEW: 'PLATFORM_REGISTRATIONS_VIEW',
  PLATFORM_REGISTRATIONS_MANAGE: 'PLATFORM_REGISTRATIONS_MANAGE',
  PLATFORM_BILLING_VIEW: 'PLATFORM_BILLING_VIEW',
  PLATFORM_BILLING_MANAGE: 'PLATFORM_BILLING_MANAGE',
  PLATFORM_ANNOUNCEMENTS_VIEW: 'PLATFORM_ANNOUNCEMENTS_VIEW',
  PLATFORM_ANNOUNCEMENTS_MANAGE: 'PLATFORM_ANNOUNCEMENTS_MANAGE',
  PLATFORM_MASTER_VIEW: 'PLATFORM_MASTER_VIEW',
  PLATFORM_MASTER_MANAGE: 'PLATFORM_MASTER_MANAGE',
  PLATFORM_AUDIT_VIEW: 'PLATFORM_AUDIT_VIEW',
  PLATFORM_TICKETS_VIEW: 'PLATFORM_TICKETS_VIEW',
  PLATFORM_TICKETS_MANAGE: 'PLATFORM_TICKETS_MANAGE',
  // --- Fase 8 Company Management 2.1: master data perusahaan + monitoring
  PLATFORM_MASTER_DATA_VIEW: 'PLATFORM_MASTER_DATA_VIEW',
  PLATFORM_MASTER_DATA_MANAGE: 'PLATFORM_MASTER_DATA_MANAGE',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export interface PermissionDef {
  key: PermissionKey;
  module: string;
  description: string;
}

export const PERMISSION_CATALOG: PermissionDef[] = [
  { key: 'USERS_VIEW', module: 'Pengguna', description: 'Melihat daftar pengguna kantor' },
  { key: 'USERS_CREATE', module: 'Pengguna', description: 'Menambah pengguna baru' },
  { key: 'USERS_UPDATE', module: 'Pengguna', description: 'Mengedit data & jabatan pengguna' },
  { key: 'USERS_DEACTIVATE', module: 'Pengguna', description: 'Menonaktifkan / mengaktifkan akun' },
  { key: 'USERS_ASSIGN_ROLE', module: 'Pengguna', description: 'Menentukan role pengguna' },
  { key: 'USERS_DELETE', module: 'Pengguna', description: 'Menghapus pengguna dari kantor' },
  { key: 'ROLES_VIEW', module: 'Role', description: 'Melihat daftar role' },
  { key: 'ROLES_CREATE', module: 'Role', description: 'Membuat role baru' },
  { key: 'ROLES_UPDATE', module: 'Role', description: 'Mengedit role & permission-nya' },
  { key: 'ROLES_DELETE', module: 'Role', description: 'Menghapus role' },
  { key: 'PERMISSIONS_MANAGE', module: 'Role', description: 'Mengatur permission setiap role' },
  { key: 'DEPARTMENTS_VIEW', module: 'Divisi', description: 'Melihat struktur divisi' },
  { key: 'DEPARTMENTS_MANAGE', module: 'Divisi', description: 'Membuat / mengedit / menghapus divisi' },
  { key: 'INBOX_VIEW', module: 'Inbox', description: 'Melihat inbox' },
  { key: 'INBOX_REPLY', module: 'Inbox', description: 'Membalas pesan' },
  { key: 'CRM_VIEW', module: 'CRM', description: 'Melihat CRM' },
  { key: 'CRM_EDIT', module: 'CRM', description: 'Mengelola data CRM' },
  { key: 'HR_VIEW', module: 'HR', description: 'Melihat modul HR' },
  { key: 'HR_MANAGE', module: 'HR', description: 'Mengelola HR & rekrutmen' },
  { key: 'BROADCAST_CREATE', module: 'Broadcast', description: 'Membuat & mengirim broadcast' },
  { key: 'BOT_MANAGE', module: 'Bot', description: 'Mengelola automation bot' },
  { key: 'AUDIT_VIEW', module: 'Audit', description: 'Melihat audit log' },
  { key: 'SETTINGS_MANAGE', module: 'Pengaturan', description: 'Mengelola pengaturan kantor' },
  { key: 'TEAM_MANAGE', module: 'Pengaturan', description: 'Mengelola tim (legacy)' },
  { key: 'OFFICES_VIEW', module: 'Kantor', description: 'Melihat daftar kantor (Pusat)' },
  { key: 'OFFICES_MANAGE', module: 'Kantor', description: 'Mengelola kantor (Pusat)' },
  // --- ekspor & persetujuan (Fase 2 RBAC) ---
  { key: 'CRM_EXPORT', module: 'CRM', description: 'Mengekspor data CRM ke CSV' },
  { key: 'HR_EXPORT', module: 'HR', description: 'Mengekspor data kandidat HR ke CSV' },
  { key: 'APPROVALS_REVIEW', module: 'Persetujuan', description: 'Menyetujui / menolak pengajuan agent' },
  // --- E-Sign ---
  { key: 'ESIGN_VIEW', module: 'E-Sign', description: 'Melihat dashboard & dokumen E-Sign' },
  { key: 'ESIGN_CREATE', module: 'E-Sign', description: 'Membuat & mengunggah dokumen E-Sign' },
  { key: 'ESIGN_MANAGE', module: 'E-Sign', description: 'Mengirim, membatalkan & mengelola template E-Sign' },
  { key: 'ESIGN_SIGN', module: 'E-Sign', description: 'Menandatangani dokumen yang ditunjuk ke dirinya' },
  { key: 'ESIGN_APPROVE', module: 'E-Sign', description: 'Menyetujui dokumen sebelum ditandatangani' },
  // --- Tiket ---
  { key: 'TIKET_VIEW', module: 'Tiket', description: 'Melihat tiket kantor' },
  { key: 'TIKET_CREATE', module: 'Tiket', description: 'Membuat tiket baru' },
  { key: 'TIKET_MANAGE', module: 'Tiket', description: 'Menangani tiket: membalas, mengubah status, prioritas & penugasan' },
  // --- E-Arsip ---
  { key: 'EARSIP_VIEW', module: 'E-Arsip', description: 'Melihat dokumen arsip kantor' },
  { key: 'EARSIP_CREATE', module: 'E-Arsip', description: 'Mengunggah dokumen arsip baru' },
  { key: 'EARSIP_MANAGE', module: 'E-Arsip', description: 'Mengelola arsip: edit, arsipkan, hapus dokumen & kategori' },
  // --- WOORK MEET ---
  { key: 'MEET_VIEW', module: 'Meet', description: 'Melihat dashboard WOORK MEET & gabung meeting yang diundang' },
  { key: 'MEET_CREATE', module: 'Meet', description: 'Membuat & menjadwalkan meeting' },
  { key: 'MEET_MANAGE', module: 'Meet', description: 'Mengelola semua meeting kantor, pengaturan & hapus rekaman' },
  { key: 'PERUSAHAAN_VIEW', module: 'Perusahaan', description: 'Melihat Manajemen Perusahaan (akun master, profil, pajak, dokumen)' },
  { key: 'PERUSAHAAN_MANAGE', module: 'Perusahaan', description: 'Mengelola profil perusahaan, pajak & dokumen legalitas' },
  // --- Work Calendar ---
  { key: 'CALENDAR_VIEW', module: 'Kalender', description: 'Melihat Work Calendar (kalender kerja terpusat)' },
  { key: 'CALENDAR_CREATE', module: 'Kalender', description: 'Membuat & mengedit event kalender sendiri, RSVP undangan' },
  { key: 'CALENDAR_MANAGE', module: 'Kalender', description: 'Mengelola semua event kantor, kalender perusahaan & sinkronisasi' },
  // --- Daily Workspace ---
  { key: 'DAILY_VIEW', module: 'Daily Workspace', description: 'Melihat Daily Workspace pribadi (agenda, tugas, deadline, meeting)' },
  { key: 'DAILY_MANAGE', module: 'Daily Workspace', description: 'Melihat Team Workspace & mengelola catatan harian tim' },
  // --- Attendance ---
  { key: 'ATTENDANCE_VIEW', module: 'Attendance', description: 'Melihat riwayat absensi sendiri & jadwal kerja' },
  { key: 'ATTENDANCE_CHECKIN', module: 'Attendance', description: 'Check in / check out (website & WhatsApp)' },
  { key: 'ATTENDANCE_MANAGE', module: 'Attendance', description: 'Mengelola absensi semua karyawan, lokasi, shift, jadwal, koreksi & lembur' },
  // --- Pengumuman ---
  { key: 'PENGUMUMAN_MANAGE', module: 'Pengumuman', description: 'Membuat, mengubah, menghapus & menerbitkan pengumuman kantor (termasuk email)' },
  // --- Website Builder ---
  { key: 'WEBSITE_VIEW', module: 'Website', description: 'Melihat Website Builder & situs kantor' },
  { key: 'WEBSITE_MANAGE', module: 'Website', description: 'Membuat & mengedit halaman website kantor' },
  { key: 'WEBSITE_PUBLISH', module: 'Website', description: 'Menerbitkan perubahan website kantor' },
  // --- platform (Admin WOORK) ---
  { key: 'PLATFORM_TENANTS_VIEW', module: 'Platform', description: 'Melihat daftar & statistik tenant' },
  { key: 'PLATFORM_TENANTS_MANAGE', module: 'Platform', description: 'Membuat / mengedit / menonaktifkan tenant' },
  { key: 'PLATFORM_PACKAGES_MANAGE', module: 'Platform', description: 'Mengubah paket berlangganan tenant' },
  { key: 'PLATFORM_REGISTRATIONS_VIEW', module: 'Platform', description: 'Melihat antrean verifikasi pendaftaran' },
  { key: 'PLATFORM_REGISTRATIONS_MANAGE', module: 'Platform', description: 'Memutuskan verifikasi pendaftaran' },
  { key: 'PLATFORM_BILLING_VIEW', module: 'Platform', description: 'Melihat billing & antrean rekonsiliasi pembayaran' },
  { key: 'PLATFORM_BILLING_MANAGE', module: 'Platform', description: 'Mengelola rekening penampung, rekonsiliasi & invoice manual' },
  { key: 'PLATFORM_ANNOUNCEMENTS_VIEW', module: 'Platform', description: 'Melihat pengumuman platform & status terkirim per tenant' },
  { key: 'PLATFORM_ANNOUNCEMENTS_MANAGE', module: 'Platform', description: 'Mengirim pengumuman platform ke tenant' },
  { key: 'PLATFORM_MASTER_VIEW', module: 'Platform', description: 'Melihat saldo master & mutasi' },
  { key: 'PLATFORM_MASTER_MANAGE', module: 'Platform', description: 'Top-up & penyesuaian saldo master' },
  { key: 'PLATFORM_AUDIT_VIEW', module: 'Platform', description: 'Melihat audit log platform' },
  { key: 'PLATFORM_TICKETS_VIEW', module: 'Platform', description: 'Melihat tiket semua kantor' },
  { key: 'PLATFORM_TICKETS_MANAGE', module: 'Platform', description: 'Membalas tiket & mengubah status, prioritas, dan penugasan' },
  { key: 'PLATFORM_MASTER_DATA_VIEW', module: 'Platform', description: 'Melihat master data perusahaan & monitoring kompresi' },
  { key: 'PLATFORM_MASTER_DATA_MANAGE', module: 'Platform', description: 'Mengelola master data perusahaan: industri, bentuk badan, syarat dokumen, profil kompresi, kebijakan verifikasi' },
];

/**
 * Aturan Website Builder (keputusan user 2026-12-01): editor (pemegang
 * WEBSITE_MANAGE) JUGA boleh publish — WEBSITE_PUBLISH diberikan ke role
 * yang sama dengan WEBSITE_MANAGE, bukan hanya OWNER/ADMIN. Bila suatu
 * role kelak diberi WEBSITE_MANAGE, berikan juga WEBSITE_PUBLISH.
 */
/** Role sistem bawaan per kantor (dibuat otomatis via seedOrgDefaults). */
export const ROLE_PERMISSIONS: Record<string, PermissionKey[]> = {
  OWNER: [
    'INBOX_VIEW', 'INBOX_REPLY', 'CRM_VIEW', 'CRM_EDIT', 'CRM_EXPORT',
    'BROADCAST_CREATE', 'BOT_MANAGE', 'TEAM_MANAGE', 'AUDIT_VIEW', 'SETTINGS_MANAGE',
    'HR_VIEW', 'HR_MANAGE', 'HR_EXPORT', 'APPROVALS_REVIEW',
    'ESIGN_VIEW', 'ESIGN_CREATE', 'ESIGN_MANAGE', 'ESIGN_SIGN', 'ESIGN_APPROVE',
    'TIKET_VIEW', 'TIKET_CREATE', 'TIKET_MANAGE',
    'EARSIP_VIEW', 'EARSIP_CREATE', 'EARSIP_MANAGE',
    'MEET_VIEW', 'MEET_CREATE', 'MEET_MANAGE',
    'PERUSAHAAN_VIEW', 'PERUSAHAAN_MANAGE',
    'CALENDAR_VIEW', 'CALENDAR_CREATE', 'CALENDAR_MANAGE',
    'DAILY_VIEW', 'DAILY_MANAGE',
    'ATTENDANCE_VIEW', 'ATTENDANCE_CHECKIN', 'ATTENDANCE_MANAGE',
    'WEBSITE_VIEW', 'WEBSITE_MANAGE', 'WEBSITE_PUBLISH', 'PENGUMUMAN_MANAGE',
    'USERS_VIEW', 'USERS_CREATE', 'USERS_UPDATE', 'USERS_DEACTIVATE', 'USERS_ASSIGN_ROLE', 'USERS_DELETE',
    'ROLES_VIEW', 'ROLES_CREATE', 'ROLES_UPDATE', 'ROLES_DELETE', 'PERMISSIONS_MANAGE',
    'DEPARTMENTS_VIEW', 'DEPARTMENTS_MANAGE',
  ],
  ADMIN: [
    'INBOX_VIEW', 'INBOX_REPLY', 'CRM_VIEW', 'CRM_EDIT', 'CRM_EXPORT',
    'BROADCAST_CREATE', 'BOT_MANAGE', 'TEAM_MANAGE', 'AUDIT_VIEW', 'SETTINGS_MANAGE',
    'HR_VIEW', 'HR_MANAGE', 'HR_EXPORT', 'APPROVALS_REVIEW',
    'ESIGN_VIEW', 'ESIGN_CREATE', 'ESIGN_MANAGE', 'ESIGN_SIGN', 'ESIGN_APPROVE',
    'TIKET_VIEW', 'TIKET_CREATE', 'TIKET_MANAGE',
    'EARSIP_VIEW', 'EARSIP_CREATE', 'EARSIP_MANAGE',
    'MEET_VIEW', 'MEET_CREATE', 'MEET_MANAGE',
    'PERUSAHAAN_VIEW', 'PERUSAHAAN_MANAGE',
    'CALENDAR_VIEW', 'CALENDAR_CREATE', 'CALENDAR_MANAGE',
    'DAILY_VIEW', 'DAILY_MANAGE',
    'ATTENDANCE_VIEW', 'ATTENDANCE_CHECKIN', 'ATTENDANCE_MANAGE',
    'WEBSITE_VIEW', 'WEBSITE_MANAGE', 'WEBSITE_PUBLISH', 'PENGUMUMAN_MANAGE',
    'USERS_VIEW', 'USERS_CREATE', 'USERS_UPDATE', 'USERS_DEACTIVATE', 'USERS_ASSIGN_ROLE', 'USERS_DELETE',
    'ROLES_VIEW', 'ROLES_CREATE', 'ROLES_UPDATE', 'ROLES_DELETE', 'PERMISSIONS_MANAGE',
    'DEPARTMENTS_VIEW', 'DEPARTMENTS_MANAGE',
  ],
  SUPERVISOR: [
    'INBOX_VIEW', 'INBOX_REPLY', 'CRM_VIEW', 'CRM_EDIT',
    'BROADCAST_CREATE', 'AUDIT_VIEW', 'HR_VIEW', 'APPROVALS_REVIEW', 'PENGUMUMAN_MANAGE',
    'ESIGN_VIEW', 'ESIGN_SIGN', 'ESIGN_APPROVE',
    'TIKET_VIEW', 'TIKET_CREATE',
    'EARSIP_VIEW', 'EARSIP_CREATE',
    'MEET_VIEW', 'MEET_CREATE',
    'DAILY_VIEW', 'DAILY_MANAGE',
    'ATTENDANCE_VIEW', 'ATTENDANCE_CHECKIN', 'ATTENDANCE_MANAGE',
    'USERS_VIEW', 'DEPARTMENTS_VIEW',
  ],
  AGENT: ['INBOX_VIEW', 'INBOX_REPLY', 'CRM_VIEW', 'CRM_EDIT', 'APPROVALS_REVIEW', 'ESIGN_VIEW', 'ESIGN_SIGN', 'TIKET_VIEW', 'TIKET_CREATE', 'EARSIP_VIEW', 'EARSIP_CREATE', 'MEET_VIEW', 'MEET_CREATE', 'DAILY_VIEW', 'ATTENDANCE_VIEW', 'ATTENDANCE_CHECKIN'],
  VIEWER: ['INBOX_VIEW', 'CRM_VIEW', 'AUDIT_VIEW', 'MEET_VIEW', 'DAILY_VIEW', 'ATTENDANCE_VIEW'],
};

/**
 * Template role divisi (dapat dibuat Admin Kantor dari halaman Role Management).
 * Dipetakan ke modul yang benar-benar tersedia di aplikasi saat ini.
 */
export const ROLE_TEMPLATES: Array<{
  name: string;
  description: string;
  permissions: PermissionKey[];
}> = [
  {
    name: 'HR',
    description: 'Human Resources — kelola karyawan & rekrutmen',
    permissions: ['HR_VIEW', 'HR_MANAGE', 'USERS_VIEW', 'DEPARTMENTS_VIEW', 'AUDIT_VIEW', 'ESIGN_VIEW', 'ESIGN_CREATE', 'ESIGN_MANAGE'],
  },
  {
    name: 'Finance',
    description: 'Keuangan — akses baca laporan & data terkait',
    permissions: ['AUDIT_VIEW', 'CRM_VIEW', 'ESIGN_VIEW', 'ESIGN_SIGN'],
  },
  {
    name: 'IT Support',
    description: 'IT Support — kelola saluran & bot',
    permissions: ['BOT_MANAGE', 'SETTINGS_MANAGE', 'AUDIT_VIEW', 'INBOX_VIEW'],
  },
  {
    name: 'Manager',
    description: 'Manager — awasi tim & kinerja',
    permissions: [
      'INBOX_VIEW', 'INBOX_REPLY', 'CRM_VIEW', 'CRM_EDIT',
      'BROADCAST_CREATE', 'AUDIT_VIEW', 'HR_VIEW',
      'USERS_VIEW', 'DEPARTMENTS_VIEW',
      'ESIGN_VIEW', 'ESIGN_APPROVE', 'ESIGN_SIGN',
      'MEET_VIEW', 'MEET_CREATE', 'MEET_MANAGE',
    ],
  },
  {
    name: 'Karyawan',
    description: 'Karyawan — akses dasar operasional',
    permissions: ['INBOX_VIEW', 'CRM_VIEW', 'ESIGN_VIEW', 'ESIGN_SIGN', 'TIKET_VIEW', 'TIKET_CREATE', 'EARSIP_VIEW', 'EARSIP_CREATE', 'MEET_VIEW', 'MEET_CREATE'],
  },
];

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  OWNER: 'Pemilik kantor — akses penuh di kantor ini',
  ADMIN: 'Admin kantor — kelola user, role & pengaturan kantor',
  SUPERVISOR: 'Supervisor — awasi tim & audit',
  AGENT: 'Agent — tangani inbox & CRM',
  VIEWER: 'Viewer — hanya melihat',
};

export function roleHasPermission(roleName: string, permission: PermissionKey): boolean {
  return (ROLE_PERMISSIONS[roleName] ?? []).includes(permission);
}
