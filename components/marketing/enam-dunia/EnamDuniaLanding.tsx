'use client';

import './enam-dunia.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check, Menu, Play, X } from 'lucide-react';
import type { PricingCatalog } from '@/components/marketing/PricingCalculator';
import { trialCopy } from '@/lib/marketing/trial-copy';
import { HERO_TASKS, WORLDS } from './data';
import { CountUp } from './shared';
import WorldStage from './WorldStage';
import OfficeMap from './OfficeMap';
import { DayTimeline, WooDemo } from './DayDemo';
import {
  AnalyticsSection,
  AutomationSection,
  FaqSection,
  FeaturesSection,
  FinalCta,
  LandingFooter,
  ModulesSection,
  PipelineSection,
  PricingSection,
  ProdukSection,
  ValuesSection,
} from './RealSections';

const NAV_LINKS = [
  { label: 'Enam Dunia', href: '#dunia' },
  { label: 'Kantor Virtual', href: '#kantor' },
  { label: 'Satu Hari', href: '#sehari' },
  { label: 'Demo WOO', href: '#demo' },
  { label: 'Harga', href: '#harga' },
  { label: 'FAQ', href: '#faq' },
];

const HERO_STATS = [
  { value: 5, label: 'modul berbayar' },
  { value: 7, label: 'tier pengguna' },
  { value: 6, label: 'pilihan storage' },
  { value: 3, label: 'channel chat' },
];

interface Petal {
  size: number;
  left: number;
  duration: number;
  delay: number;
  opacity: number;
}

export default function EnamDuniaLanding({ catalog }: { catalog: PricingCatalog }) {
  const copy = trialCopy(catalog.trialEnabled);
  const reduced = useReducedMotion();
  const [current, setCurrent] = useState(0);
  const [slashKey, setSlashKey] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [taskI, setTaskI] = useState(0);
  const [taskSwap, setTaskSwap] = useState(false);
  const [heroDash, setHeroDash] = useState(0);
  const [petals, setPetals] = useState<Petal[]>([]);
  const [companionTask, setCompanionTask] = useState('Siap menyambut di pintu kantor!');
  const rootRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(0);

  const doSlash = useCallback(() => {
    if (reduced) return;
    setSlashKey((k) => k + 1);
  }, [reduced]);

  const onWorld = useCallback(
    (i: number) => {
      const next = ((i % WORLDS.length) + WORLDS.length) % WORLDS.length;
      if (next === currentRef.current) return;
      currentRef.current = next;
      doSlash();
      setCurrent(next);
    },
    [doSlash]
  );

  /* Kelopak sakura — dibuat setelah mount agar tidak mismatch hydration. */
  useEffect(() => {
    if (reduced) return;
    setPetals(
      Array.from({ length: 14 }, () => ({
        size: 9 + Math.random() * 11,
        left: Math.random() * 100,
        duration: 9 + Math.random() * 9,
        delay: -Math.random() * 14,
        opacity: 0.45 + Math.random() * 0.45,
      }))
    );
  }, [reduced]);

  /* Tugas WOO di gelembung hero berganti berkala. */
  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => {
      setTaskSwap(true);
      setTimeout(() => {
        setTaskI((i) => (i + 1) % HERO_TASKS.length);
        setTaskSwap(false);
      }, 260);
    }, 2900);
    return () => clearInterval(t);
  }, [reduced]);

  /* WOO pendamping: teks mengikuti seksi yang sedang terlihat. */
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            const t = en.target.getAttribute('data-woo');
            if (t) setCompanionTask(t);
          }
        });
      },
      { rootMargin: '-38% 0px -45% 0px' }
    );
    root.querySelectorAll('[data-woo]').forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);

  const world = WORLDS[current];
  const rootStyle = useMemo(
    () =>
      ({
        '--world': world.color,
        '--world-soft': world.soft,
      }) as React.CSSProperties,
    [world]
  );

  const heroRows = [
    { text: 'Work', cls: '' },
    { text: 'Move', cls: 'move' },
    { text: 'Live', cls: 'better' },
    { text: 'Better', cls: 'better' },
  ];

  return (
    <div className="enam-dunia" ref={rootRef} style={rootStyle}>
      {/* latar dunia yang berganti warna (crossfade dua lapis) */}
      {WORLDS.map((w, i) => (
        <div
          key={w.name}
          className="bg-layer"
          aria-hidden="true"
          style={{ background: w.bg, opacity: i === current ? 1 : 0 }}
        />
      ))}
      <div className="bg-grid" aria-hidden="true" />
      <div className="bg-glow" aria-hidden="true" />
      {slashKey > 0 && (
        <div key={slashKey} className="slash go" aria-hidden="true">
          <i /><i /><i />
        </div>
      )}
      {petals.map((p, i) => (
        <span
          key={i}
          className="petal"
          aria-hidden="true"
          style={{
            width: p.size,
            height: p.size,
            left: `${p.left}vw`,
            animationDuration: `${p.duration}s`,
            animationDelay: `${p.delay}s`,
            opacity: p.opacity,
          }}
        />
      ))}

      <header className="topbar">
        <div className="wrap topbar-in">
          <a className="logo" href="#atas" aria-label="WOORK.id — ke atas">
            w<span className="oo">oo</span>rk<b>.id</b>
          </a>
          <nav className="topnav" aria-label="Navigasi utama">
            {NAV_LINKS.map((l) => (
              <a key={l.href} className="nav-link" href={l.href}>
                {l.label}
              </a>
            ))}
            <Link className="btn btn-ghost" href="/login">
              Masuk
            </Link>
            <Link className="btn btn-primary" href="/register">
              {copy.ctaShort}
            </Link>
            <button
              type="button"
              className="menu-btn"
              aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
            </button>
          </nav>
        </div>
        {menuOpen && (
          <nav className="wrap mobile-menu" aria-label="Menu seluler">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setMenuOpen(false)}>
                {l.label}
              </a>
            ))}
            <Link href="/login" onClick={() => setMenuOpen(false)}>
              Masuk ke Workspace
            </Link>
            <Link href="/register" onClick={() => setMenuOpen(false)}>
              {copy.cta}
            </Link>
          </nav>
        )}
      </header>

      <main id="atas">
        {/* ================= HERO ================= */}
        <section className="hero" data-woo="Siap menyambut di pintu kantor!">
          <div className="wrap hero-grid">
            <div>
              <span className="eyebrow">Enam produk · Satu kantor virtual</span>
              <h1 className="display" aria-label="Work Move Live Better">
                {heroRows.map((row, i) => (
                  <span className="row" key={row.text}>
                    <motion.span
                      className={row.cls}
                      initial={reduced ? false : { y: '112%' }}
                      animate={{ y: 0 }}
                      transition={{ duration: 0.95, delay: 0.1 + i * 0.13, ease: [0.16, 1, 0.3, 1] }}
                    >
                      {row.text}
                    </motion.span>
                  </span>
                ))}
              </h1>
              <motion.div
                initial={reduced ? false : { y: 26, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.8, delay: 0.45, ease: [0.2, 0.9, 0.25, 1] }}
              >
                <p className="hero-sub">
                  <strong>Satu Ekosistem, Banyak Solusi untuk Masa Depan Kerja yang Lebih Baik.</strong>{' '}
                  WOORK menyatukan CRM omnichannel (WhatsApp, Instagram, Facebook), HR, koperasi,
                  emas, dan kantor virtual AI dalam satu workspace — enam ruang dalam satu kantor
                  virtual, dan <strong>WOO</strong> resepsionisnya: sigap, secepat kilat, siaga di
                  WhatsApp 24/7.
                </p>
                <div className="hero-cta">
                  <Link className="btn btn-primary" href="/register">
                    {copy.cta} <ArrowRight size={18} aria-hidden />
                  </Link>
                  <Link className="btn btn-ghost" href="/login">
                    <Play size={17} aria-hidden /> Masuk ke Workspace
                  </Link>
                </div>
                <ul className="hero-points">
                  {copy.trustPoints.map((t) => (
                    <li key={t}>
                      <Check size={17} aria-hidden /> {t}
                    </li>
                  ))}
                </ul>
              </motion.div>
            </div>

            <motion.div
              className="woo-stage"
              initial={reduced ? false : { x: 70, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              transition={{ duration: 1, delay: 0.3, ease: [0.2, 0.9, 0.25, 1] }}
            >
              <div className="woo-ring" aria-hidden="true" />
              <div className={`speedlines${heroDash > 0 ? ' go' : ''}`} key={`speed-${heroDash}`} aria-hidden="true">
                <i style={{ top: '8%', width: '55%' }} />
                <i style={{ top: '26%', width: '75%' }} />
                <i style={{ top: '48%', width: '48%' }} />
                <i style={{ top: '70%', width: '68%' }} />
                <i style={{ top: '88%', width: '40%' }} />
              </div>
              <div className="speech" aria-live="polite">
                <small>WOO sedang bekerja</small>
                <span className={`task${taskSwap ? ' swap' : ''}`}>{HERO_TASKS[taskI]}</span>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={`woo-${heroDash}`}
                className={`woo-hero${heroDash > 0 && !reduced ? ' dash' : ''}`}
                src="/images/woo/woo-sapa.webp"
                width={797}
                height={900}
                fetchPriority="high"
                alt="WOO, gurita biru AI agent WOORK.id memakai headset dan hoodie, memegang ponsel"
                title="Ketuk WOO!"
                onClick={() => {
                  doSlash();
                  if (!reduced) setHeroDash((d) => d + 1);
                  setTaskI((i) => (i + 1) % HERO_TASKS.length);
                }}
              />
              <span className="orbit-chip chip-a"><span className="dot" />WhatsApp AI 24/7</span>
              <span className="orbit-chip chip-b"><span className="dot" />Absensi · QRIS · E-Sign</span>
              <span className="orbit-chip chip-c"><span className="dot" />CRM &amp; laporan</span>
            </motion.div>
          </div>

          <div className="wrap">
            <dl className="hero-stats">
              {HERO_STATS.map((s) => (
                <div key={s.label}>
                  <dt className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                    {s.label}
                  </dt>
                  <dd className="v" style={{ margin: 0 }}>
                    <CountUp value={s.value} />
                    <em>.</em>
                  </dd>
                  <dd className="l" style={{ margin: 0 }}>{s.label}</dd>
                </div>
              ))}
            </dl>
            <div className="scroll-hint">
              <span className="clock">07.55</span>
              <span>Gulir ke bawah — satu hari kerja di kantor virtual ini dimulai.</span>
              <span className="bar" aria-hidden="true" />
            </div>
          </div>
        </section>

        <div className="marquee" aria-hidden="true">
          <div className="marquee-track">
            {[0, 1].map((n) => (
              <span key={n}>
                Jobs <em>✦</em> HR <em>✦</em> Sign <em>✦</em> Meet <em>✦</em> Space <em>✦</em> Board{' '}
                <em>✦</em> Ask WOO. Get Things Done. <em>✦</em>
              </span>
            ))}
          </div>
        </div>

        <WorldStage current={current} onWorld={onWorld} />
        <OfficeMap current={current} onWorld={onWorld} />
        <DayTimeline onWorld={onWorld} />
        <WooDemo onSlash={doSlash} />
        <ValuesSection />
        <ModulesSection modules={catalog.modules} />
        <FeaturesSection />
        <ProdukSection />
        <PipelineSection />
        <AutomationSection />
        <AnalyticsSection />
        <PricingSection catalog={catalog} />
        <FaqSection copy={copy} />
        <FinalCta copy={copy} />
      </main>

      <LandingFooter />

      <button
        type="button"
        className="companion"
        aria-label="WOO pendamping — ketuk untuk ke demo WhatsApp"
        onClick={() => {
          doSlash();
          document.getElementById('demo')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/woo/woo-sapa.webp" alt="" loading="lazy" />
        <span>
          <small>WOO · siaga 24/7</small>
          <span>{companionTask}</span>
        </span>
      </button>
    </div>
  );
}
