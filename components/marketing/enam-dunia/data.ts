// Data Enam Dunia — dari konsep woork-id-enam-dunia/script.js dengan
// koreksi klaim agar sesuai kemampuan produk WOORK saat ini:
// Meet = video conference WOORK sendiri (bukan Zoom/Google Meet, bukan
// resume AI PDF); Jobs tanpa persen kecocokan CV.

export interface World {
  name: string;
  room: string;
  tag: string;
  desc: string;
  feats: string[];
  duty: string;
  color: string;
  soft: string;
  bg: string;
}

export const WORLDS: World[] = [
  {
    name: 'Jobs',
    room: 'Ruang Rekrutmen · Pintu Masuk',
    tag: 'Talenta bertemu peluang terbaik.',
    desc: 'Platform pencari kerja yang mempertemukan talenta dengan peluang terbaik. Pintu masuk kantor virtual ini: dari sinilah orang-orang hebat bergabung dengan tim Anda.',
    feats: [
      'Lowongan tampil, lamaran masuk terpusat',
      'Lamaran terdata rapi per lowongan',
      'Kandidat menerima kabar status tanpa menunggu',
    ],
    duty: 'Menjaga lowongan tetap tampil dan menjawab status lamaran tiap kandidat lewat WhatsApp.',
    color: '#ff8a3d',
    soft: 'rgba(255,138,61,.22)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#ff7a1a 0%,#8a3200 45%,#2a0e02 100%)',
  },
  {
    name: 'HR',
    room: 'Ruang Personalia',
    tag: 'Data karyawan, rapi tanpa rekap manual.',
    desc: 'Pengelola data karyawan dalam satu ruang. Masuk kantor berarti absensi tercatat; KPI bulanan terpantau; masa PKWT tidak pernah terlewat.',
    feats: [
      'Absensi tercatat begitu tim masuk kantor',
      'KPI bulanan terpantau per tim & per orang',
      'Pengingat PKWT sebelum masa kontrak habis',
    ],
    duty: 'Mencatat absensi pagi, merangkum KPI bulan ini, dan mengingatkan PKWT yang mendekati habis.',
    color: '#2fd68a',
    soft: 'rgba(47,214,138,.22)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#0e9f6e 0%,#065f46 48%,#02231a 100%)',
  },
  {
    name: 'Sign',
    room: 'Meja Tanda Tangan · Ruang Legal',
    tag: 'Tanda tangan digital, aman & sah.',
    desc: 'Layanan tanda tangan digital yang aman dan sah secara hukum. Dokumen perjanjian selesai dari ponsel — tanpa cetak, tanpa kurir, tanpa menunggu.',
    feats: [
      'Tanda tangan digital yang sah secara hukum',
      'Dokumen terkirim & terpantau statusnya',
      'Arsip rapi, mudah ditemukan kembali',
    ],
    duty: 'Mengantar dokumen untuk ditandatangani dan mengingatkan yang masih menunggu.',
    color: '#9d86ff',
    soft: 'rgba(157,134,255,.24)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#5b3df0 0%,#2e1a7a 48%,#0d0630 100%)',
  },
  {
    name: 'Meet',
    room: 'Ruang Rapat',
    tag: 'Rapat & wawancara, terjadwal rapi.',
    desc: 'Video conference WOORK sendiri untuk rapat dan wawancara — terjadwal, dengan chat dan catatan rapat dalam satu ruang. Rapat selesai, keputusan dan tindak lanjutnya tetap tercatat rapi.',
    feats: [
      'Rapat video terjadwal langsung dari WOORK',
      'Chat & catatan rapat tersimpan di ruang yang sama',
      'Wawancara kandidat terjadwal dari Jobs',
    ],
    duty: 'Mengingatkan peserta sebelum rapat dan menjaga catatan rapat tetap rapi.',
    color: '#4db8ff',
    soft: 'rgba(77,184,255,.24)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#0b7fe0 0%,#074a86 48%,#021a33 100%)',
  },
  {
    name: 'Space',
    room: 'Gedungnya Sendiri',
    tag: 'Denah kantor, kehadiran tim terlihat.',
    desc: 'Ruang kerja virtual sekaligus pengelolaan tempat fisik — inilah gedung tempat semua ruang lain berada. Lihat siapa hadir di mana, sekali pandang.',
    feats: [
      'Denah kantor virtual dengan kehadiran tim',
      'Pengelolaan tempat & ruang fisik',
      'Semua ruang lain terhubung dalam satu gedung',
    ],
    duty: 'Menjaga resepsionis, menunjukkan siapa hadir di ruang mana, dan mengantar tamu ke tujuannya.',
    color: '#5ea0ff',
    soft: 'rgba(94,160,255,.24)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#1d5cff 0%,#0a2a7a 48%,#040e2e 100%)',
  },
  {
    name: 'Board',
    room: 'Papan Besar di Tengah Kantor',
    tag: 'Kinerja & progres, terlihat sekali pandang.',
    desc: 'Management visual untuk memantau kinerja dan progres: To Do, In Progress, Done. Hasil rapat dan target mengalir ke sini, bergerak sampai selesai.',
    feats: [
      'Papan To Do · In Progress · Done',
      'Target & hasil rapat mengalir jadi kartu',
      'Progres tim terpantau tanpa rapat status',
    ],
    duty: 'Memindahkan kartu yang selesai, mengingatkan yang macet, dan merangkum progres hari ini.',
    color: '#ff5c97',
    soft: 'rgba(255,92,151,.24)',
    bg: 'radial-gradient(120% 90% at 85% -10%,#e0216b 0%,#7a0f3d 48%,#2b0416 100%)',
  },
];

export const OFFICE_TASKS = [
  'WOO menjawab status lamaran tiap kandidat',
  'WOO mencatat absensi & mengingatkan PKWT',
  'WOO mengantar dokumen & mengingatkan yang belum tanda tangan',
  'WOO mengingatkan peserta & menjaga catatan rapat',
  'WOO mencatat kehadiran tim',
  'WOO memindahkan kartu tugas yang selesai',
];

export const HERO_TASKS = [
  'Menjawab status lamaran kandidat…',
  'Mencatat absensi pagi ini…',
  'Mengantar dokumen untuk ditandatangani…',
  'Mengingatkan peserta rapat…',
  'Membuatkan QRIS untuk pelanggan…',
  'Menjaga catatan rapat tetap rapi…',
  'Mengingatkan PKWT yang hampir habis…',
  'Memindahkan kartu ke Done…',
];

export interface DayRow {
  time: string;
  dot: string;
  dotBg: string;
  title: string;
  roomTag: string;
  roomColor: string;
  desc: string;
  goto: number | 'demo';
}

export const DAY_ROWS: DayRow[] = [
  {
    time: '07.55', dot: 'HR', dotBg: '#0e9f6e',
    title: 'Masuk kantor = absensi tercatat', roomTag: 'Ruang Personalia', roomColor: '#5eeaa0',
    desc: 'Tim menyapa WOO di WhatsApp, kehadiran langsung masuk data karyawan. Tak ada lagi rekap manual.',
    goto: 1,
  },
  {
    time: '08.10', dot: 'Jobs', dotBg: '#ff7a1a',
    title: 'Lamaran kasir masuk terpusat', roomTag: 'Ruang Rekrutmen', roomColor: '#ffb03d',
    desc: 'Lamaran terdata rapi per lowongan, dan WOO menjawab status ke tiap kandidat lewat WhatsApp.',
    goto: 0,
  },
  {
    time: '09.00', dot: 'Meet', dotBg: '#0b7fe0',
    title: 'Rapat mingguan dimulai', roomTag: 'Ruang Rapat', roomColor: '#7cc4ff',
    desc: 'Peserta bergabung ke ruang rapat WOORK; chat dan catatan rapat tersimpan di tempat yang sama.',
    goto: 3,
  },
  {
    time: '10.30', dot: 'Sign', dotBg: '#5b3df0',
    title: 'Perjanjian ditandatangani', roomTag: 'Ruang Legal', roomColor: '#b7a6ff',
    desc: 'Dokumen diantar WOO ke penandatangan; yang menunggu diingatkan, yang selesai tercatat sah.',
    goto: 2,
  },
  {
    time: '13.00', dot: 'Space', dotBg: '#1d5cff',
    title: 'Denah kantor terpantau', roomTag: 'Gedungnya', roomColor: '#7cc4ff',
    desc: 'Siapa hadir di ruang mana terlihat sekali pandang — virtual dan fisik dalam satu denah.',
    goto: 4,
  },
  {
    time: '16.30', dot: 'Board', dotBg: '#e0216b',
    title: 'Progres hari ini terbaca', roomTag: 'Papan Besar', roomColor: '#ff8fb8',
    desc: 'To Do, In Progress, Done — hasil rapat pagi sudah mengalir jadi kartu yang bergerak.',
    goto: 5,
  },
  {
    time: '21.00', dot: 'WOO', dotBg: '#25d366',
    title: 'Kantor tutup, WOO tetap siaga', roomTag: 'WhatsApp 24/7', roomColor: '#5eeaa0',
    desc: 'Pertanyaan pelanggan, status lamaran, sampai transaksi QRIS — dijawab dan dikerjakan WOO semalaman.',
    goto: 'demo',
  },
];

/* Demo WhatsApp — simulasi ilustrasi, jawaban disesuaikan kemampuan nyata. */
export interface DemoReply {
  q: string;
  /** HTML balasan (mini-card), sudah aman: konten statis dari file ini. */
  a: string;
}

export const DEMO_REPLIES: Record<string, DemoReply> = {
  absensi: {
    q: 'Absensi masuk',
    a: 'Siap, sudah saya catat! ⚔️<div class="mini"><b>✓ Absensi masuk tercatat</b><span class="ok">Tepat waktu</span><span> · masuk data HR, terlihat di denah Space.</span></div>Selamat bekerja — ada lagi yang bisa saya kerjakan?',
  },
  rapat: {
    q: 'Jadwal rapat hari ini',
    a: 'Hari ini ada <b>2 rapat</b> di Ruang Meet:<div class="mini"><b>09.00 — Rapat Mingguan Tim</b><span>5 peserta · ruang rapat WOORK sudah siap</span></div><div class="mini"><b>13.30 — Wawancara Kandidat Kasir</b><span>Dari lamaran Jobs · pengingat sudah saya kirim ke peserta</span></div>Mau saya ingatkan lagi 15 menit sebelumnya?',
  },
  sign: {
    q: 'Dokumen mana yang menunggu tanda tangan?',
    a: 'Ada <b>2 dokumen</b> menunggu di meja Sign:<div class="mini"><b>1. Perjanjian Kerja Sama — Mitra Outlet</b><span>Menunggu tanda tangan mitra · sudah saya ingatkan pagi ini</span></div><div class="mini"><b>2. Perpanjangan PKWT — 2 karyawan</b><span>Menunggu tanda tangan Anda</span></div>Mau saya kirimkan tautan tanda tangannya sekarang?',
  },
  lamaran: {
    q: 'Lamaran terbaru',
    a: 'Lamaran terbaru untuk lowongan <b>Kasir</b> sudah masuk terpusat:<div class="mini"><b>Rani Amelia</b><span>Pengalaman kasir 3 th · domisili dekat outlet · status: ditinjau</span></div><div class="mini"><b>Dimas Prasetyo</b><span>Retail 2 th · siap shift malam · status: baru</span></div><div class="mini"><b>Sinta Maharani</b><span>Lulusan baru · sertifikat pelayanan prima · status: baru</span></div>Status tiap kandidat sudah saya kabari lewat WhatsApp. Mau saya jadwalkan wawancaranya di Meet?',
  },
  kpi: {
    q: 'KPI bulan ini',
    a: 'Ini ringkasan KPI tim bulan ini:<div class="mini"><b>KPI tim: 86%</b><span class="ok">Naik dari bulan lalu</span><span> · kehadiran tepat waktu terjaga, kartu Done di Board bertambah.</span></div>Catatan: 2 PKWT berakhir bulan depan — sudah saya siapkan berkas perpanjangannya di Sign.',
  },
  qris: {
    q: 'Buat QRIS',
    a: 'QRIS-nya siap dipindai pelanggan:__QRIS__<div class="mini"><b>QRIS pembayaran dibuat</b><span>Transaksi tercatat otomatis — mode <b>Transact</b> saya yang menangani.</span></div><span style="color:rgba(233,242,248,.65);font-size:.82rem">(Pola QR di atas hanya ilustrasi simulasi.)</span>',
  },
};

export const DEMO_CHIPS: { key: string; label: string }[] = [
  { key: 'absensi', label: 'Absensi masuk' },
  { key: 'rapat', label: 'Jadwal rapat hari ini' },
  { key: 'sign', label: 'Dokumen mana yang menunggu tanda tangan?' },
  { key: 'lamaran', label: 'Lamaran terbaru' },
  { key: 'kpi', label: 'KPI bulan ini' },
  { key: 'qris', label: 'Buat QRIS' },
];

export function matchDemoCmd(text: string): string | null {
  const t = text.toLowerCase();
  if (/absen|masuk|hadir/.test(t)) return 'absensi';
  if (/rapat|jadwal|meeting|notulen/.test(t)) return 'rapat';
  if (/tanda tangan|dokumen|sign|ttd/.test(t)) return 'sign';
  if (/lamaran|kandidat|kasir|rekrut|jobs|lowongan/.test(t)) return 'lamaran';
  if (/kpi|kinerja|target/.test(t)) return 'kpi';
  if (/qris|bayar|transaksi/.test(t)) return 'qris';
  return null;
}
