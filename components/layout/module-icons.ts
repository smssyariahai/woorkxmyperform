// Ikon header tiap modul di sidebar (satu ikon per seksi, bukan per halaman).
// Dipisah dari Sidebar.tsx supaya komponen lain (mis. Modal Favorit) bisa
// memakai ikon yang sama tanpa impor sirkular.
import {
  Archive,
  BookOpen,
  Briefcase,
  Building2,
  CalendarDays,
  Clock,
  Coins,
  FileSignature,
  Globe2,
  Inbox,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  ScrollText,
  Settings,
  Sun,
  Sparkles,
  Ticket,
  Users,
  Video,
  Crown,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ModularKey } from '@/lib/modular';

export const MODULE_ICONS: Record<ModularKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  tal: ListChecks,
  koperasi: Landmark,
  emas: Coins,
  islami: BookOpen,
  pengumuman: Megaphone,
  tiket: Ticket,
  kantor: Building2,
  meet: Video,
  chat: Inbox,
  ai: Sparkles,
  hris: Users,
  esign: FileSignature,
  earsip: Archive,
  perusahaan: Briefcase,
  kalender: CalendarDays,
  daily: Sun,
  absensi: Clock,
  // Placeholder ikon — modul 'website' belum punya entri MODULAR_MODULES
  // (dibuat agen editor beserta halamannya), jadi ikon ini belum tampil
  // di mana pun. Wajib ada karena map ini Record<ModularKey, ...>.
  website: Globe2,
  audit: ScrollText,
  setting: Settings,
  pusat: Crown,
};
