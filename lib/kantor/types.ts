/**
 * Tipe snapshot Kantor Virtual — diadaptasi dari Ruang
 * (yugienugraha/ruang v0.2.0, MIT © 2026 yugienugraha).
 * Sumber data: model Prisma WOORK (Agent / AgentTask / AgentActivity),
 * BUKAN CLI hermes. Ini kontrak data antara API /api/kantor/* dan scene 3D.
 */

export type KantorStationState =
  | 'Idle'
  | 'Available'
  | 'Working'
  | 'Reviewing'
  | 'Collaborating'
  | 'Praying'
  | 'Briefing'
  | 'Error'
  | 'Offline'
  | 'Unknown'
  // Fase 2 rutinitas harian (kontrak — jangan tambah nama lain):
  // Restroom/Drinking = istirahat personal terjadwal; Lunch = makan
  // siang; AfterWork = waktu luang 17:15-22:00; GoingHome = persiapan
  // pulang 17:00-17:15; AtResidence = di mess (terjaga); Resting =
  // istirahat siang; Sleeping = tidur 22:00-06:00; WaitingElevator /
  // InElevator = transit lift (dipakai Fase 3); Returning = kembali
  // bekerja (perjalanan ke kantor / ke meeting / pulang dari sesi).
  // Fase 4 delegasi (2026-12-10): Delivering = mengantar hasil subtask
  // ke meja atasan langsung (sesi singkat 3 menit, lib/kantor/delivery.ts).
  | 'Restroom'
  | 'Drinking'
  | 'Lunch'
  | 'AfterWork'
  | 'GoingHome'
  | 'AtResidence'
  | 'Resting'
  | 'Sleeping'
  | 'WaitingElevator'
  | 'InElevator'
  | 'Returning'
  | 'Delivering';

export interface KantorStationTask {
  id: string;
  title: string;
  status: string;
  kanbanStatus: KanbanStatus;
}

/**
 * Placement idle otoritatif dari server (Wave 10 — sinkronisasi realtime).
 * Dihitung `GET /api/kantor/office` dari jam server lewat `idlePlan()` yang
 * sama untuk semua client, jadi agent Idle yang sama terlihat di tempat
 * yang sama di semua layar. `stopKey` = kunci stop idle (mis. 'lounge',
 * 'bakso'); `label` = label tampilan (placement.label ?? stop.label).
 * Bila null/absen (snapshot lama / agent tidak Idle), client memakai
 * fallback `placementFor()` seperti sebelumnya.
 */
export interface KantorIdlePlacement {
  stopKey: string;
  label: string;
  position: [number, number, number];
  facing: number;
  seated: boolean;
  pose?: 'lie' | 'floor';
  height?: number;
}

export interface KantorStation {
  id: string;
  name: string;
  role: string;
  avatarColor: string;
  /**
   * Ruangan tempat agent berada. Nilai baru Fase 3b (divisi → ruangan):
   * 'Tech Cluster' = klaster divisi lantai 2; 'CEO Office' / 'Strategy & PM' /
   * 'Legal' / 'AI Command Center' = ruangan eksekutif lantai 3. Nilai lama
   * TIDAK berubah; agent tanpa divisi tetap 'Workspace' / 'Lounge'.
   */
  room: 'Workspace' | 'Lounge' | 'Musala' | 'Meeting Room' | 'Tech Cluster' | 'CEO Office' | 'Strategy & PM' | 'Legal' | 'AI Command Center' | 'Restroom' | 'Garden' | 'Residence';
  /**
   * Posisi di dalam ruangan. Nilai baru Fase 3b: 'tech-desk' (meja klaster
   * lantai 2) dan 'exec-desk' (meja ruangan eksekutif lantai 3).
   * Nilai baru Fase 2: 'restroom' (toilet), 'dining' (makan di pantry),
   * 'garden' (makan/istirahat di taman), 'musala-wait' (menunggu giliran
   * salat di musala), 'residence-bed' (di kasur mess).
   */
  roomPosition: 'desk' | 'meeting-area' | 'lounge-seat' | 'pantry' | 'game-room' | 'musala-saf' | 'tech-desk' | 'exec-desk' | 'restroom' | 'dining' | 'garden' | 'musala-wait' | 'residence-bed';
  /** Nomor meja 1-based, urutan agent di kantor (diurutkan berdasarkan nama). */
  seat: number;
  state: KantorStationState;
  currentTask: KantorStationTask | null;
  recentActivity: string | null;
  /** Label singkat untuk bubble di atas karakter 3D. */
  activity: string | null;
  skills: string[];
  tools: string[];
  description: string | null;
  systemInstructions: string | null;
  /**
   * Divisi agent (Fase 3b — dari `Agent.departmentId`, nullable). Bila null,
   * agent berperilaku persis seperti sebelum Fase 3 (meja L1). `floor` =
   * lantai divisi (Department.floor); `zone` = nama ruangan divisi
   * (Department.zone, mis. 'CEO Office' / 'Strategy & PM').
   */
  department?: { id: string; name: string; floor: number | null; zone: string | null } | null;
  /** Placement idle dari server (hanya bila state Idle). */
  idle?: KantorIdlePlacement | null;
  /**
   * Workstation assignment agent (Fase 1 rutinitas harian): deskId dari
   * layout (`l1:N` / `tech:<divisi>:N` / `exec:<ruangan>:N`), atau null bila
   * agent belum punya assignment.
   */
  workstationId?: string | null;
  /**
   * Tujuan pengantaran (Fase 4 delegasi): atasan yang mejanya didatangi
   * agent saat state `Delivering`. Diisi snapshot dari metadata sesi
   * pengantaran (`AgentActivityState`); null/absen bila tidak mengantar.
   * `seat` = kursi atasan (kunci ke `layout.deskForSeat` di placementFor).
   */
  deliveryTo?: { agentId: string; name: string; seat: number } | null;
}

export interface KantorOfficeSummary {
  total: number;
  active: number;
  idle: number;
  working: number;
  /** Agent tanpa tugas di jam kerja, standby di workstation (Fase 1). */
  available: number;
  /** Agent dengan currentStatus ERROR (Fase 1). */
  error: number;
  /** Agent di toilet — istirahat personal terjadwal (Fase 2). */
  restroom: number;
  /** Agent minum — water break terjadwal (Fase 2). */
  drinking: number;
  /** Agent makan siang — istirahat 12:00-13:00 (Fase 2). */
  lunch: number;
  /** Agent waktu luang setelah kerja 17:15-22:00 (Fase 2). */
  afterWork: number;
  /** Agent di mess — terjaga (pagi 06:00-07:30 / jam tidur tanpa sesi) (Fase 2). */
  atResidence: number;
  /** Agent tidur di mess 22:00-06:00 (Fase 2). */
  sleeping: number;
  /** Agent sedang mengantar hasil subtask ke meja atasan (Fase 4). */
  delivering: number;
  runningTasks: number;
  pendingApprovals: number;
}

export interface KantorOfficeSnapshot {
  stations: KantorStation[];
  summary: KantorOfficeSummary;
  fetchedAt: string;
  /** Status "Tidur" bersama per kantor (Wave 11 — state server, bukan
   *  preferensi per-browser). Bila true, semua agent Idle ada di tempat
   *  tidur (placement-nya sudah ikut di `station.idle`). */
  sleep: boolean;
  /** Tema scene bersama per kantor (Wave 15 — state server, bukan
   *  preferensi per-browser): 'light' = siang, 'dark' = malam. Satu nilai
   *  per org; diubah lewat POST /api/kantor/theme, disiarkan lewat event
   *  SSE `kantor.theme_changed` (pola yang sama dengan Tidur). */
  theme: 'dark' | 'light';
  /** Sesi salat bersama per kantor (Musala — state server in-memory +
   *  persistensi DB PrayerSession). Bila active, agent yang ikut sesi
   *  berjalan ke musala dan menempati saf; disiarkan lewat event SSE
   *  `kantor.prayer_changed` (pola yang sama dengan Tidur/Tema). */
  prayer: KantorPrayerState;
  /** Sesi Morning Briefing bersama per kantor (ruang meeting, 08:00 WIB
   *  — state server in-memory + persistensi DB BriefingSession).
   *  Disiarkan lewat event SSE `kantor.briefing_changed`. */
  briefing: KantorBriefingState;
}

/** State sesi salat yang sedang berjalan (atau terakhir) di kantor ini. */
export interface KantorPrayerState {
  active: boolean;
  prayerName: 'subuh' | 'dzuhur' | 'ashar' | 'maghrib' | 'isya' | null;
  prayerLabel: string | null;
  startedAt: string | null;
  endsAt: string | null;
  sessionId: string | null;
}

/** State sesi Morning Briefing yang sedang berjalan (atau terakhir). */
export interface KantorBriefingState {
  active: boolean;
  phase: 'SCHEDULED' | 'PREPARING' | 'AGENTS_MOVING' | 'GATHERING' | 'IN_PROGRESS' | 'CLOSING' | 'RETURNING' | 'COMPLETED' | 'FAILED' | null;
  startedAt: string | null;
  endsAt: string | null;
  sessionId: string | null;
  leaderName: string | null;
}

export type KantorTaskStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'WAITING_APPROVAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  // Fase 1 alur delegasi berjenjang (2026-12-10): status baru AgentTask.
  | 'DELIVERED'
  | 'WAITING_SUBTASKS';

export type KanbanStatus =
  | 'todo'
  | 'running'
  | 'review'
  | 'done'
  | 'blocked'
  | 'archived';

/** Pemetaan status AgentTask WOORK → kolom Kanban ala Ruang. */
export const KANTOR_KANBAN_MAP: Record<KantorTaskStatus, KanbanStatus> = {
  QUEUED: 'todo',
  RUNNING: 'running',
  WAITING_APPROVAL: 'review',
  COMPLETED: 'done',
  FAILED: 'blocked',
  CANCELLED: 'archived',
  // Fase 1 delegasi: DELIVERED = hasil diantar, menunggu konfirmasi atasan
  // (belum selesai final) → review. WAITING_SUBTASKS = induk masih
  // berjalan, menunggu subtask → running.
  DELIVERED: 'review',
  WAITING_SUBTASKS: 'running',
};
