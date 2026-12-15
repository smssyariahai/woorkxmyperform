'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { DAY_ROWS, DEMO_CHIPS, DEMO_REPLIES, matchDemoCmd } from './data';
import { Reveal, SecHead } from './shared';

/* ------------------------------ satu hari kerja ------------------------------ */

export function DayTimeline({ onWorld }: { onWorld: (i: number) => void }) {
  const reduced = useReducedMotion();
  const go = (target: number | 'demo') => {
    if (target === 'demo') {
      document.getElementById('demo')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
      return;
    }
    onWorld(target);
    document.getElementById('dunia')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  };
  return (
    <section id="sehari" data-woo="Ikuti saya keliling kantor hari ini.">
      <div className="wrap">
        <SecHead
          eyebrow="Alur satu hari kerja"
          title={<>Dari absensi pagi<br />sampai <span className="hl">papan progres</span> sore.</>}
          desc="Data mengalir antar-ruang tanpa diinput ulang. Ketuk baris waktunya untuk melompat ke ruangnya — warnanya ikut berganti."
        />
        <Reveal className="day">
          {DAY_ROWS.map((row, i) => (
            <Reveal key={row.time} x={-36} delay={i * 0.05}>
              <button type="button" className="day-row" onClick={() => go(row.goto)}>
                <span className="day-time">{row.time}</span>
                <span className="day-dot" style={{ background: row.dotBg }}>{row.dot}</span>
                <span className="day-body">
                  <b>{row.title}</b>
                  <span className="roomtag" style={{ color: row.roomColor }}>{row.roomTag}</span>
                  <p>{row.desc}</p>
                </span>
              </button>
            </Reveal>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------- demo WhatsApp ------------------------------ */

interface ChatMsg {
  id: number;
  who: 'me' | 'woo';
  html: string;
  time: string;
}

function nowTime(): string {
  const d = new Date();
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h < 10 ? '0' : ''}${h}.${m < 10 ? '0' : ''}${m}`;
}

function qrisHtml(): string {
  let cells = '';
  let seed = 7;
  for (let i = 0; i < 49; i++) {
    seed = (seed * 31 + 17) % 97;
    cells += `<i class="${seed % 3 === 0 ? 'off' : ''}"></i>`;
  }
  return `<div class="qris" aria-hidden="true">${cells}</div>`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function WooDemo({ onSlash }: { onSlash: () => void }) {
  const reduced = useReducedMotion();
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 0,
      who: 'woo',
      html: 'Halo! Saya <b>WOO</b>, resepsionis sekaligus asisten kantor virtual Anda. Ketuk perintah contoh di samping, atau ketik sendiri — biar saya yang kerjakan. ⚔️',
      time: '07.55',
    },
  ]);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('online · siaga 24/7');
  const [dash, setDash] = useState(0);
  const [input, setInput] = useState('');
  const chatRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(1);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const chat = chatRef.current;
    if (chat) chat.scrollTop = chat.scrollHeight;
  }, [messages, typing]);

  useEffect(() => () => timersRef.current.forEach(clearTimeout), []);

  const addMsg = (html: string, who: 'me' | 'woo') => {
    setMessages((prev) => [...prev, { id: idRef.current++, who, html, time: nowTime() }]);
  };

  const wooWork = (replyHtml: string) => {
    setBusy(true);
    setStatus('WOO sedang bekerja…');
    onSlash();
    if (!reduced) setDash((d) => d + 1);
    timersRef.current.push(
      setTimeout(() => setTyping(true), reduced ? 0 : 420),
      setTimeout(
        () => {
          setTyping(false);
          addMsg(replyHtml.replace('__QRIS__', qrisHtml()), 'woo');
          setStatus('online · siaga 24/7');
          setBusy(false);
        },
        reduced ? 60 : 1450
      )
    );
  };

  const ask = (key: string) => {
    if (busy || !DEMO_REPLIES[key]) return;
    addMsg(escapeHtml(DEMO_REPLIES[key].q), 'me');
    wooWork(DEMO_REPLIES[key].a);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    const key = matchDemoCmd(text);
    if (key) {
      ask(key);
      return;
    }
    addMsg(escapeHtml(text), 'me');
    wooWork(
      'Siap, saya terima perintahnya! ⚔️ Dalam simulasi ini saya baru bisa memperagakan enam perintah contoh — coba ketuk salah satu chip-nya, atau ketik kata kunci seperti <b>absensi</b>, <b>jadwal rapat</b>, <b>tanda tangan</b>, <b>lamaran</b>, <b>KPI</b>, atau <b>QRIS</b>.'
    );
  };

  return (
    <section id="demo" data-woo="Ketik perintahnya, biar saya yang kerjakan!">
      <div className="wrap demo-grid">
        <Reveal>
          <span className="eyebrow">Fitur bintang</span>
          <p className="ask-woo">Ask WOO.<br /><em>Get Things Done.</em></p>
          <p style={{ color: 'var(--ink-dim)', fontSize: '1.06rem', maxWidth: '36em' }}>
            Satu nomor WhatsApp untuk seluruh kantor. WOO bekerja lintas fungsi — absensi, transaksi
            pembayaran QRIS, tanda tangan digital, CRM, sampai bot WhatsApp AI agent — dengan empat mode:
          </p>
          <div className="mode-chips" aria-label="Mode kerja WOO">
            <span className="mode-chip"><b>Answer</b> · menjawab</span>
            <span className="mode-chip"><b>Solve</b> · menyelesaikan</span>
            <span className="mode-chip"><b>Transact</b> · bertransaksi</span>
            <span className="mode-chip"><b>Support</b> · 24/7</span>
          </div>
          <p className="cmd-label">Ketuk perintah contohnya</p>
          <div className="cmd-chips">
            {DEMO_CHIPS.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="cmd-chip"
                disabled={busy}
                onClick={() => ask(chip.key)}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <span className="sim-note">
            ◈ Simulasi ilustrasi — contoh cara kerja WOO, bukan chat sungguhan dan bukan data asli.
          </span>
        </Reveal>

        <Reveal className="phone-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={dash}
            className="phone-woo"
            src="/images/woo/woo-sapa.webp"
            width={797}
            height={900}
            alt=""
            aria-hidden="true"
            loading="lazy"
            style={dash > 0 && !reduced ? { animation: 'ed-wooDash .65s cubic-bezier(.2,.9,.25,1)' } : undefined}
          />
          <div className="phone">
            <div className="phone-screen">
              <div className="wa-head">
                <span className="wa-ava">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/images/woo/woo-sapa.webp" alt="" loading="lazy" />
                </span>
                <div>
                  <b>WOO · WOORK.id <span className="wa-verified" aria-label="terverifikasi">✔</span></b>
                  <small>{status}</small>
                </div>
              </div>
              <div className="chat" ref={chatRef} aria-live="polite" aria-label="Simulasi percakapan WhatsApp dengan WOO">
                {messages.map((m) => (
                  <div key={m.id} className={`msg ${m.who}`}>
                    <span dangerouslySetInnerHTML={{ __html: m.html }} />
                    <span className="time">{m.time}{m.who === 'me' ? ' ✓✓' : ''}</span>
                  </div>
                ))}
                <div className={`typing${typing ? ' on' : ''}`} aria-hidden="true">
                  <i /><i /><i />
                </div>
              </div>
              <form className="wa-input" onSubmit={submit}>
                <input
                  type="text"
                  autoComplete="off"
                  maxLength={120}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ketik perintah… mis. absensi / KPI / QRIS"
                  aria-label="Ketik perintah untuk WOO (simulasi)"
                />
                <button className="wa-send" type="submit" aria-label="Kirim perintah">➤</button>
              </form>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
