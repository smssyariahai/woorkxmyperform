'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { OFFICE_TASKS, WORLDS } from './data';
import { OFFICE_ROOM_HTML } from './office-art';
import { Reveal, SecHead } from './shared';

const ROOM_LABELS = [
  'Ruang Jobs, ruang rekrutmen — ketuk untuk masuk',
  'Ruang HR, ruang personalia — ketuk untuk masuk',
  'Ruang Sign, meja tanda tangan — ketuk untuk masuk',
  'Ruang Meet, ruang rapat — ketuk untuk masuk',
  'Ruang Space, area kerja bersama — ketuk untuk masuk',
  'Ruang Board, papan besar tengah kantor — ketuk untuk masuk',
];

/**
 * Denah kantor 6 ruang — sinkron dua arah dengan panggung Enam Dunia.
 * Di HP (≤820px) menjadi carousel geser (scroll-snap) seperti konsep.
 * WOO berkeliling otomatis saat denah terlihat; berhenti sejenak setelah
 * pengguna menyentuh ruang.
 */
export default function OfficeMap({
  current,
  onWorld,
}: {
  current: number;
  onWorld: (i: number) => void;
}) {
  const reduced = useReducedMotion();
  const shellRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const wooRef = useRef<HTMLDivElement>(null);
  const roomRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [touring, setTouring] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [dash, setDash] = useState(0);
  const lastTapRef = useRef(0);
  const programmaticUntilRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;

  const isMobile = () =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 820px)').matches;

  const moveWoo = useCallback((i: number, withDash: boolean) => {
    const shell = shellRef.current;
    const woo = wooRef.current;
    const room = roomRefs.current[i];
    if (!shell || !woo || !room) return;
    const sr = shell.getBoundingClientRect();
    const rr = room.getBoundingClientRect();
    const half = woo.offsetWidth ? woo.offsetWidth / 2 : 34;
    const x = rr.left - sr.left + rr.width / 2 - half;
    const y = rr.top - sr.top + rr.height - (woo.offsetHeight || 118) + 16;
    woo.style.transform = `translate(${x}px,${y}px)`;
    if (withDash) setDash((d) => d + 1);
  }, []);

  const scrollCarouselTo = useCallback(
    (i: number, instant: boolean) => {
      const grid = gridRef.current;
      const room = roomRefs.current[i];
      if (!grid || !room || !isMobile()) return;
      const target = Math.max(0, room.offsetLeft - 2);
      if (Math.abs(grid.scrollLeft - target) < 4) return;
      programmaticUntilRef.current = Date.now() + (instant || reduced ? 120 : 700);
      try {
        grid.scrollTo({ left: target, behavior: instant || reduced ? 'auto' : 'smooth' });
      } catch {
        grid.scrollLeft = target;
      }
      setTimeout(() => moveWoo(currentRef.current, false), instant || reduced ? 80 : 520);
    },
    [moveWoo, reduced]
  );

  /* Sinkron dari panggung: sorot ruang, geser carousel, pindahkan WOO. */
  useEffect(() => {
    setTouring(-1);
    const raf = requestAnimationFrame(() => {
      moveWoo(current, false);
      scrollCarouselTo(current, false);
    });
    return () => cancelAnimationFrame(raf);
  }, [current, moveWoo, scrollCarouselTo]);

  useEffect(() => {
    const onResize = () => moveWoo(currentRef.current, false);
    window.addEventListener('resize', onResize);
    const t = setTimeout(() => moveWoo(currentRef.current, false), 120);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(t);
    };
  }, [moveWoo]);

  /* Tur otomatis WOO saat denah terlihat + jeda animasi pekerja di luar layar. */
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !('IntersectionObserver' in window)) return;
    let tourTimer: ReturnType<typeof setInterval> | null = null;
    let tourI = currentRef.current;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          setPaused(!en.isIntersecting);
          if (reduced) return;
          if (en.isIntersecting && !tourTimer) {
            tourTimer = setInterval(() => {
              if (Date.now() - lastTapRef.current < 9000) return;
              tourI = (tourI + 1) % WORLDS.length;
              setTouring(tourI);
              moveWoo(tourI, true);
              scrollCarouselTo(tourI, false);
            }, 3200);
          } else if (!en.isIntersecting && tourTimer) {
            clearInterval(tourTimer);
            tourTimer = null;
            setTouring(-1);
          }
        });
      },
      { threshold: 0.12 }
    );
    io.observe(shell);
    return () => {
      io.disconnect();
      if (tourTimer) clearInterval(tourTimer);
    };
  }, [moveWoo, reduced, scrollCarouselTo]);

  const pickRoom = (i: number) => {
    lastTapRef.current = Date.now();
    onWorld(i);
    moveWoo(i, true);
  };

  const onGridScroll = () => {
    const grid = gridRef.current;
    if (!grid || !isMobile()) return;
    if (Date.now() > programmaticUntilRef.current) lastTapRef.current = Date.now();
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      let best = 0;
      let bd = Infinity;
      roomRefs.current.forEach((r, j) => {
        if (!r) return;
        const d = Math.abs(r.offsetLeft - 2 - grid.scrollLeft);
        if (d < bd) {
          bd = d;
          best = j;
        }
      });
      moveWoo(currentRef.current, false);
      if (Date.now() <= programmaticUntilRef.current) return;
      if (best !== currentRef.current) onWorld(best);
    }, reduced ? 40 : 150);
  };

  const bubbleIdx = touring >= 0 ? touring : current;

  return (
    <section id="kantor" data-woo="Ini kantor virtualnya — ketuk ruangnya, saya melesat ke sana!">
      <div className="wrap">
        <SecHead
          eyebrow="Ilustrasi kantor virtual"
          title={<>Satu Kantor Virtual,<br /><span className="hl">Semua Pekerjaan Beres</span>.</>}
          desc={
            <>
              Ini gedungnya — Space — dengan enam ruang yang bekerja sekaligus, digambar berlapis
              seperti kantor sungguhan: dinding kaca, lantai, meja, dan tanaman. Para pekerjanya
              terlihat bekerja dan bergerak di tiap ruang, dan WOO berkeliling membantu mereka.{' '}
              <strong style={{ color: '#fff' }}>Ketuk ruang mana pun</strong>: WOO melesat ke sana dan
              tema halaman berganti mengikuti ruang itu.
            </>
          }
        />

        <Reveal>
          <div
            className={`office-shell${paused ? ' office-paused' : ''}`}
            ref={shellRef}
          >
            <div className="office-roof">
              <span className="sign">
                GEDUNG SPACE · w<span style={{ color: '#3fa9ff' }}>oo</span>rk
                <b style={{ color: '#3fa9ff' }}>.id</b>
              </span>
              <span className="roof-note">
                <span className="lampdot" />
                <span className="lampdot g" /> Kantor buka 24/7 — WOO siaga di dalamnya
              </span>
            </div>

            <div
              className="office-grid"
              ref={gridRef}
              onScroll={onGridScroll}
              onPointerDown={() => {
                lastTapRef.current = Date.now();
              }}
            >
              {OFFICE_ROOM_HTML.map((html, i) => (
                <button
                  key={i}
                  type="button"
                  ref={(el) => {
                    roomRefs.current[i] = el;
                  }}
                  className={`office-room${i === current ? ' active' : ''}${i === touring ? ' touring' : ''}`}
                  aria-pressed={i === current}
                  aria-label={ROOM_LABELS[i]}
                  onClick={() => pickRoom(i)}
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              ))}
            </div>

            <div className="office-carousel-nav" aria-label="Navigasi carousel ruang kantor">
              <button
                type="button"
                className="oc-arrow"
                aria-label="Ruang kantor sebelumnya"
                onClick={() => {
                  lastTapRef.current = Date.now();
                  onWorld(current - 1);
                }}
              >
                ←
              </button>
              <div className="oc-mid">
                <span className="oc-label" aria-live="polite">
                  <b>{current + 1}/6</b> · {WORLDS[current].name}
                </span>
                <div className="oc-dots" role="group" aria-label="Lompat ke ruang kantor">
                  {WORLDS.map((w, i) => (
                    <button
                      key={w.name}
                      type="button"
                      aria-label={`Ke ruang ${w.name}`}
                      aria-current={i === current}
                      onClick={() => {
                        lastTapRef.current = Date.now();
                        onWorld(i);
                      }}
                    >
                      <i />
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="oc-arrow"
                aria-label="Ruang kantor berikutnya"
                onClick={() => {
                  lastTapRef.current = Date.now();
                  onWorld(current + 1);
                }}
              >
                →
              </button>
              <span className="oc-hint">Geser kartu, ketuk panah, atau ketuk titik untuk berpindah ruang</span>
            </div>

            <div className="office-woo" ref={wooRef} aria-hidden="true">
              <div className="office-bubble">{OFFICE_TASKS[bubbleIdx]}</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={dash}
                className={dash > 0 && !reduced ? 'ed-office-dash-img' : undefined}
                src="/images/woo/woo-sapa.webp"
                width={797}
                height={900}
                alt=""
                loading="lazy"
                style={dash > 0 && !reduced ? { animation: 'ed-officeDash .6s cubic-bezier(.2,.9,.25,1)' } : undefined}
              />
            </div>
          </div>
        </Reveal>

        <Reveal>
          <p className="office-concept">
            WOO mengerjakan <b>sistemnya</b>, para pekerja melakukan <b>pekerjaannya</b>.
          </p>
          <p className="office-now" aria-live="polite">
            Ruang aktif: <b>{WORLDS[current].name}</b> — <span>{WORLDS[current].duty}</span>
          </p>
          <p className="office-hint">
            Sinkron dua arah: mengganti dunia di panggung atas juga menyorot ruangnya di denah ini —
            dan WOO berpindah mengikutinya.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
