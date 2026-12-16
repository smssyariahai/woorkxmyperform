/**
 * Teks klaim trial landing (Fase 5 audit UI/UX).
 *
 * Landing TIDAK boleh menjanjikan trial 30 hari bila toggle trial
 * Master (BillingSettings.trialEnabled) mati — pendaftaran baru saat
 * itu langsung berbayar. Semua teks yang menyebut trial di kedua
 * template (Klasik + Enam Dunia) dan kalkulator harga diambil dari
 * sini berdasarkan status sebenarnya yang dibaca server-side.
 * Bila status tidak diketahui (DB gagal dibaca), pemanggil memakai
 * false: jangan janji yang belum tentu bisa ditepati.
 */
export interface TrialCopy {
  enabled: boolean;
  /** Tombol utama, mis. "Daftar Gratis 30 Hari" / "Daftar Sekarang". */
  cta: string;
  /** Tombol utama ringkas (header). */
  ctaShort: string;
  /** Poin kepercayaan di bawah tombol utama. */
  trustPoints: string[];
  /** Jawaban FAQ "Bisakah saya mencoba sebelum berlangganan?" */
  faqAnswer: string;
  /** Judul ajakan penutup. */
  closingTitle: string;
  /** Paragraf ajakan penutup. */
  closingBody: string;
  /** Catatan kecil di kalkulator harga. */
  pricingNote: string;
  /** Akhiran deskripsi meta. */
  metaSuffix: string;
}

export function trialCopy(enabled: boolean): TrialCopy {
  if (enabled) {
    return {
      enabled: true,
      cta: 'Daftar Gratis 30 Hari',
      ctaShort: 'Mulai Trial',
      trustPoints: ['Trial 30 hari gratis', 'Tanpa kartu kredit', 'Aktif dalam hitungan menit'],
      faqAnswer:
        'Ya. Pendaftaran baru mendapatkan trial 30 hari gratis — cukup daftar, workspace Anda langsung aktif tanpa kartu kredit. Setelah trial berakhir, pilih paket yang sesuai dan lanjutkan berlangganan.',
      closingTitle: 'Mulai trial 30 hari gratis hari ini',
      closingBody:
        'Daftar sekarang — tanpa kartu kredit. Workspace Anda aktif dalam hitungan menit, dan Anda bisa memilih paket setelah mencoba.',
      pricingNote: 'Trial 30 hari gratis untuk pendaftaran baru.',
      metaSuffix: 'Trial 30 hari gratis, tanpa kartu kredit.',
    };
  }
  return {
    enabled: false,
    cta: 'Daftar Sekarang',
    ctaShort: 'Daftar',
    trustPoints: ['Pendaftaran online', 'Tanpa kartu kredit', 'Aktif dalam hitungan menit'],
    faqAnswer:
      'Pendaftaran baru saat ini langsung memilih paket berbayar — harga lengkapnya bisa Anda hitung di bagian Harga di halaman ini sebelum mendaftar, jadi tidak ada biaya tersembunyi. Workspace Anda aktif dalam hitungan menit setelah pembayaran terkonfirmasi.',
    closingTitle: 'Mulai pakai WOORK hari ini',
    closingBody:
      'Daftar sekarang dan pilih paket yang sesuai — harga transparan, tanpa biaya tersembunyi. Workspace Anda aktif dalam hitungan menit setelah pembayaran terkonfirmasi.',
    pricingNote: 'Pendaftaran baru langsung memilih paket berbayar sesuai hitungan di atas.',
    metaSuffix: 'Daftar online, workspace aktif dalam hitungan menit.',
  };
}

/** Ganti akhiran klaim trial pada deskripsi meta template bila trial mati. */
export function metaDescriptionWithTrial(description: string, enabled: boolean): string {
  const trialSuffix = 'Trial 30 hari gratis, tanpa kartu kredit.';
  if (enabled) return description;
  return description.includes(trialSuffix)
    ? description.replace(trialSuffix, trialCopy(false).metaSuffix)
    : description;
}
