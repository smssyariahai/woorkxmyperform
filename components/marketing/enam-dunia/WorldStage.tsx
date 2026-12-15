'use client';

import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { WORLDS } from './data';
import { Reveal, SecHead } from './shared';

/* Panel mini-UI per dunia — markup konsep dengan klaim dikoreksi:
   Jobs tanpa persen kecocokan CV; Meet video WOORK sendiri. */
function WorldPanels({ current }: { current: number }) {
  const panels = [
    <div className="ui-card" key="jobs">
      <div className="ui-head"><span className="t">Lamaran masuk — Kasir</span><span className="live">Terpusat di Jobs</span></div>
      <div className="row-card"><span className="avatar" style={{ background: '#ff7a1a' }}>RA</span>
        <div><div className="who">Rani Amelia</div><div className="what">Pengalaman kasir 3 th · domisili dekat outlet</div></div>
        <span className="badge amber" style={{ marginLeft: 'auto' }}>Ditinjau</span></div>
      <div className="row-card"><span className="avatar" style={{ background: '#f59e0b' }}>DP</span>
        <div><div className="who">Dimas Prasetyo</div><div className="what">Pengalaman retail 2 th · siap shift malam</div></div>
        <span className="badge blue" style={{ marginLeft: 'auto' }}>Baru</span></div>
      <div className="row-card"><span className="avatar" style={{ background: '#fb923c' }}>SM</span>
        <div><div className="who">Sinta Maharani</div><div className="what">Lulusan baru · sertifikat pelayanan prima</div></div>
        <span className="badge blue" style={{ marginLeft: 'auto' }}>Baru</span></div>
      <p className="ui-sub">Ilustrasi tampilan. WOO menjawab status lamaran ke tiap kandidat lewat WhatsApp.</p>
    </div>,
    <div className="ui-card" key="hr">
      <div className="ui-head"><span className="t">Kehadiran hari ini</span><span className="live">Langsung</span></div>
      <div className="row-card"><span className="avatar" style={{ background: '#0e9f6e' }}>BS</span>
        <div><div className="who">Budi Santoso</div><div className="what">Masuk 07.52 · tercatat via WhatsApp</div></div>
        <span className="badge green" style={{ marginLeft: 'auto' }}>Tepat waktu</span></div>
      <div className="row-card"><span className="avatar" style={{ background: '#14b8a6' }}>AW</span>
        <div><div className="who">Ayu Wandira</div><div className="what">Masuk 07.58 · tercatat via WhatsApp</div></div>
        <span className="badge green" style={{ marginLeft: 'auto' }}>Tepat waktu</span></div>
      <div className="kpi-ring" style={{ marginTop: 16 }}>
        <div className="ring" style={{ ['--p' as string]: 86 }}><i>86%</i></div>
        <div><b>KPI tim bulan ini</b>
          <p className="ui-sub" style={{ margin: '4px 0 8px' }}>Naik dari bulan lalu. WOO mengingatkan PKWT yang mendekati habis masa.</p>
          <span className="badge amber">2 PKWT berakhir bulan depan</span></div>
      </div>
    </div>,
    <div className="ui-card" key="sign">
      <div className="ui-head"><span className="t">Meja tanda tangan</span><span className="live">Aman &amp; sah</span></div>
      <div className="doc">
        <b>Perjanjian Kerja Sama — Mitra Outlet</b>
        <p className="ui-sub" style={{ margin: '4px 0 14px' }}>Dokumen digital · ditandatangani dari ponsel</p>
        <div className="lines" aria-hidden="true">
          <i style={{ width: '92%' }} /><i style={{ width: '78%' }} /><i style={{ width: '85%' }} /><i style={{ width: '54%' }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 14, marginTop: 16 }}>
          <div><span className="sig">ttd. digital ✓</span>
            <div className="ui-sub">Sah secara hukum · tercatat waktunya</div></div>
          <div className="seal">WOORK<br />SIGN<br />TERVERIFIKASI</div>
        </div>
      </div>
      <div className="row-card" style={{ marginTop: 12 }}><span className="avatar" style={{ background: '#5b3df0' }}>✎</span>
        <div><div className="who">2 dokumen menunggu</div><div className="what">WOO sudah mengingatkan penandatangan pagi ini</div></div>
        <span className="badge violet" style={{ marginLeft: 'auto' }}>Diingatkan</span></div>
    </div>,
    <div className="ui-card" key="meet">
      <div className="ui-head"><span className="t">Rapat mingguan tim</span><span className="live">Berlangsung</span></div>
      <div className="tiles">
        <div className="tile" style={{ background: 'linear-gradient(150deg,#0b7fe0,#075e9e)' }}><span className="av">BS</span><b>Budi</b><small>Memimpin rapat</small></div>
        <div className="tile" style={{ background: 'linear-gradient(150deg,#38bdf8,#0284c7)' }}><span className="av">AW</span><b>Ayu</b><small>Operasional</small></div>
        <div className="tile" style={{ background: 'linear-gradient(150deg,#2563eb,#1e3a8a)' }}><span className="av">RA</span><b>Rani</b><small>Kandidat wawancara</small></div>
        <div className="tile" style={{ background: 'linear-gradient(150deg,#0ea5e9,#155e75)' }}><span className="av">W</span><b>WOO</b><small>Mengingatkan peserta</small></div>
      </div>
      <div className="row-card" style={{ marginTop: 12 }}><span className="avatar" style={{ background: '#0b7fe0' }}>✎</span>
        <div><div className="who">Catatan rapat tersimpan</div><div className="what">Keputusan &amp; tindak lanjut tercatat di ruang rapat</div></div>
        <span className="badge blue" style={{ marginLeft: 'auto' }}>Rapi</span></div>
      <p className="ui-sub">Video conference WOORK sendiri — terjadwal, tanpa aplikasi tambahan.</p>
    </div>,
    <div className="ui-card" key="space">
      <div className="ui-head"><span className="t">Denah kantor virtual</span><span className="live">Tim hadir</span></div>
      <div className="floor">
        <div className="room hot"><span className="cnt">5 orang</span><b>Ruang Rapat</b>
          <div className="people"><i style={{ background: '#3fa9ff' }} /><i style={{ background: '#22c55e' }} /><i style={{ background: '#f59e0b' }} /><i style={{ background: '#ec4899' }} /></div></div>
        <div className="room"><span className="cnt">8 orang</span><b>Area Kerja</b>
          <div className="people"><i style={{ background: '#8b5cf6' }} /><i style={{ background: '#06b6d4' }} /><i style={{ background: '#f97316' }} /></div></div>
        <div className="room"><span className="cnt">2 orang</span><b>Ruang Fokus</b>
          <div className="people"><i style={{ background: '#14b8a6' }} /><i style={{ background: '#eab308' }} /></div></div>
        <div className="room"><span className="cnt">3 orang</span><b>Resepsionis</b>
          <div className="people"><i style={{ background: '#3fa9ff' }} /><i style={{ background: '#64748b' }} /></div></div>
        <div className="room hot"><span className="cnt">WOO</span><b>Meja WOO</b>
          <div className="people"><i style={{ background: '#1d7fe0' }} /></div></div>
        <div className="room"><span className="cnt">1 orang</span><b>Ruang Santai</b>
          <div className="people"><i style={{ background: '#f43f5e' }} /></div></div>
      </div>
      <p className="ui-sub" style={{ marginTop: 14 }}>Space adalah gedungnya: ruang kerja virtual sekaligus pengelolaan tempat fisik — terlihat siapa hadir di mana.</p>
    </div>,
    <div className="ui-card" key="board">
      <div className="ui-head"><span className="t">Papan besar tengah kantor</span><span className="live">Terpantau</span></div>
      <div className="kanban">
        <div className="kcol"><h4>To Do <span>3</span></h4>
          <div className="kcard">Siapkan materi onboarding<small>Dari hasil rapat Senin</small></div>
          <div className="kcard">Jadwalkan wawancara kasir<small>Kandidat dari Jobs</small></div></div>
        <div className="kcol"><h4>In Progress <span>2</span></h4>
          <div className="kcard">Pembukaan outlet baru<small>Target: akhir bulan</small></div>
          <div className="kcard">Perpanjangan PKWT<small>2 berkas di meja Sign</small></div></div>
        <div className="kcol"><h4>Done <span>4</span></h4>
          <div className="kcard">Catatan rapat tersimpan<small>Di ruang Meet</small></div>
          <div className="kcard">Absensi pagi lengkap<small>Semua tercatat</small></div></div>
      </div>
      <p className="ui-sub" style={{ marginTop: 14 }}>Hasil rapat dan target mengalir ke sini — kinerja &amp; progres terlihat sekali pandang.</p>
    </div>,
  ];
  return (
    <div className="panel-wrap">
      {panels.map((panel, i) => (
        <div
          key={i}
          className={`panel${i === current ? ' active' : ''}`}
          aria-hidden={i !== current}
        >
          {panel}
        </div>
      ))}
    </div>
  );
}

export default function WorldStage({
  current,
  onWorld,
}: {
  current: number;
  onWorld: (i: number) => void;
}) {
  const reduced = useReducedMotion();
  const stageRef = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);
  const w = WORLDS[current];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowRight') onWorld(current + 1);
      if (e.key === 'ArrowLeft') onWorld(current - 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [current, onWorld]);

  const anim = (delay: number) =>
    reduced
      ? {}
      : {
          initial: { x: -34, opacity: 0, skewX: -4 },
          animate: { x: 0, opacity: 1, skewX: 0 },
          transition: { duration: 0.55, delay, ease: [0.2, 0.9, 0.25, 1] as const },
        };

  return (
    <section id="dunia" data-woo="Enam ruang, satu kantor. Mau masuk yang mana?">
      <div className="wrap">
        <SecHead
          eyebrow="Panggung enam dunia"
          title={<>Ganti ruang,<br />ganti <span className="hl">dunia</span>.</>}
          desc="Seperti enam hidangan andalan di restoran favorit: setiap ruang punya warna dan suasana sendiri. Ketuk namanya — WOO melesat membukakan pintunya, dan seluruh halaman ikut berubah."
        />

        <Reveal className="world-pills">
          <div role="group" aria-label="Pilih dunia / ruang" style={{ display: 'contents' }}>
            {WORLDS.map((world, i) => (
              <button
                key={world.name}
                type="button"
                className="world-pill"
                aria-pressed={i === current}
                onClick={() => onWorld(i)}
              >
                <span className="n">0{i + 1}</span>
                {world.name}
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal>
          <div
            className="stage"
            ref={stageRef}
            onTouchStart={(e) => {
              touchX.current = e.changedTouches[0].clientX;
            }}
            onTouchEnd={(e) => {
              if (touchX.current === null) return;
              const dx = e.changedTouches[0].clientX - touchX.current;
              touchX.current = null;
              if (Math.abs(dx) > 56) onWorld(current + (dx < 0 ? 1 : -1));
            }}
          >
            <div className="stage-in">
              <div key={current}>
                <motion.p className="stage-room" {...anim(0)}>{w.room}</motion.p>
                <motion.h3 className="stage-name" {...anim(0.06)}>{w.name}</motion.h3>
                <motion.p className="stage-tag" {...anim(0.12)}>{w.tag}</motion.p>
                <motion.p className="stage-desc" {...anim(0.18)}>{w.desc}</motion.p>
                <motion.ul className="stage-feats" {...anim(0.24)}>
                  {w.feats.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </motion.ul>
                <motion.div className="woo-duty" {...anim(0.3)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/images/woo/woo-sapa.webp" width={797} height={900} alt="" aria-hidden="true" loading="lazy" />
                  <div>
                    <small>WOO di ruang ini</small>
                    <p>{w.duty}</p>
                  </div>
                </motion.div>
                <div className="stage-nav">
                  <button type="button" className="arrow-btn" aria-label="Dunia sebelumnya" onClick={() => onWorld(current - 1)}>←</button>
                  <button type="button" className="arrow-btn" aria-label="Dunia berikutnya" onClick={() => onWorld(current + 1)}>→</button>
                  <span className="stage-count"><b>0{current + 1}</b> / 06</span>
                  <div className="stage-dots" role="group" aria-label="Lompat ke dunia">
                    {WORLDS.map((world, i) => (
                      <button
                        key={world.name}
                        type="button"
                        aria-label={`Ke dunia ${world.name}`}
                        aria-current={i === current}
                        onClick={() => onWorld(i)}
                      >
                        <i />
                      </button>
                    ))}
                  </div>
                </div>
                <p className="stage-hint">Geser panggungnya, pakai tombol panah, atau tekan ← → di keyboard.</p>
              </div>

              <WorldPanels current={current} />
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
