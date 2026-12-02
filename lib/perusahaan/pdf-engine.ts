// Decision engine + deteksi PDF untuk kompresi server-side (Fase 4,
// Company Management 2.1). Keputusan engine dari benchmark Q2
// (files/BENCHMARK_PDF_ENGINE_Q2_2026-12-02.md):
// - Ghostscript `pdfwrite` (profil /ebook, fallback /screen) untuk PDF
//   scan/gambar — satu-satunya engine yang mengecilkan isi gambar
//   (-82% pada scan 300 dpi; qpdf 0% pada semua sampel scan).
// - qpdf untuk optimasi struktur PDF teks murni (Ghostscript MEMBESARKAN
//   PDF teks: 106% pada sampel benchmark) + validasi (`qpdf --check` +
//   cek jumlah halaman).
//
// ─── PERINGATAN LISENSI — BACA SEBELUM DEPLOY KE PRODUKSI ─────────────
// Build Ghostscript yang dipakai di sini adalah build AGPL (paket
// `ghostscript` Ubuntu di VM staging). Menurut FAQ resmi Ghostscript,
// pemakaian di lingkungan SaaS (WOORK adalah SaaS) WAJIB memakai lisensi
// komersial Artifex — build AGPL hanya boleh untuk staging/evaluasi.
// JANGAN deploy kode ini ke server produksi (PC) sebelum lisensi
// komersial Artifex dibeli dan keputusan lisensi dicatat. Bila lisensi
// ditolak, fallback adalah qpdf saja (PDF scan tidak akan mengecil di
// server). Peringatan yang sama ada di komentar pemanggilan Ghostscript
// di bawah (runGhostscript) dan di laporan Fase 4.
// ──────────────────────────────────────────────────────────────────────
//
// Keamanan: semua tool dipanggil via execFile dengan array argumen (TANPA
// shell) — nama file user tidak pernah masuk ke string shell. Setiap
// pemanggilan dibatasi timeout; output TIDAK PERNAH dipercaya dari exit
// code saja (Ghostscript mengembalikan rc=0 dengan PDF 0 halaman untuk
// file terenkripsi tanpa password — lihat validateCompressedPdf).

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFDict, PDFRef } from 'pdf-lib';

export type PdfKind = 'text' | 'scan';

export interface PdfInspection {
  /** Ukuran file input (byte). */
  size: number;
  /** Jumlah halaman (0 bila terenkripsi — qpdf menolak membacanya). */
  pages: number;
  /** PDF terenkripsi (butuh password) — HARUS ditolak (fail-closed). */
  encrypted: boolean;
  /** PDF mengandung tanda tangan digital — HARUS dilewati (jangan re-save). */
  signed: boolean;
  /** Nilai /SigFlags di AcroForm (null bila tidak ada). */
  sigFlags: number | null;
  /** 'text' = tanpa gambar (qpdf saja); 'scan' = ada XObject gambar. */
  kind: PdfKind;
  hasImages: boolean;
}

export type CompressionPlan =
  | { action: 'skip-signed'; reason: string }
  | { action: 'reject-encrypted'; reason: string }
  | { action: 'qpdf'; targetBytes: number }
  | { action: 'ghostscript'; targetBytes: number };

export type CompressionMethod =
  | 'qpdf'
  | 'ghostscript-ebook'
  | 'ghostscript-screen'
  | 'kept-original'
  | 'skipped-signed';

export interface PdfCompressionResult {
  method: CompressionMethod;
  /** 'qpdf' | 'ghostscript' | null (kept-original / skipped-signed). */
  engine: string | null;
  /** '/ebook' | '/screen' | null. */
  profile: string | null;
  inputBytes: number;
  outputBytes: number;
  savingsPct: number;
  pages: number;
  /** sha256 file yang dipakai (hasil kompresi, atau file asli bila dilewati). */
  checksum: string;
  /** Path file hasil yang dipakai — sama dengan input bila kept/skipped. */
  outputPath: string;
  /** Versi engine yang dipakai, mis. "qpdf 11.9.0" / "gs 10.02.1". */
  engineVersion: string | null;
}

/** Timeout per pemanggilan tool (Ghostscript file 8 MB ≈ 3 dtk di VM). */
export const PDF_ENGINE_TIMEOUT_MS = 120_000;

export function qpdfBinary(): string {
  return process.env.PDF_QPDF_BIN || 'qpdf';
}

/**
 * Binary Ghostscript. Di Windows namanya `gswin64c.exe` (bukan `gs`).
 * Override via env PDF_GS_BIN bila perlu.
 */
export function ghostscriptBinary(): string {
  return process.env.PDF_GS_BIN || (process.platform === 'win32' ? 'gswin64c' : 'gs');
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** Jalankan satu perintah tanpa shell; rc != 0 TIDAK throw (pemanggil yang menilai). */
function runCommand(binary: string, args: string[], timeoutMs = PDF_ENGINE_TIMEOUT_MS): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0,
      });
    });
  });
}

export async function engineVersions(): Promise<{ qpdf: string | null; gs: string | null }> {
  const [q, g] = await Promise.all([
    runCommand(qpdfBinary(), ['--version'], 10_000),
    runCommand(ghostscriptBinary(), ['--version'], 10_000),
  ]);
  return {
    qpdf: q.code === 0 ? `qpdf ${q.stdout.trim().split('\n')[0].replace(/^qpdf version\s*/i, '')}` : null,
    gs: g.code === 0 ? `gs ${g.stdout.trim().split('\n')[0]}` : null,
  };
}

export function sha256Buffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function sha256File(filePath: string): Promise<string> {
  return sha256Buffer(await readFile(filePath));
}

/** `qpdf --check` lolos (rc 0) — pemeriksaan validitas struktur. */
export async function qpdfCheck(filePath: string): Promise<boolean> {
  const r = await runCommand(qpdfBinary(), ['--check', filePath], 30_000);
  return r.code === 0;
}

/** Jumlah halaman via `qpdf --show-npages`; null bila tidak bisa dibaca. */
export async function qpdfPageCount(filePath: string): Promise<number | null> {
  const r = await runCommand(qpdfBinary(), ['--show-npages', filePath], 30_000);
  if (r.code !== 0) return null;
  const n = Number.parseInt(r.stdout.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Apakah file terenkripsi, via `qpdf --show-encryption`.
 * - "File is not encrypted" -> false.
 * - Selain itu (termasuk "Incorrect password supplied" / rc != 0) -> true:
 *   fail-closed — bila qpdf tidak bisa membacanya tanpa password, anggap
 *   terenkripsi dan JANGAN coba bypass.
 */
export async function isPdfEncrypted(filePath: string): Promise<boolean> {
  const r = await runCommand(qpdfBinary(), ['--show-encryption', filePath], 30_000);
  if (r.stdout.includes('File is not encrypted')) return false;
  return true;
}

const SIG_PATTERNS = [
  /\/Type\s*\/Sig\b/,
  /\/FT\s*\/Sig\b/,
  /\/Subtype\s*\/Sig\b/,
];
const SIG_FLAGS_PATTERN = /\/SigFlags\s+(\d+)/;

/**
 * Deteksi tanda tangan digital dari isi file (byte scan, latin1).
 * Penanda yang dicari: `/Type /Sig`, `/FT /Sig`, `/Subtype /Sig`, dan
 * `/SigFlags` (bit 1 = ada field tanda tangan). Teruji pada PDF
 * bertanda tangan nyata (pyHanko 0.38.2, sertifikat self-signed):
 * file itu mengandung `/SigFlags 3`, `/Type /Sig`, `/FT /Sig`.
 * HANYA baca — tidak pernah memodifikasi file.
 */
export function detectSignature(buffer: Buffer): { signed: boolean; sigFlags: number | null } {
  const text = buffer.toString('latin1');
  const sigFlagsMatch = SIG_FLAGS_PATTERN.exec(text);
  const sigFlags = sigFlagsMatch ? Number.parseInt(sigFlagsMatch[1], 10) : null;
  const hasSigField = SIG_PATTERNS.some((re) => re.test(text));
  const signed = hasSigField || (sigFlags !== null && (sigFlags & 1) === 1);
  return { signed, sigFlags };
}

/** Ambil dict dari objek (PDFDict langsung, atau PDFRawStream via .dict). */
function asPdfDict(obj: unknown): PDFDict | null {
  if (obj instanceof PDFDict) return obj;
  if (obj && typeof obj === 'object' && (obj as { dict?: unknown }).dict instanceof PDFDict) {
    return (obj as { dict: PDFDict }).dict;
  }
  return null;
}

/**
 * Apakah ada halaman yang memakai XObject gambar (/Subtype /Image)?
 * Dipakai untuk membedakan PDF teks murni (qpdf saja) dari PDF
 * scan/gambar (Ghostscript). Hanya LOAD (pdf-lib) — tidak pernah save.
 */
export function hasImageXObject(doc: PDFDocument): boolean {
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    if (!resources) continue;
    const xobjects = asPdfDict(resources.lookup(PDFName.of('XObject')));
    if (!xobjects) continue;
    for (const [, value] of xobjects.entries()) {
      const resolved = value instanceof PDFRef ? doc.context.lookup(value) : value;
      const dict = asPdfDict(resolved);
      if (!dict) continue;
      if (dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image')) return true;
    }
  }
  return false;
}

/**
 * Inspeksi lengkap sebelum kompresi apa pun. Urutan penting: enkripsi
 * dulu (fail-closed), lalu signature, lalu halaman + jenis isi.
 */
export async function inspectPdf(filePath: string): Promise<PdfInspection> {
  const [buffer, size] = await Promise.all([
    readFile(filePath),
    stat(filePath).then((s) => s.size),
  ]);
  const encrypted = await isPdfEncrypted(filePath);
  const { signed, sigFlags } = detectSignature(buffer);
  if (encrypted) {
    return { size, pages: 0, encrypted: true, signed, sigFlags, kind: 'text', hasImages: false };
  }
  const pages = (await qpdfPageCount(filePath)) ?? 0;
  let hasImages = false;
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    hasImages = hasImageXObject(doc);
  } catch {
    // pdf-lib gagal load (file rusak/aneh) — perlakukan sebagai teks
    // (jalur qpdf saja); validasi qpdf di langkah berikut yang menilai.
    hasImages = false;
  }
  return { size, pages, encrypted: false, signed, sigFlags, kind: hasImages ? 'scan' : 'text', hasImages };
}

/** Aturan keputusan (benchmark Q2): signed -> lewati; encrypted -> tolak. */
export function decidePlan(inspection: PdfInspection, targetBytes: number): CompressionPlan {
  if (inspection.signed) {
    return {
      action: 'skip-signed',
      reason: 'PDF mengandung tanda tangan digital — kompresi dilewati agar signature tidak rusak.',
    };
  }
  if (inspection.encrypted) {
    return {
      action: 'reject-encrypted',
      reason: 'PDF terenkripsi — kompresi ditolak (fail-closed, tanpa bypass password).',
    };
  }
  if (inspection.kind === 'text') return { action: 'qpdf', targetBytes };
  return { action: 'ghostscript', targetBytes };
}

/** Optimasi struktur via qpdf (perintah yang sama dengan benchmark Q2). */
export async function compressWithQpdf(inputPath: string, outputPath: string): Promise<RunResult> {
  return runCommand(qpdfBinary(), [
    '--object-streams=generate',
    '--compress-streams=y',
    '--recompress-flate',
    inputPath,
    outputPath,
  ]);
}

/**
 * Kompresi via Ghostscript `pdfwrite` (perintah yang sama dengan benchmark Q2).
 *
 * PERINGATAN LISENSI: build Ghostscript ini adalah build AGPL — hanya
 * boleh untuk staging/evaluasi. Lisensi komersial Artifex WAJIB sebelum
 * dipakai di produksi (PC). Lihat header file ini + laporan Fase 4.
 */
export async function compressWithGhostscript(
  inputPath: string,
  outputPath: string,
  profile: '/ebook' | '/screen',
): Promise<RunResult> {
  return runCommand(ghostscriptBinary(), [
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    `-dPDFSETTINGS=${profile}`,
    '-dNOPAUSE',
    '-dBATCH',
    '-dQUIET',
    `-sOutputFile=${outputPath}`,
    inputPath,
  ]);
}

/**
 * Validasi output WAJIB (benchmark §6): JANGAN hanya cek exit code.
 * Ghostscript mengembalikan rc=0 dengan PDF 0 halaman untuk file
 * terenkripsi tanpa password — jadi syarat lolos: ukuran > 0 DAN
 * `qpdf --check` lolos DAN jumlah halaman == halaman input.
 */
export async function validateCompressedPdf(
  outputPath: string,
  expectedPages: number,
): Promise<{ ok: boolean; reason?: string }> {
  let size = 0;
  try {
    size = (await stat(outputPath)).size;
  } catch {
    return { ok: false, reason: 'File hasil kompresi tidak ditemukan.' };
  }
  if (size === 0) return { ok: false, reason: 'File hasil kompresi kosong (0 byte).' };
  if (!(await qpdfCheck(outputPath))) {
    return { ok: false, reason: 'File hasil kompresi tidak lolos qpdf --check.' };
  }
  const pages = await qpdfPageCount(outputPath);
  if (pages === null) return { ok: false, reason: 'Jumlah halaman hasil kompresi tidak bisa dibaca.' };
  if (pages !== expectedPages) {
    return {
      ok: false,
      reason: `Jumlah halaman berubah (${expectedPages} -> ${pages}) — hasil dibuang.`,
    };
  }
  return { ok: true };
}

function savingsPct(inputBytes: number, outputBytes: number): number {
  if (inputBytes <= 0) return 0;
  return Math.max(0, Math.round(((inputBytes - outputBytes) / inputBytes) * 1000) / 10);
}

async function fileSize(filePath: string): Promise<number | null> {
  try {
    return (await stat(filePath)).size;
  } catch {
    return null;
  }
}

/**
 * Jalur kompresi lengkap: inspeksi -> rencana -> engine -> validasi.
 * Mengembalikan file hasil TERBAIK yang valid dan lebih kecil dari aslinya
 * (outputPath menunjuk file itu, di dalam direktori kerja yang sama dengan
 * input — pemanggil yang memindahkan/menghapus). Bila tidak ada kandidat
 * yang valid + lebih kecil, method = 'kept-original' dan outputPath =
 * inputPath. Bila bertanda tangan, method = 'skipped-signed'.
 * Throw bila: file terenkripsi, file input tidak bisa dibaca, atau TIDAK
 * ADA engine yang tersedia (qpdf hilang = gagal total; Ghostscript hilang
 * = gagal untuk PDF scan, qpdf tetap dicoba sebagai fallback).
 */
export async function compressPdf(
  inputPath: string,
  outputDir: string,
  targetBytes: number,
): Promise<PdfCompressionResult> {
  const inputSize = await fileSize(inputPath);
  if (inputSize === null) throw new Error(`File input tidak ditemukan: ${inputPath}`);
  const inspection = await inspectPdf(inputPath);
  const plan = decidePlan(inspection, targetBytes);
  if (plan.action === 'reject-encrypted') throw new Error(plan.reason);
  if (plan.action === 'skip-signed') {
    return {
      method: 'skipped-signed',
      engine: null,
      profile: null,
      inputBytes: inputSize,
      outputBytes: inputSize,
      savingsPct: 0,
      pages: inspection.pages,
      checksum: await sha256File(inputPath),
      outputPath: inputPath,
      engineVersion: null,
    };
  }

  const versions = await engineVersions();
  const keptOriginal = async (): Promise<PdfCompressionResult> => ({
    method: 'kept-original',
    engine: null,
    profile: null,
    inputBytes: inputSize,
    outputBytes: inputSize,
    savingsPct: 0,
    pages: inspection.pages,
    checksum: await sha256File(inputPath),
    outputPath: inputPath,
    engineVersion: null,
  });

  // PDF teks murni -> qpdf saja (Ghostscript membesarkan PDF teks).
  if (plan.action === 'qpdf') {
    if (!versions.qpdf) throw new Error('qpdf tidak tersedia di server — kompresi PDF tidak bisa jalan.');
    const outPath = join(outputDir, 'qpdf.pdf');
    const run = await compressWithQpdf(inputPath, outPath);
    const outSize = await fileSize(outPath);
    if (run.code !== 0 || outSize === null) return keptOriginal();
    const valid = await validateCompressedPdf(outPath, inspection.pages);
    if (!valid.ok || outSize >= inputSize) return keptOriginal();
    return {
      method: 'qpdf',
      engine: 'qpdf',
      profile: null,
      inputBytes: inputSize,
      outputBytes: outSize,
      savingsPct: savingsPct(inputSize, outSize),
      pages: inspection.pages,
      checksum: await sha256File(outPath),
      outputPath: outPath,
      engineVersion: versions.qpdf,
    };
  }

  // PDF scan/gambar -> Ghostscript /ebook dulu, fallback /screen bila
  // masih di atas target. Kandidat dipakai hanya bila valid DAN lebih
  // kecil dari aslinya (benchmark: /ebook pada scan 150 dpi justru
  // membesar 100,3% — kandidat seperti itu dibuang, bukan dipakai).
  if (!versions.gs) {
    // Ghostscript hilang: coba qpdf sebagai fallback terakhir (hasilnya
    // ~0% pada scan, tapi tetap jalur yang aman) — bila qpdf juga
    // hilang, gagal dengan pesan jelas.
    if (!versions.qpdf) {
      throw new Error('qpdf dan Ghostscript tidak tersedia di server — kompresi PDF tidak bisa jalan.');
    }
    const outPath = join(outputDir, 'qpdf.pdf');
    const run = await compressWithQpdf(inputPath, outPath);
    const outSize = await fileSize(outPath);
    if (run.code === 0 && outSize !== null && outSize < inputSize) {
      const valid = await validateCompressedPdf(outPath, inspection.pages);
      if (valid.ok) {
        return {
          method: 'qpdf',
          engine: 'qpdf',
          profile: null,
          inputBytes: inputSize,
          outputBytes: outSize,
          savingsPct: savingsPct(inputSize, outSize),
          pages: inspection.pages,
          checksum: await sha256File(outPath),
          outputPath: outPath,
          engineVersion: versions.qpdf,
        };
      }
    }
    throw new Error('Ghostscript tidak tersedia di server — kompresi PDF scan tidak bisa jalan.');
  }

  const ebookPath = join(outputDir, 'gs-ebook.pdf');
  const ebookRun = await compressWithGhostscript(inputPath, ebookPath, '/ebook');
  const ebookSize = await fileSize(ebookPath);
  if (ebookRun.code === 0 && ebookSize !== null && ebookSize < inputSize) {
    const valid = await validateCompressedPdf(ebookPath, inspection.pages);
    if (valid.ok) {
      if (ebookSize <= targetBytes) {
        return {
          method: 'ghostscript-ebook',
          engine: 'ghostscript',
          profile: '/ebook',
          inputBytes: inputSize,
          outputBytes: ebookSize,
          savingsPct: savingsPct(inputSize, ebookSize),
          pages: inspection.pages,
          checksum: await sha256File(ebookPath),
          outputPath: ebookPath,
          engineVersion: versions.gs,
        };
      }
      // Masih di atas target -> coba /screen; bila /screen tidak lebih
      // baik, /ebook tetap dipakai sebagai kandidat terbaik.
      const screenPath = join(outputDir, 'gs-screen.pdf');
      const screenRun = await compressWithGhostscript(inputPath, screenPath, '/screen');
      const screenSize = await fileSize(screenPath);
      if (screenRun.code === 0 && screenSize !== null && screenSize < ebookSize) {
        const screenValid = await validateCompressedPdf(screenPath, inspection.pages);
        if (screenValid.ok) {
          return {
            method: 'ghostscript-screen',
            engine: 'ghostscript',
            profile: '/screen',
            inputBytes: inputSize,
            outputBytes: screenSize,
            savingsPct: savingsPct(inputSize, screenSize),
            pages: inspection.pages,
            checksum: await sha256File(screenPath),
            outputPath: screenPath,
            engineVersion: versions.gs,
          };
        }
      }
      return {
        method: 'ghostscript-ebook',
        engine: 'ghostscript',
        profile: '/ebook',
        inputBytes: inputSize,
        outputBytes: ebookSize,
        savingsPct: savingsPct(inputSize, ebookSize),
        pages: inspection.pages,
        checksum: await sha256File(ebookPath),
        outputPath: ebookPath,
        engineVersion: versions.gs,
      };
    }
  }
  // /ebook gagal/tidak valid/tidak mengecil -> coba /screen langsung.
  const screenPath = join(outputDir, 'gs-screen.pdf');
  const screenRun = await compressWithGhostscript(inputPath, screenPath, '/screen');
  const screenSize = await fileSize(screenPath);
  if (screenRun.code === 0 && screenSize !== null && screenSize < inputSize) {
    const valid = await validateCompressedPdf(screenPath, inspection.pages);
    if (valid.ok) {
      return {
        method: 'ghostscript-screen',
        engine: 'ghostscript',
        profile: '/screen',
        inputBytes: inputSize,
        outputBytes: screenSize,
        savingsPct: savingsPct(inputSize, screenSize),
        pages: inspection.pages,
        checksum: await sha256File(screenPath),
        outputPath: screenPath,
        engineVersion: versions.gs,
      };
    }
  }
  return keptOriginal();
}
