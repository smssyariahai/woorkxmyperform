import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db';
import { getNineRouterConfig, chatCompletion } from '@/lib/bot/ninerouter';

/**
 * Mesin AI Kantor Virtual (Wave 4) — menghubungkan agent ke AI nyata (9Router).
 *
 * Dua fungsi export, keduanya HANYA memanggil AI dan mengembalikan teks/JSON:
 * - TIDAK PERNAH menulis DB (kecuali pencatatan pemakaian best-effort, lihat bawah).
 * - TIDAK PERNAH memanggil tool sendiri — eksekusi tool tetap di tangan pemanggil
 *   (scheduler / intent router kata kunci sebagai fallback).
 *
 * Pola: two-step prompt, karena `chatCompletion` tidak mendukung function
 * calling — (1) AI memilih SATU tool + argumennya sebagai JSON,
 * (2) AI menyusun laporan Markdown dari hasil tool yang sudah dieksekusi.
 *
 * AI nyata hanya lewat `lib/bot/ninerouter.ts`. `lib/ai.ts` adalah MOCK (regex)
 * dan TIDAK dipakai di sini. Nilai `ninerouter.apiKey` TIDAK PERNAH dicetak
 * di log / laporan / error message mana pun.
 *
 * Pencatatan pemakaian: pola reservasi + tagih `lib/bot/credits.ts`
 * (reserveCredit / finalizeCharge / refundCredit) TIDAK cocok di sini —
 * pola itu menagih saldo kredit kantor per balasan WhatsApp pelanggan dan
 * butuh `messageId` WA + `conversationId` untuk idempotency, sementara
 * perintah agent adalah pekerjaan internal staf tanpa pesan WA. Jadi
 * pemakaian dicatat di `BotUsage` TANPA menagih: satu baris per panggilan AI
 * yang berhasil, `status: 'CHARGED'`, `amount: 0` (nol rupiah, tidak
 * menyentuh BotConfig.creditBalance / CreditLedger / Saldo Master),
 * `messageId` sintetis berawalan `kantor-ai-` supaya bisa dibedakan dari
 * balasan bot WA. Pencatatan dibungkus try/catch dan tidak pernah
 * menggagalkan panggilan AI. Bila `organizationId` tidak tersedia (tidak
 * dipasok pemanggil lewat `agent.organizationId`), pencatatan dilewati —
 * BotUsage wajib punya organizationId.
 */

/** Profil agent yang dibutuhkan mesin AI (diambil pemanggil dari row Agent di DB). */
export interface AgentAiProfile {
  name: string;
  role: string;
  systemInstructions?: string | null;
  tools?: string[];
  /** Id kantor pemilik agent — dipakai HANYA untuk pencatatan pemakaian (BotUsage). */
  organizationId?: string | null;
}

/** Satu tool yang boleh dipilih AI, beserta deskripsi + argumennya. */
export interface AgentAiToolInfo {
  key: string;
  name: string;
  description: string;
  args?: string;
}

/** Hasil perencanaan AI: tool yang dipilih + argumennya + alasan singkat. */
export interface AgentAiPlan {
  toolKey: string | null;
  toolArgs: Record<string, any>;
  reasoning: string;
}

export interface AgentAiReportContext {
  monthLabel?: string;
  organizationId?: string | null;
}

/** Batas JSON hasil tool yang dikirim ke AI (karakter) — cegah prompt membengkak. */
const MAX_TOOL_JSON_CHARS = 12000;

/**
 * Catat satu panggilan AI agent ke BotUsage tanpa menagih (amount 0).
 * Best-effort: gagal catat = lanjut, tidak pernah melempar.
 */
async function recordAiUsage(opts: {
  organizationId?: string | null;
  kind: 'plan' | 'report';
  model: string;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}): Promise<void> {
  if (!opts.organizationId) return;
  try {
    await prisma.botUsage.create({
      data: {
        organizationId: opts.organizationId,
        conversationId: null,
        messageId: `kantor-ai-${opts.kind}-${randomUUID()}`,
        status: 'CHARGED',
        amount: 0,
        model: opts.model,
        promptTokens: opts.usage?.promptTokens ?? 0,
        completionTokens: opts.usage?.completionTokens ?? 0,
        totalTokens: opts.usage?.totalTokens ?? 0,
        error: null,
      },
    });
  } catch {
    // Pencatatan tidak boleh menggagalkan panggilan AI.
  }
}

/**
 * Ambil objek JSON pertama yang valid dari teks balasan AI.
 * Toleran: blok ```json bila ada, bila tidak substring `{...}` pertama
 * (pencarian kurung berimbang, sadar string) — dengan fallback buang
 * koma berlebih sebelum `}` / `]`.
 */
function extractJsonObject(text: string): Record<string, any> | null {
  const candidates: string[] = [];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  // Substring { ... } pertama yang berimbang (abaikan kurung di dalam string).
  const start = text.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          candidates.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }
  for (const raw of candidates) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // Coba sekali lagi dengan koma berlebih dibersihkan.
      try {
        const cleaned = raw.replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {
        // Lanjut ke kandidat berikut.
      }
    }
  }
  return null;
}

/**
 * Bawahan langsung seorang agent — dipakai prompt pemecahan tugas dan
 * perencanaan (planWithAI). Hanya bawahan langsung yang boleh menerima
 * subtask (aturan Fase 2); nama di sini harus persis nama agent di DB.
 */
export interface DirectReportInfo {
  id: string;
  name: string;
  role: string;
  departmentName?: string | null;
}

/** Satu subtask hasil pemecahan otomatis (assignee = nama bawahan). */
export interface DecomposeSubtask {
  title: string;
  description: string;
  assigneeName: string;
}

/** Hasil pemecahan tugas: daftar subtask (kosong = tidak bisa dipecah). */
export interface DecomposeResult {
  subtasks: DecomposeSubtask[];
  reasoning: string;
}

/**
 * Minta AI memecah perintah menjadi 1-5 subtask untuk bawahan langsung.
 * Kembalikan `null` bila AI tidak tersedia / gagal / timeout / jawaban
 * tidak bisa diparse — pemanggil lanjut seperti biasa (agent mengerjakan
 * sendiri). TIDAK PERNAH throw. Hasil yang kembali SELALU divalidasi
 * pemanggil (assignee harus bawahan langsung, maks 5 subtask).
 */
export async function decomposeTaskWithAI(
  command: string,
  agent: AgentAiProfile,
  directReports: DirectReportInfo[],
): Promise<DecomposeResult | null> {
  try {
    if (!command?.trim() || !Array.isArray(directReports) || directReports.length === 0) return null;

    const cfg = await getNineRouterConfig();
    if (!cfg.enabled || !cfg.baseUrl) return null;

    const reportList = directReports
      .map((r) => `- ${r.name} (${r.role}${r.departmentName ? `, Divisi ${r.departmentName}` : ''})`)
      .join('\n');
    const instructions = agent.systemInstructions?.trim()
      ? `\nInstruksi khusus agent ini: ${agent.systemInstructions.trim()}`
      : '';
    const systemPrompt =
      `Kamu adalah ${agent.name}, seorang ${agent.role} di kantor virtual WOORK. ` +
      `Tugasmu: memecah perintah pengguna menjadi subtask yang bisa dikerjakan bawahan langsungmu.${instructions}\n\n` +
      `Bawahan langsungmu (HANYA mereka yang boleh menerima subtask — jangan menunjuk agent lain):\n${reportList}\n\n` +
      `Perintah pengguna: ${command.trim()}\n\n` +
      `Aturan:\n` +
      `- Pecah menjadi 1-5 subtask yang jelas (apa yang harus dihasilkan + data apa yang dibutuhkan).\n` +
      `- Setiap subtask ditugaskan ke SATU bawahan langsung di atas (tulis nama persis seperti di daftar).\n` +
      `- Satu bawahan boleh menerima lebih dari satu subtask bila bagiannya memang terbagi.\n` +
      `- Subtask harus bermakna dan bisa dikerjakan terpisah — jangan memecah asal-asalan.\n` +
      `- PENTING: tugas yang bisa dikerjakan bawahan HARUS didelegasikan — kamu sebagai atasan TIDAK mengerjakan sendiri tugas bawahanmu. Bila seluruh perintah paling cocok dikerjakan oleh SATU bawahan langsung saja (mis. tugas spesifik satu divisi), kembalikan SATU subtask untuk bawahan itu, JANGAN kembalikan [].\n` +
      `- Hanya kembalikan subtasks: [] bila perintah memang TIDAK melibatkan bawahan sama sekali (mis. pertanyaan tentang dirimu sendiri, atau perintah yang eksplisit ditujukan kepadamu secara pribadi dan tidak bisa dikerjakan bawahan).\n` +
      `- JANGAN menjalankan subtask itu sendiri dan JANGAN mengarang data — kamu hanya merencanakan.\n` +
      `- Kembalikan HANYA JSON valid, tanpa teks lain, tanpa blok kode tambahan:\n` +
      `{"subtasks": [{"title": "<judul subtask>", "description": "<apa yang harus dihasilkan>", "assigneeName": "<nama bawahan persis>"}], "reasoning": "<alasan singkat dalam Bahasa Indonesia>"}`;

    const ai = await chatCompletion(
      cfg,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: command.trim() },
      ],
      // 3000 token, BUKAN 800: model 9Router adalah reasoning model
      // (deepseek-v4-pro) — dengan 800 token ia menghabiskan budget
      // untuk reasoning dan mengembalikan teks KOSONG (finish_reason
      // "length", terbukti 2026-12-10). Jawaban JSON pemecahan sendiri
      // butuh ~1000 completion token. compose* memakai 3000 juga.
      { maxTokens: 3000, timeoutMs: 30000 }
    );
    if (!ai.ok || !ai.text) return null;

    await recordAiUsage({ organizationId: agent.organizationId, kind: 'plan', model: cfg.model, usage: ai.usage });

    const parsed = extractJsonObject(ai.text);
    if (!parsed || !Array.isArray(parsed.subtasks)) return null;
    const subtasks: DecomposeSubtask[] = [];
    for (const raw of parsed.subtasks.slice(0, 5)) {
      if (!raw || typeof raw !== 'object') continue;
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      const assigneeName = typeof raw.assigneeName === 'string' ? raw.assigneeName.trim() : '';
      if (!title || !assigneeName) continue;
      subtasks.push({
        title,
        description: typeof raw.description === 'string' ? raw.description.trim() : '',
        assigneeName,
      });
    }
    const reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning : '';
    return { subtasks, reasoning };
  } catch {
    return null;
  }
}

/** Satu hasil subtask untuk sintesis laporan akhir induk. */
export interface SubtaskResultInput {
  agentName: string;
  title: string;
  /** Status akhir subtask: COMPLETED | FAILED | CANCELLED. */
  status: string;
  /** Ringkasan hasil subtask (dari resultPayload.summary / pesan gagal). */
  summary: string;
}

/**
 * Susun LAPORAN AKHIR / DOKUMEN AKHIR induk dari hasil-hasil subtask yang
 * sudah diterima (atau terminal). Dipakai cabang finalize scheduler:
 * induk yang menunda sintesisnya sampai semua subtask selesai.
 * Kembalikan teks Markdown, atau `null` bila AI gagal / tidak tersedia.
 * TIDAK PERNAH throw.
 */
export async function synthesizeFinalReportWithAI(
  agent: AgentAiProfile,
  command: string,
  subtaskResults: SubtaskResultInput[],
  context?: AgentAiReportContext,
): Promise<string | null> {
  try {
    const cfg = await getNineRouterConfig();
    if (!cfg.enabled || !cfg.baseUrl) return null;
    if (!Array.isArray(subtaskResults) || subtaskResults.length === 0) return null;

    const instructions = agent.systemInstructions?.trim()
      ? `\n\nKonfigurasi agent ini — WAJIB diikuti (mandat, cara kerja, standar laporan, aturan keras):\n${agent.systemInstructions.trim()}`
      : '';
    const resultsList = subtaskResults
      .map((s, i) => {
        const failed = s.status !== 'COMPLETED';
        return `${i + 1}. ${s.agentName} — "${s.title}" (status: ${failed ? 'GAGAL/DIBATALKAN' : 'SELESAI'}):\n${s.summary?.trim() || '(tidak ada ringkasan hasil)'}`;
      })
      .join('\n\n');
    const systemPrompt =
      `Kamu adalah ${agent.name}, seorang ${agent.role} di kantor virtual WOORK. ` +
      `Susun LAPORAN AKHIR / DOKUMEN AKHIR dalam Bahasa Indonesia dengan format Markdown yang menggabungkan hasil kerja bawahanmu di bawah menjadi satu dokumen utuh yang siap dipakai.${instructions}\n\n` +
      `Perintah awal pengguna: ${command?.trim() || '(tidak ada)'}\n\n` +
      `Hasil subtask:\n${resultsList}\n\n` +
      `Aturan keras — WAJIB dipatuhi:\n` +
      `- Gabungkan hasil-hasil di atas menjadi satu dokumen yang koheren (bukan sekadar menempel mentah).\n` +
      `- Angka, nama, tanggal, dan fakta HANYA dari hasil subtask di atas. JANGAN mengarang.\n` +
      `- Subtask yang GAGAL/DIBATALKAN: sebutkan terus terang bagiannya belum selesai dan apa dampaknya — jangan tutupi atau mengarang penggantinya.\n` +
      `- Bila perintah awal meminta dokumen (SOP, daftar tugas, surat, dsb.), hasilkan dokumen itu langsung (awali penanda DRAF bila perlu disahkan manusia).\n` +
      `- Gunakan Bahasa Indonesia yang rapi dan profesional.`;

    const ai = await chatCompletion(
      cfg,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Susun laporan akhir dari hasil subtask di atas untuk perintah: ${command?.trim() || '(tidak ada)'}` },
      ],
      { maxTokens: 3000, timeoutMs: 60000 }
    );
    if (!ai.ok || !ai.text) return null;

    await recordAiUsage({
      organizationId: agent.organizationId ?? context?.organizationId,
      kind: 'report',
      model: cfg.model,
      usage: ai.usage,
    });
    return ai.text.trim();
  } catch {
    return null;
  }
}

/**
 * Minta AI memilih SATU tool yang paling cocok untuk perintah user.
 * Kembalikan `null` bila AI tidak tersedia / gagal / timeout / `ninerouter`
 * nonaktif / jawaban tidak bisa diparse / toolKey tidak dikenal — pemanggil
 * memakai fallback router kata kunci. TIDAK PERNAH throw.
 */
export async function planWithAI(
  command: string,
  agent: AgentAiProfile,
  tools: AgentAiToolInfo[],
  opts?: { directReports?: DirectReportInfo[] },
): Promise<AgentAiPlan | null> {
  try {
    if (!command?.trim() || !Array.isArray(tools) || tools.length === 0) return null;

    const cfg = await getNineRouterConfig();
    if (!cfg.enabled || !cfg.baseUrl) return null;

    const toolList = tools
      .map((t) => `- ${t.key} (${t.name}): ${t.description}${t.args ? ` Argumen: ${t.args}` : ''}`)
      .join('\n');
    const instructions = agent.systemInstructions?.trim()
      ? `\nInstruksi khusus agent ini: ${agent.systemInstructions.trim()}`
      : '';
    // Pemecahan otomatis 2026-12-10: beri tahu AI siapa bawahan
    // langsungnya supaya tool delegasi_tugas bisa dipilih dengan
    // assignee yang benar (nama persis). Tanpa ini AI tidak tahu
    // hierarki agent ini saat merencanakan.
    const reports = Array.isArray(opts?.directReports) ? opts.directReports : [];
    const reportsLine =
      reports.length === 0
        ? ''
        : `\n\nBawahan langsungmu (HANYA mereka yang boleh kamu beri subtask lewat tool delegasi_tugas — tulis nama persis):\n${reports
            .map((r) => `- ${r.name} (${r.role}${r.departmentName ? `, Divisi ${r.departmentName}` : ''})`)
            .join('\n')}`;
    const systemPrompt =
      `Kamu adalah ${agent.name}, seorang ${agent.role} di kantor virtual WOORK. ` +
      `Tugasmu hanya satu: memilih tool yang paling cocok untuk menjalankan perintah pengguna.${instructions}${reportsLine}\n\n` +
      `Tool yang tersedia:\n${toolList}\n\n` +
      `Aturan:\n` +
      `- Pilih SATU tool yang paling cocok untuk perintah pengguna, beserta argumennya sesuai deskripsi argumen tool itu.\n` +
      `- Bila perintah butuh dikerjakan beberapa bagian oleh bawahanmu, pilih tool delegasi_tugas (satu subtask per panggilan — mulai dari bagian pertama).\n` +
      `- Bila tidak ada tool yang cocok, kembalikan toolKey null.\n` +
      `- JANGAN menjalankan tool itu sendiri dan JANGAN mengarang data — kamu hanya merencanakan.\n` +
      `- Kembalikan HANYA JSON valid, tanpa teks lain, tanpa blok kode tambahan:\n` +
      `{"toolKey": "<kunci tool atau null>", "toolArgs": {...}, "reasoning": "<alasan singkat dalam Bahasa Indonesia>"}`;

    const ai = await chatCompletion(
      cfg,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: command.trim() },
      ],
      // 1500 token, BUKAN 500: akar masalah yang sama dengan
      // decomposeTaskWithAI — model reasoning menghabiskan budget
      // untuk reasoning dan mengembalikan teks kosong bila budget
      // terlalu kecil (terbukti: 800 token -> length/kosong).
      // Jawaban plan JSON kecil, tapi butuh headroom reasoning.
      { maxTokens: 1500, timeoutMs: 30000 }
    );
    if (!ai.ok || !ai.text) return null;

    // Catat pemakaian segera setelah jawaban AI berhasil diterima — JANGAN
    // menunggu parse JSON berhasil, supaya panggilan yang jawabannya tidak
    // bisa diparse tetap tercatat tokennya (token sudah terpakai).
    await recordAiUsage({ organizationId: agent.organizationId, kind: 'plan', model: cfg.model, usage: ai.usage });

    const parsed = extractJsonObject(ai.text);
    if (!parsed) return null;
    const toolKey = parsed.toolKey ?? null;
    if (toolKey !== null && (typeof toolKey !== 'string' || !tools.some((t) => t.key === toolKey))) {
      return null;
    }
    const toolArgs =
      parsed.toolArgs && typeof parsed.toolArgs === 'object' && !Array.isArray(parsed.toolArgs)
        ? parsed.toolArgs
        : {};
    const reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning : '';
    return { toolKey, toolArgs, reasoning };
  } catch {
    return null;
  }
}

/**
 * Minta AI menyusun laporan DETAIL Bahasa Indonesia (Markdown) dari hasil
 * tool yang SUDAH dieksekusi pemanggil. Kembalikan teks laporan, atau `null`
 * bila AI gagal / timeout / tidak tersedia — pemanggil memakai ringkasan
 * tool lama. TIDAK PERNAH throw.
 */
export async function composeReportWithAI(
  agent: AgentAiProfile,
  command: string,
  toolKey: string | null,
  toolResult: { summary: string; data: any },
  context?: AgentAiReportContext
): Promise<string | null> {
  try {
    const cfg = await getNineRouterConfig();
    if (!cfg.enabled || !cfg.baseUrl) return null;

    let toolJson = '';
    try {
      toolJson = JSON.stringify(toolResult?.data ?? null);
    } catch {
      toolJson = '"(data tidak bisa diserialisasi)"';
    }
    if (toolJson.length > MAX_TOOL_JSON_CHARS) {
      toolJson = toolJson.slice(0, MAX_TOOL_JSON_CHARS) + '\n...(data dipotong — hanya bagian awal yang disertakan)...';
    }
    const monthLine = context?.monthLabel ? `\nPeriode laporan: ${context.monthLabel}.` : '';
    const toolLine = toolKey ? `Tool yang dipakai: ${toolKey}.` : 'Tidak ada tool yang dipakai.';
    // Wave 12 — konfigurasi agent (mandat, cara kerja, standar laporan,
    // aturan keras) WAJIB diikuti saat menyusun laporan. Sebelum Wave 12
    // prompt laporan ini generik untuk semua agent dan mengabaikan
    // systemInstructions, sehingga laporan tiap agent tidak mencerminkan
    // perannya. Bila instruksi kosong, struktur generik di bawah yang dipakai.
    const instructions = agent.systemInstructions?.trim()
      ? `\n\nKonfigurasi agent ini — WAJIB diikuti (mandat, cara kerja, standar laporan, aturan keras):\n${agent.systemInstructions.trim()}`
      : '';
    const systemPrompt =
      `Kamu adalah ${agent.name}, seorang ${agent.role} di kantor virtual WOORK. ` +
      `Tulis laporan DETAIL dalam Bahasa Indonesia dengan format Markdown, berdasarkan HASIL TOOL yang diberikan di bawah.${monthLine}\n\n` +
      `Struktur laporan (bila konfigurasi agent di bawah tidak menentukan struktur lain):\n` +
      `1. Ringkasan eksekutif\n` +
      `2. Temuan / angka kunci\n` +
      `3. Tabel bila relevan\n` +
      `4. Analisis singkat\n` +
      `5. Rekomendasi / tindak lanjut\n\n` +
      `Aturan keras — WAJIB dipatuhi:\n` +
      `- Angka HANYA dari data yang diberikan. JANGAN mengarang angka, nama, tanggal, atau fakta apa pun.\n` +
      `- Bila data kosong atau tidak ada, katakan terus terang bahwa tidak ada data tercatat — jangan isi dengan angka karangan.\n` +
      `- Jangan klaim data yang tidak ada di hasil tool (misalnya jangan menyajikan rekap tagihan sebagai laporan kas/pengeluaran bila datanya hanya tagihan).\n` +
      `- Setiap temuan disertai bukti/dampaknya, setiap rekomendasi disertai pemilik dan langkah berikutnya yang konkret.\n` +
      `- Gunakan Bahasa Indonesia yang rapi dan profesional.${instructions}`;

    const userMessage =
      `Perintah pengguna: ${command?.trim() || '(tidak ada)'}\n` +
      `${toolLine}\n` +
      `Ringkasan hasil tool: ${toolResult?.summary ?? '(tidak ada ringkasan)'}\n\n` +
      `Hasil tool (JSON):\n${toolJson}`;

    const ai = await chatCompletion(
      cfg,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      { maxTokens: 3000, timeoutMs: 60000 }
    );
    if (!ai.ok || !ai.text) return null;

    await recordAiUsage({
      organizationId: agent.organizationId ?? context?.organizationId,
      kind: 'report',
      model: cfg.model,
      usage: ai.usage,
    });
    return ai.text.trim();
  } catch {
    return null;
  }
}

/**
 * Susun DRAF DOKUMEN (mis. SOP, surat, proposal) dari perintah pengguna —
 * BUKAN laporan dari hasil tool. Dipakai bila tugas tanpa tool
 * (toolKey null): perintah dokumen maupun fallback bebas.
 * Jujur seperti composeReport: jangan mengarang data spesifik perusahaan
 * yang tidak diberikan pengguna (nama orang, nomor dokumen, tanggal,
 * angka) — pakai placeholder [ ... ]. Kembalikan teks Markdown, atau
 * null bila AI gagal / tidak tersedia. TIDAK PERNAH throw.
 */
export async function composeDocumentWithAI(
  agent: AgentAiProfile,
  command: string,
  context?: AgentAiReportContext
): Promise<string | null> {
  try {
    const cfg = await getNineRouterConfig();
    if (!cfg.enabled || !cfg.baseUrl) return null;

    const instructions = agent.systemInstructions?.trim()
      ? `\n\nKonfigurasi agent ini — WAJIB diikuti (mandat, cara kerja, standar dokumen, aturan keras):\n${agent.systemInstructions.trim()}`
      : '';
    const systemPrompt =
      `Kamu adalah ${agent.name}, seorang ${agent.role} di kantor virtual WOORK. ` +
      `Susun DRAF DOKUMEN dalam Bahasa Indonesia dengan format Markdown, sesuai permintaan pengguna di bawah. ` +
      `Untuk SOP, gunakan struktur: 1. Tujuan 2. Ruang lingkup 3. Definisi (bila perlu) 4. Tanggung jawab 5. Prosedur langkah-demi-langkah (bernomor, konkret) 6. Dokumen terkait 7. Riwayat perubahan. ` +
      `Untuk jenis dokumen lain, pakai struktur yang lazim untuk jenis itu. ` +
      `Gunakan Bahasa Indonesia yang rapi dan profesional.${instructions}\n\n` +
      `Aturan keras — WAJIB dipatuhi:\n` +
      `- Tulis draf yang langsung bisa dipakai, bukan ringkasan tentang dokumen itu.\n` +
      `- JANGAN mengarang data spesifik perusahaan yang tidak diberikan pengguna (nama orang, nomor dokumen, tanggal, angka) — tulis placeholder seperti [Nama Penanggung Jawab] atau [Tanggal Berlaku].\n` +
      `- Awali dengan penanda bahwa ini DRAF yang perlu ditinjau dan disahkan manusia sebelum berlaku.\n` +
      `- Jangan klaim dokumen ini sudah disahkan atau berlaku resmi.`;

    const ai = await chatCompletion(
      cfg,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Permintaan dokumen: ${command?.trim() || '(tidak ada)'}` },
      ],
      { maxTokens: 3000, timeoutMs: 60000 }
    );
    if (!ai.ok || !ai.text) return null;

    await recordAiUsage({
      organizationId: agent.organizationId ?? context?.organizationId,
      kind: 'report',
      model: cfg.model,
      usage: ai.usage,
    });
    return ai.text.trim();
  } catch {
    return null;
  }
}
