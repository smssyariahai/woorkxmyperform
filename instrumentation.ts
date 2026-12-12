/** Dijalankan sekali saat server Next.js (Node.js runtime) mulai. */
export async function register() {
  // CATATAN: register() berjalan di konteks modul TERPISAH dari API routes,
  // sehingga state in-memory (mis. sesi WhatsApp) tidak dibagi.
  // Jangan memanggil restoreSessions() di sini — pemulihan sesi WA dilakukan
  // secara lazy di konteks utama via getSessionInfo()/sendText() di lib/wa/manager.ts.
  // Dua konteks = dua socket = loop "connectionReplaced" 440.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Modul Kantor Virtual (engine agent di-restore 2026-11-20): sapu tugas
    // yatim — tugas RUNNING pasti terhenti oleh restart VM, tandai FAILED
    // dan kembalikan agent ke IDLE (lib/agents/scheduler.ts).
    // Dilewati saat build agar tidak menyentuh DB saat `next build`.
    if (process.env.NEXT_PHASE !== 'phase-production-build') {
      import('@/lib/agents/scheduler')
        .then(({ sweepOrphanedTasks, drainAllStuckQueuedTasks }) => {
          sweepOrphanedTasks().catch((e) => console.error('[agents] orphan sweep gagal:', e));
          // Drain antrean macet (2026-12-10, pelengkap auto-accept): tugas
          // QUEUED yang sudah >2 menit TIDAK PERNAH jalan bila hanya dipicu
          // setImmediate dari proses berumur pendek (tick rutinitas diakhiri
          // process.exit(0)) — interval ini mengeksekusinya di dalam proses
          // server yang berumur panjang, termasuk finalize induk (sintesis
          // AI ±30–90 dtk) yang TIDAK BOLEH dieksekusi tick (tick pernah mati
          // di tengah finalize — Citra yatim RUNNING 2026-12-10). Interval
          // 60 dtk, satu jalan per waktu (flag anti-tumpang-tindih); klaim
          // tetap atomik di processQueueInner, jadi aman berdampingan
          // dengan drain tick. unref supaya tidak menahan shutdown.
          startQueueDrainInterval(drainAllStuckQueuedTasks);
        })
        .catch((e) => console.error('[agents] orphan sweep gagal:', e));
      // CRM Fase 5: retry webhook keluar yang jatuh tempo (backoff di
      // lib/crm/webhooks.ts). Interval 60 dtk, anti-tumpang-tindih,
      // sekuensial per tenant + terbatas agar pool koneksi aman.
      import('@/lib/crm/webhooks')
        .then(({ drainDueWebhookDeliveries }) => {
          startWebhookDrainInterval(drainDueWebhookDeliveries);
        })
        .catch((e) => console.error('[crm-webhook] drain gagal start:', e));
    }
  }
}

let queueDrainTimer: ReturnType<typeof setInterval> | null = null;
let queueDrainRunning = false;

function startQueueDrainInterval(
  drainAllStuckQueuedTasks: (now?: Date, maxTasks?: number) => Promise<{ tenants: number; processed: number }>,
) {
  if (queueDrainTimer) return;
  queueDrainTimer = setInterval(() => {
    if (queueDrainRunning) return;
    queueDrainRunning = true;
    void (async () => {
      try {
        await drainAllStuckQueuedTasks();
      } catch (e) {
        console.error('[agents] queue-drain server gagal:', (e as Error).message);
      } finally {
        queueDrainRunning = false;
      }
    })();
  }, 60_000);
  queueDrainTimer.unref?.();
}

let webhookDrainTimer: ReturnType<typeof setInterval> | null = null;
let webhookDrainRunning = false;

function startWebhookDrainInterval(
  drainDueWebhookDeliveries: () => Promise<{ tenants: number; attempted: number }>,
) {
  if (webhookDrainTimer) return;
  webhookDrainTimer = setInterval(() => {
    if (webhookDrainRunning) return;
    webhookDrainRunning = true;
    void (async () => {
      try {
        await drainDueWebhookDeliveries();
      } catch (e) {
        console.error('[crm-webhook] drain gagal:', (e as Error).message);
      } finally {
        webhookDrainRunning = false;
      }
    })();
  }, 60_000);
  webhookDrainTimer.unref?.();
}
