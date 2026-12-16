'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Archive,
  ArrowRight,
  BarChart3,
  Bell,
  Bot,
  CalendarCheck,
  Check,
  Clock,
  Coins,
  FileCheck,
  GitBranch,
  Handshake,
  Inbox,
  Layers,
  MapPin,
  Megaphone,
  MessageCircle,
  MoonStar,
  PenLine,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
  UsersRound,
  Video,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import PricingCalculator, {
  type CatalogModule,
  type PricingCatalog,
} from '@/components/marketing/PricingCalculator';
import { Reveal, SecHead } from './shared';
import type { TrialCopy } from '@/lib/marketing/trial-copy';

/* Konten nyata landing WOORK saat ini, direstyle gaya Enam Dunia. */

const VALUES = [
  {
    icon: Layers,
    title: 'Semua modul dalam satu workspace',
    desc: 'CRM, HR, koperasi, emas, dan kantor virtual AI terpadu — tanpa berpindah aplikasi.',
  },
  {
    icon: ShieldCheck,
    title: 'Data terisolasi per tenant',
    desc: 'Setiap perusahaan punya database sendiri. Data Anda tidak pernah tercampur dengan tenant lain.',
  },
  {
    icon: FileCheck,
    title: 'Audit log lengkap',
    desc: 'Setiap aktivitas penting tercatat dan bisa ditelusuri kapan saja.',
  },
  {
    icon: MessageCircle,
    title: 'WhatsApp Business API resmi',
    desc: 'Terhubung lewat WhatsApp Business Cloud API resmi dari Meta, bukan jalur tidak resmi.',
  },
];

export function ValuesSection() {
  return (
    <section id="unggul" data-woo="Satu kantor, semua ruang terhubung.">
      <div className="wrap">
        <SecHead
          eyebrow="Kenapa satu kantor virtual"
          title={<>Bukan enam aplikasi.<br /><span className="hl">Satu alamat kerja.</span></>}
          desc="Space adalah gedung dan denahnya; produk lain adalah ruang-ruangnya. WOO yang menjaga pintunya, mengantar dokumennya, dan mengingat semuanya."
        />
        <div className="adv-grid">
          {VALUES.map((v, i) => (
            <Reveal key={v.title} delay={i * 0.07}>
              <article className="adv" style={{ height: '100%' }}>
                <div className="num">0{i + 1}</div>
                <h3>{v.title}</h3>
                <p>{v.desc}</p>
              </article>
            </Reveal>
          ))}
        </div>
        <div className="pillars">
          <Reveal>
            <article className="pillar p-people" style={{ height: '100%' }}>
              <h3>People</h3>
              <p>Mengutamakan manusia dan potensinya — teknologi yang melayani orangnya, bukan sebaliknya.</p>
              <span className="ghost" aria-hidden="true">P</span>
            </article>
          </Reveal>
          <Reveal delay={0.07}>
            <article className="pillar p-process" style={{ height: '100%' }}>
              <h3>Process</h3>
              <p>Kerja lebih terstruktur dan efektif — alur yang jelas dari lamaran sampai laporan.</p>
              <span className="ghost" aria-hidden="true">P</span>
            </article>
          </Reveal>
          <Reveal delay={0.14}>
            <article className="pillar p-progress" style={{ height: '100%' }}>
              <h3>Progress</h3>
              <p>Pertumbuhan nyata bersama — progres yang terlihat di papan, terasa di hasil.</p>
              <span className="ghost" aria-hidden="true">P</span>
            </article>
          </Reveal>
        </div>
        <Reveal>
          <p className="power-line">People <em>✦</em> Power <em>✦</em> Progress</p>
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------- modul ---------------------------------- */

const MODULE_META: Record<string, { icon: LucideIcon; desc: string }> = {
  tal: { icon: Users, desc: 'Kelola karyawan, absensi GPS, cuti, dan lembur dalam satu tempat.' },
  koperasi: { icon: Handshake, desc: 'Kelola anggota, simpanan, dan kegiatan koperasi Anda.' },
  emas: { icon: Coins, desc: 'Pantau harga emas dan simulasikan rencana tabungan emas.' },
  islami: { icon: MoonStar, desc: 'Jadwal salat, pengingat ibadah, dan fitur Islami untuk tim.' },
  kantor: { icon: Bot, desc: 'Kantor virtual 3D dengan 16 agen AI yang bekerja untuk Anda.' },
};

/** Rp300.000 -> "Rp300rb", Rp1.250.000 -> "Rp1,25jt". */
function rpSingkat(n: number): string {
  if (n >= 1_000_000) {
    const jt = n / 1_000_000;
    return `Rp${Number.isInteger(jt) ? jt : jt.toLocaleString('id-ID')}jt`;
  }
  return `Rp${n / 1000}rb`;
}

export function ModulesSection({ modules }: { modules: CatalogModule[] }) {
  return (
    <section id="modul" data-woo="Pilih ruang yang kantor Anda butuhkan.">
      <div className="wrap">
        <SecHead
          eyebrow="Modul berbayar"
          title={<>Tambah modul sesuai<br /><span className="hl">kebutuhan bisnis</span> Anda</>}
          desc="Mulai dari paket dasar, lalu aktifkan modul yang Anda butuhkan. Setiap modul ditagih per bulan dan bisa digabung dalam satu langganan."
        />
        <div className="grid-3">
          {modules.map((m, i) => {
            const meta = MODULE_META[m.moduleKey] ?? {
              icon: Sparkles,
              desc: 'Modul tambahan untuk workspace Anda.',
            };
            const Icon = meta.icon;
            return (
              <Reveal key={m.id} delay={(i % 3) * 0.07}>
                <article className="glass-card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <span className="ic"><Icon size={22} aria-hidden /></span>
                  <h3>{m.name}</h3>
                  <p style={{ flex: 1 }}>{meta.desc}</p>
                  <p className="module-price">
                    {rpSingkat(m.monthlyPrice)} <small>/ bulan</small>
                  </p>
                  <p className="module-year">atau {rpSingkat(m.yearlyPrice)} / tahun</p>
                </article>
              </Reveal>
            );
          })}
          <Reveal delay={0.14}>
            <a
              href="#harga"
              className="glass-card"
              style={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                textDecoration: 'none',
                color: 'inherit',
                borderStyle: 'dashed',
              }}
            >
              <h3 style={{ marginTop: 0 }}>Hitung paket Anda sendiri</h3>
              <p>
                Pilih jumlah pengguna, storage, dan modul — total langsung terhitung beserta PPN.
              </p>
              <span
                style={{
                  marginTop: 16,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  fontWeight: 800,
                  color: 'var(--world)',
                }}
              >
                Buka kalkulator harga <ArrowRight size={17} aria-hidden />
              </span>
            </a>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------- fitur ---------------------------------- */

const FEATURES = [
  { icon: Inbox, title: 'Omnichannel Inbox', desc: 'Semua chat WhatsApp, Instagram, dan Facebook masuk ke satu kotak masuk yang rapi.' },
  { icon: Users, title: 'CRM', desc: 'Kelola data pelanggan, riwayat percakapan, dan pembelian dalam satu profil terpadu.' },
  { icon: Target, title: 'Lead Management', desc: 'Pantau setiap prospek dari baru hingga closing dengan pipeline yang jelas.' },
  { icon: MessageCircle, title: 'WhatsApp Integration', desc: 'Hubungkan nomor WhatsApp Business resmi dan balas pelanggan tanpa ganti aplikasi.' },
  { icon: Zap, title: 'Automation', desc: 'Woo, asisten otomatis WOORK, menjawab pertanyaan umum dan mencatat lead 24/7.' },
  { icon: Megaphone, title: 'Broadcast', desc: 'Kirim pesan massal tertarget ke ribuan pelanggan dengan template resmi WhatsApp.' },
  { icon: UsersRound, title: 'Team Collaboration', desc: 'Bagi tugas, serahkan percakapan, dan kolaborasi dengan tim dalam satu workspace.' },
  { icon: BarChart3, title: 'Reporting', desc: 'Pantau performa tim, respons chat, dan konversi penjualan lewat dashboard analitik.' },
];

export function FeaturesSection() {
  return (
    <section id="fitur" data-woo="Semua fitur ini satu alamat dengan saya.">
      <div className="wrap">
        <SecHead
          eyebrow="Fitur"
          title={<>Semua yang tim Anda <span className="hl">butuhkan</span></>}
          desc="Satu platform terpadu untuk percakapan, penjualan, dan kolaborasi tim — tanpa berpindah aplikasi."
        />
        <div className="grid-4">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 4) * 0.06}>
              <article className="glass-card" style={{ height: '100%' }}>
                <span className="ic"><f.icon size={22} aria-hidden /></span>
                <h3>{f.title}</h3>
                <p>{f.desc}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------- omnichannel inbox ----------------------------- */

function Avatar({ name, size = 34, bg = '#1d7fe0' }: { name: string; size?: number; bg?: string }) {
  const initials = name
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      style={{
        flex: 'none',
        width: size,
        height: size,
        borderRadius: '50%',
        background: bg,
        color: '#fff',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 800,
        fontSize: size * 0.36,
      }}
    >
      {initials}
    </span>
  );
}

function InboxVisual() {
  const chats = [
    { n: 'Bu Sari', p: 'Toko kue, mau terima pesanan online', t: '09.57', badge: 'Woo menangani', tone: 'green', active: true, bg: '#ff7a1a' },
    { n: 'Pak Andi', p: 'Kalau beli 20 unit ada diskon?', t: '09.12', badge: 'Menunggu tim', tone: 'amber', active: false, bg: '#0e9f6e' },
    { n: 'Bu Rina', p: 'Saya sudah transfer ya', t: '08.47', badge: 'Woo menangani', tone: 'green', active: false, bg: '#5b3df0' },
  ];
  const bubbles: { from: 'customer' | 'agent'; text: string; time: string }[] = [
    { from: 'customer', text: 'Halo, saya mau tanya paket Pro', time: '09.42' },
    { from: 'agent', text: 'Halo Bu Sari! Paket Pro cocok untuk usaha yang sedang berkembang. Boleh tahu usaha ibu apa?', time: '09.43' },
    { from: 'customer', text: 'Toko kue, mau terima pesanan online', time: '09.57' },
    { from: 'agent', text: 'Siap, saya catat ya, Bu. Ada target anggaran per bulan?', time: '09.58' },
  ];
  return (
    <div className="inbox-mock" aria-label="Contoh tampilan inbox WOORK">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e3ebfa', padding: '13px 16px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#5a6f96', fontSize: '.86rem', fontWeight: 600 }}>
          <Search size={16} aria-hidden /> Cari nama atau pesan
        </span>
        <Bell size={16} color="#5a6f96" aria-hidden />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', }} className="inbox-mock-grid">
        <div style={{ padding: 12, display: 'grid', gap: 4 }}>
          {chats.map((c) => (
            <div
              key={c.n}
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'center',
                padding: 10,
                borderRadius: 14,
                background: c.active ? '#eaf4ff' : 'transparent',
              }}
            >
              <Avatar name={c.n} bg={c.bg} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <b style={{ fontSize: '.88rem' }}>{c.n}</b>
                  <span style={{ fontSize: '.7rem', color: '#8496ba', fontWeight: 700 }}>{c.t}</span>
                </div>
                <p style={{ margin: 0, fontSize: '.78rem', color: '#5a6f96', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.p}</p>
                <span className={`badge ${c.tone}`} style={{ marginTop: 4 }}>{c.badge}</span>
              </div>
            </div>
          ))}
        </div>
        <div style={{ background: '#f2f6ff', padding: 16, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <b style={{ fontSize: '.95rem' }}>Bu Sari</b>
              <div style={{ fontSize: '.76rem', color: '#5a6f96', fontWeight: 600 }}>WhatsApp, tahap Terkualifikasi</div>
            </div>
            <span style={{ border: '1.5px solid #d7e4fb', background: '#fff', borderRadius: 999, padding: '7px 14px', fontSize: '.8rem', fontWeight: 800 }}>Ambil alih</span>
          </div>
          <div style={{ display: 'grid', gap: 9 }}>
            {bubbles.map((b, i) => (
              <Reveal key={i} delay={i * 0.12}>
                <div style={{ display: 'flex', justifyContent: b.from === 'agent' ? 'flex-end' : 'flex-start' }}>
                  <div
                    style={{
                      maxWidth: '86%',
                      padding: '9px 13px 6px',
                      borderRadius: b.from === 'agent' ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                      background: b.from === 'agent' ? '#1d7fe0' : '#fff',
                      color: b.from === 'agent' ? '#fff' : '#12234d',
                      fontSize: '.86rem',
                      lineHeight: 1.45,
                      boxShadow: '0 4px 12px rgba(18,35,77,.08)',
                    }}
                  >
                    {b.text}
                    <span style={{ display: 'block', textAlign: 'right', fontSize: '.66rem', opacity: 0.65, marginTop: 3, fontWeight: 700 }}>{b.time}</span>
                  </div>
                </div>
              </Reveal>
            ))}
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 2 }}>
              <span className="badge green">Lead tercatat: Bu Sari, tahap Terkualifikasi</span>
            </div>
          </div>
          <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 9, background: '#fff', border: '1.5px solid #e3ebfa', borderRadius: 999, padding: '11px 16px' }}>
            <span style={{ flex: 1, color: '#8496ba', fontSize: '.86rem', fontWeight: 600 }}>Tulis pesan...</span>
            <Send size={16} color="#1d7fe0" aria-hidden />
          </div>
        </div>
      </div>
      <style>{`@media(min-width:640px){.enam-dunia .inbox-mock-grid{grid-template-columns:minmax(0,.9fr) minmax(0,1.3fr)!important}}`}</style>
    </div>
  );
}

export function ProdukSection() {
  return (
    <section id="produk" data-woo="Chat pelanggan masuk ke satu kotak, saya bantu jaga.">
      <div className="wrap split">
        <Reveal>
          <span className="eyebrow">Omnichannel Inbox</span>
          <h2 style={{ fontFamily: 'var(--font-d)', fontWeight: 800, letterSpacing: '-.015em', lineHeight: 1.02, fontSize: 'clamp(2.1rem,5.6vw,3.6rem)', margin: '14px 0 12px' }}>
            Semua percakapan dalam <span style={{ color: 'var(--world)' }}>satu tempat</span>
          </h2>
          <p style={{ color: 'var(--ink-dim)', fontSize: '1.06rem', margin: 0, maxWidth: '38em' }}>
            Berhenti berpindah aplikasi. WhatsApp, Instagram, dan Facebook tampil dalam satu daftar
            percakapan. Woo, asisten otomatis WOORK, menangani chat rutin dan hanya menyerahkan ke
            tim saat dibutuhkan.
          </p>
          <ul className="check-list">
            {[
              'Badge status jelas: Woo menangani atau menunggu tim',
              'Serah terima percakapan ke agen dalam satu klik',
              'Panel pelanggan otomatis terisi dari percakapan',
            ].map((t) => (
              <li key={t}>
                <span className="ck"><Check size={13} aria-hidden /></span>
                {t}
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal delay={0.1}>
          <InboxVisual />
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------- pipeline -------------------------------- */

export function PipelineSection() {
  const cols = [
    { title: 'Baru', tone: 'blue', cards: [{ n: 'Dewi', v: 'Rp2,5 jt', bg: '#ff7a1a' }, { n: 'Toko Berkah', v: 'Rp4 jt', bg: '#0e9f6e' }] },
    { title: 'Dihubungi', tone: 'amber', cards: [{ n: 'Pak Joko', v: 'Rp7,5 jt', bg: '#5b3df0' }] },
    { title: 'Terkualifikasi', tone: 'violet', cards: [{ n: 'Bu Sari', v: 'Rp12 jt', bg: '#ff7a1a' }, { n: 'Pak Andi', v: 'Rp30 jt', bg: '#0b7fe0' }] },
    { title: 'Menang', tone: 'green', cards: [{ n: 'Bu Rina', v: 'Rp9 jt', bg: '#e0216b' }] },
  ];
  return (
    <section data-woo="Prospek bergerak tahap demi tahap di papan ini.">
      <div className="wrap">
        <SecHead
          eyebrow="CRM & Pipeline"
          title={<>Bangun proses penjualan yang<br /><span className="hl">lebih terstruktur</span></>}
          desc="Seret prospek antar tahap, catat setiap interaksi, dan jangan pernah kehilangan follow up lagi."
        />
        <div className="pipe-grid" role="list" aria-label="Pipeline penjualan">
          {cols.map((col, ci) => (
            <Reveal key={col.title} delay={ci * 0.08}>
              <div className="pipe-col" role="listitem" style={{ height: '100%' }}>
                <h4>
                  {col.title}
                  <span className={`badge ${col.tone}`}>{col.cards.length}</span>
                </h4>
                {col.cards.map((c) => (
                  <div key={c.n} className="pipe-card">
                    {c.n}
                    <span className="val">
                      {c.v}
                      <Avatar name={c.n} size={26} bg={c.bg} />
                    </span>
                  </div>
                ))}
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------- automation ------------------------------- */

export function AutomationSection() {
  const nodes = [
    { icon: Zap, label: 'Trigger', title: 'Pesan masuk', desc: 'Pelanggan mengirim chat' },
    { icon: GitBranch, label: 'Condition', title: 'Berisi kata "harga"', desc: 'Cek maksud pesan' },
    { icon: Send, label: 'Action', title: 'Kirim info paket', desc: 'Balas otomatis + catat lead' },
  ];
  return (
    <section data-woo="Alur otomatisnya saya yang jalankan.">
      <div className="wrap" style={{ maxWidth: 980 }}>
        <SecHead
          eyebrow="Automation"
          title={<>Automasi pekerjaan <span className="hl">repetitif</span></>}
          desc="Susun alur kerja tanpa coding: tentukan pemicu, kondisi, dan aksi. Woo mengerjakannya untuk Anda."
        />
        <Reveal>
          <div className="auto-flow">
            {nodes.map((n, i) => (
              <div key={n.label} style={{ display: 'contents' }}>
                <div className="auto-node">
                  <span className="ic"><n.icon size={22} aria-hidden /></span>
                  <p className="lab">{n.label}</p>
                  <h4>{n.title}</h4>
                  <p>{n.desc}</p>
                </div>
                {i < nodes.length - 1 && (
                  <span className="auto-arrow" aria-hidden="true">
                    <ArrowRight size={26} />
                  </span>
                )}
              </div>
            ))}
          </div>
          <p
            style={{
              marginTop: 22,
              textAlign: 'center',
              color: 'var(--ink-dim)',
              fontWeight: 600,
              background: 'rgba(6,18,48,.42)',
              border: '1px solid var(--line)',
              borderRadius: 16,
              padding: '14px 18px',
            }}
          >
            Jika pesan tidak cocok dengan kondisi apapun, percakapan otomatis diteruskan ke tim dengan konteks lengkap.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------- analytics -------------------------------- */

export function AnalyticsSection() {
  const reduced = useReducedMotion();
  const bars = [42, 68, 55, 80, 64, 92, 74];
  const days = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  const stats = [
    { label: 'Rata-rata respons', value: '1 mnt 24 dtk', note: '12% lebih cepat dari minggu lalu', icon: Clock },
    { label: 'Pesan ditangani Woo', value: '86%', note: 'Tanpa campur tangan tim', icon: Bot },
    { label: 'Audit tercatat', value: '1.647', note: 'Rantai data terverifikasi utuh', icon: ShieldCheck },
  ];
  return (
    <section id="solusi" data-woo="Performa tim terpantau dari sini.">
      <div className="wrap">
        <SecHead
          eyebrow="Reporting"
          title={<>Pantau <span className="hl">performa tim</span></>}
          desc="Lihat volume percakapan, kecepatan respons, dan konversi — semua terukur dalam satu dashboard."
        />
        <div className="grid-3">
          {stats.map((s, i) => (
            <Reveal key={s.label} delay={i * 0.07}>
              <article className="glass-card" style={{ height: '100%' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, color: 'var(--ink-dim)', fontSize: '.92rem' }}>{s.label}</span>
                  <s.icon size={19} color="var(--world)" aria-hidden />
                </div>
                <p className="stat-big">{s.value}</p>
                <p style={{ marginTop: 6 }}>{s.note}</p>
              </article>
            </Reveal>
          ))}
        </div>
        <Reveal delay={0.1}>
          <div className="glass-card" style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <h3 style={{ margin: 0 }}>Percakapan minggu ini</h3>
              <span className="badge green">+18% vs minggu lalu</span>
            </div>
            <div className="bars" role="img" aria-label="Grafik batang percakapan per hari">
              {bars.map((h, i) => (
                <div key={days[i]} className="col">
                  <motion.div
                    className="bar"
                    initial={reduced ? false : { height: 0 }}
                    whileInView={{ height: `${h}%` }}
                    viewport={{ once: true, margin: '-10% 0px' }}
                    transition={{ duration: 0.9, delay: i * 0.07, ease: [0.2, 0.8, 0.2, 1] }}
                    style={reduced ? { height: `${h}%` } : undefined}
                  />
                  <span className="d">{days[i]}</span>
                </div>
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------- pricing --------------------------------- */

const INCLUDED = [
  { icon: Inbox, label: 'Inbox omnichannel' },
  { icon: Users, label: 'CRM & pipeline' },
  { icon: Megaphone, label: 'Broadcast' },
  { icon: Zap, label: 'Automasi Woo' },
  { icon: PenLine, label: 'E-Sign' },
  { icon: Archive, label: 'E-Arsip' },
  { icon: Video, label: 'WOORK MEET' },
  { icon: MapPin, label: 'Absensi GPS' },
  { icon: CalendarCheck, label: 'Kalender Kerja' },
];

export function PricingSection({ catalog }: { catalog: PricingCatalog }) {
  return (
    <section id="harga" data-woo="Hitung paketnya, saya temani.">
      <div className="wrap">
        <SecHead
          eyebrow="Harga"
          title={<>Harga transparan,<br /><span className="hl">hitung sesuai kebutuhan</span> Anda</>}
          desc="Tidak ada paket tersembunyi: pilih jumlah pengguna, storage, dan modul — total beserta PPN langsung terlihat. Semua harga diambil dari katalog resmi WOORK."
        />
        <Reveal>
          <p style={{ textAlign: 'center', fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase', fontSize: '.8rem', color: 'var(--ink-faint)', margin: '0 0 14px' }}>
            Semua paket sudah termasuk
          </p>
          <ul className="included-chips">
            {INCLUDED.map((f) => (
              <li key={f.label}>
                <f.icon size={15} aria-hidden /> {f.label}
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal delay={0.08}>
          <div className="pricing-panel">
            <PricingCalculator catalog={catalog} />
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ----------------------------------- faq ----------------------------------- */

function faqsFor(copy: TrialCopy) {
  return [
  {
    q: 'Apakah WOORK menggunakan WhatsApp Business API resmi?',
    a: 'Ya. WOORK terhubung melalui WhatsApp Business Cloud API resmi dari Meta, sehingga nomor bisnis Anda aman, terverifikasi, dan mendukung template pesan broadcast resmi.',
  },
  {
    q: 'Channel apa saja yang didukung?',
    a: 'WOORK mendukung WhatsApp, Instagram Direct Message, Facebook Messenger, dan Website Chat. Semua pesan dari channel tersebut masuk ke satu inbox terpadu.',
  },
  {
    q: 'Apakah data perusahaan saya aman?',
    a: 'Keamanan adalah prioritas kami. Setiap perusahaan (tenant) punya database sendiri yang terisolasi, akses dilindungi role & permission, dan setiap aktivitas penting tercatat di audit log yang tidak bisa diubah.',
  },
  {
    q: 'Bisakah saya mencoba sebelum berlangganan?',
    a: copy.faqAnswer,
  },
  {
    q: 'Apakah WOORK cocok untuk tim besar?',
    a: 'Sangat cocok. Tier pengguna tersedia sampai 500 pengguna — lebih dari itu ada harga khusus — dengan role bertingkat (Owner, Admin, Supervisor, Agent, Viewer), assignment percakapan, dan laporan performa tim.',
  },
  ];
}

export function FaqSection({ copy }: { copy: TrialCopy }) {
  return (
    <section id="faq" data-woo="Ada yang mau ditanyakan? Saya jawab." aria-label="Pertanyaan umum">
      <div className="wrap">
        <SecHead
          eyebrow="FAQ"
          title={<>Pertanyaan yang<br /><span className="hl">sering diajukan</span></>}
          desc="Tidak menemukan jawaban? Hubungi tim kami, kami siap membantu."
        />
        <Reveal className="faq">
          {faqsFor(copy).map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <div className="a"><p>{f.a}</p></div>
            </details>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------- final cta -------------------------------- */

export function FinalCta({ copy }: { copy: TrialCopy }) {
  return (
    <section className="closing" data-woo="Sampai jumpa di kantor virtual!">
      <div className="wrap">
        <Reveal>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="woo-final"
            src="/images/woo/woo-transaksi.webp"
            width={848}
            height={900}
            alt="WOO mengacungkan jempol sambil memegang papan bertuliskan Transaksi Berhasil"
            loading="lazy"
          />
          <h2>Ask WOO.<br /><em>Get Things Done.</em></h2>
          <p>
            Enam ruang, satu kantor virtual, satu asisten yang tidak pernah tidur.{' '}
            {copy.enabled
              ? 'Mulai trial 30 hari gratis dan rasakan hari kerja yang lebih ringan.'
              : 'Daftar sekarang dan rasakan hari kerja yang lebih ringan.'}
          </p>
          <Link
            href="/register"
            className="btn btn-primary"
            style={{ fontSize: '1.08rem', padding: '16px 32px', minHeight: 56 }}
          >
            {copy.enabled ? 'Mulai Trial 30 Hari Gratis →' : 'Daftar Sekarang →'}
          </Link>
          <p className="hero-note" style={{ marginTop: 18 }}>
            Tanpa kartu kredit · workspace aktif dalam hitungan menit
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------- footer --------------------------------- */

export function LandingFooter() {
  const cols = [
    {
      title: 'Produk',
      links: [
        { label: 'Omnichannel Inbox', href: '#produk' },
        { label: 'Fitur', href: '#fitur' },
        { label: 'Modul', href: '#modul' },
        { label: 'Harga', href: '#harga' },
      ],
    },
    {
      title: 'Perusahaan',
      links: [
        { label: 'Tentang Kami', href: '#tentang' },
        { label: 'Lowongan Kerja', href: '/jobs' },
        { label: 'Masuk', href: '/login' },
      ],
    },
    {
      title: 'Bantuan',
      links: [
        { label: 'Pertanyaan Umum', href: '#faq' },
        { label: 'Harga', href: '#harga' },
        { label: 'Daftar', href: '/register' },
        { label: 'Daftar (wizard 5 langkah)', href: '/daftar-perusahaan' },
        { label: 'Syarat & Ketentuan', href: '/syarat-ketentuan' },
        { label: 'Kebijakan Privasi', href: '/kebijakan-privasi' },
      ],
    },
  ];
  return (
    <footer id="tentang">
      <div className="wrap">
        <div className="foot-grid">
          <a className="logo" href="#atas" aria-label="WOORK.id — ke atas">
            w<span className="oo">oo</span>rk<b>.id</b>
          </a>
          <nav className="foot-links" aria-label="Tautan kaki halaman">
            <a href="#dunia">Enam Dunia</a>
            <a href="#kantor">Kantor Virtual</a>
            <a href="#sehari">Satu Hari Kerja</a>
            <a href="#demo">Demo WOO</a>
            <a href="#harga">Harga</a>
            <a href="#faq">FAQ</a>
          </nav>
        </div>
        <p className="foot-big">WORK MOVE<br />LIVE <b>BETTER</b></p>
        <p className="foot-tag">People ✦ Power ✦ Progress — Jobs · HR · Sign · Meet · Space · Board</p>
        <div className="foot-cols">
          <div>
            <p style={{ margin: 0, color: 'var(--ink-dim)', maxWidth: '30em' }}>
              Platform operasional bisnis terpadu untuk perusahaan Indonesia — CRM omnichannel, HR,
              koperasi, emas, dan kantor virtual AI dalam satu workspace.
            </p>
          </div>
          {cols.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <h4>{c.title}</h4>
              <ul>
                {c.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href}>{l.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="foot-bottom">
          <span>© 2026 WOORK. Seluruh hak cipta dilindungi.</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <ShieldCheck size={16} aria-hidden /> Data Anda aman &amp; terenkripsi
          </span>
        </div>
      </div>
    </footer>
  );
}
