#!/usr/bin/env node
/**
 * Starter server WOORK — port permanen 6753.
 *
 * Produksi (PC Windows) berjalan di belakang tunnel Cloudflare woork-pc
 * yang menunjuk ke http://localhost:6753, jadi `npm start` polos harus
 * bind 6753, bukan default Next.js 3000. Env PORT tetap menimpa
 * (staging VM memakai PORT=3000 lewat start-all.sh).
 */
const { spawn } = require('child_process');

const port = process.env.PORT || '6753';
// Jalankan bin Next.js langsung dengan node yang sama — andal di
// Windows cmd maupun Linux, tanpa bergantung npx/PATH.
const nextBin = require.resolve('next/dist/bin/next');

// K-45: bind loopback saja (tunnel Cloudflare menunjuk localhost);
// port tidak terjangkau dari LAN. HOST env bisa menimpa bila perlu.
const host = process.env.HOST || '127.0.0.1';
const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', host], {
  stdio: 'inherit',
  env: { ...process.env, PORT: String(port) },
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}

child.on('error', (err) => {
  console.error('Gagal menjalankan server WOORK:', err);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    // Teruskan sinyal yang sama agar exit status jujur.
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
