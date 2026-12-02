// Smart File Uploader reusable — WOORK Company Management 2.1, Fase 5.
//
// Gabungan pola DocumentUploadCard (kartu per dokumen) + EsignUpload
// (drag-drop) + layanan kompresi Fase 3 (progress/cancel/laporan ukuran)
// + polling status job Fase 4 (untuk PDF — polling-nya tetap di
// DocumentUploadCard/PdfCompressionStatus, komponen ini hanya mengunggah).
//
// Fitur: drag-drop, multiple, camera capture (`capture`), progress %
// NYATA (XHR upload + onprogress — fetch FormData tidak memberi progress),
// cancel (AbortController per file), retry per file gagal, preview gambar,
// % penghematan, dan hook validasi magic-bytes client.
//
// Komponen ini TIDAK tahu soal dokumen perusahaan: validasi, kompresi,
// dan pengiriman disuntikkan lewat props (validateFile / prepareFile /
// uploadFile) supaya bisa dipakai ulang modul lain (E-Arsip, OfficeWizard,
// Jalur B — bila risikonya kecil; saat ini dipakai DocumentUploadCard).
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytes } from '@/lib/perusahaan/constants';
import { cn } from '@/lib/utils';

export type SmartUploadStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'done'
  | 'error'
  | 'cancelled';

export interface SmartUploadItem {
  id: string;
  file: File;
  preparedFile: File | null;
  originalSize: number;
  originalMimeType: string | null;
  savingsPercent: number | null;
  status: SmartUploadStatus;
  /** 0–100 (gabungan tahap prepare + upload; 100 saat done). */
  progress: number;
  stage: string;
  error: string | null;
  previewUrl: string | null;
  result: unknown;
}

export interface PrepareHooks {
  onProgress: (percent: number) => void;
  signal: AbortSignal;
}

export interface UploadHooks {
  onProgress: (percent: number) => void;
  signal: AbortSignal;
}

export interface SmartFileUploaderProps {
  accept: string;
  multiple?: boolean;
  /** true = kamera belakang ('environment'), 'user' = kamera depan. */
  capture?: boolean | 'user' | 'environment';
  maxFiles?: number;
  disabled?: boolean;
  dropLabel?: string;
  buttonLabel?: string;
  /** Dipanggil SEBELUM file masuk antrean; kembalikan pesan error atau null. */
  beforeSelect?: () => string | null;
  /** Validasi isi file (magic bytes). Kembalikan pesan error atau null. */
  validateFile?: (file: File) => Promise<string | null>;
  /** Transformasi sebelum upload (mis. kompresi gambar). null = dibatalkan. */
  prepareFile?: (
    file: File,
    hooks: PrepareHooks,
  ) => Promise<{ file: File; savingsPercent: number | null } | null>;
  /** Kirim satu file (WAJIB mendukung progress + cancel via hooks). */
  uploadFile: (
    args: {
      file: File;
      originalFile: File;
      originalSize: number;
      originalMimeType: string | null;
      savingsPercent: number | null;
    },
    hooks: UploadHooks,
  ) => Promise<unknown>;
  onItemDone?: (item: SmartUploadItem) => void;
  onQueueEmpty?: () => void;
}

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `sfu-${Date.now().toString(36)}-${idCounter}`;
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}

/**
 * Upload FormData dengan progress nyata via XMLHttpRequest (fetch tidak
 * memberi onprogress upload). signal abort -> xhr.abort(). Response JSON
 * di-parse; bila { success: false } / status tidak OK, throw Error dengan
 * pesan body.message.
 */
export function uploadFormDataWithProgress(
  url: string,
  formData: FormData,
  hooks: UploadHooks,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.responseType = 'text';
    const onAbort = () => xhr.abort();
    hooks.signal.addEventListener('abort', onAbort, { once: true });
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        hooks.onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      hooks.signal.removeEventListener('abort', onAbort);
      let body: { success?: boolean; message?: string; data?: unknown } = {};
      try {
        body = JSON.parse(xhr.responseText || '{}') as typeof body;
      } catch {
        body = {};
      }
      if (xhr.status < 200 || xhr.status >= 300 || body.success === false) {
        reject(new Error(body.message || `Gagal mengunggah (${xhr.status}).`));
        return;
      }
      resolve(body.data ?? body);
    };
    xhr.onerror = () => {
      hooks.signal.removeEventListener('abort', onAbort);
      reject(new Error('Gagal mengunggah — periksa koneksi Anda.'));
    };
    xhr.onabort = () => {
      hooks.signal.removeEventListener('abort', onAbort);
      const err = new Error('Dibatalkan.');
      (err as Error & { cancelled?: boolean }).cancelled = true;
      reject(err);
    };
    xhr.send(formData);
  });
}

export function SmartFileUploader({
  accept,
  multiple = false,
  capture,
  maxFiles,
  disabled = false,
  dropLabel,
  buttonLabel,
  beforeSelect,
  validateFile,
  prepareFile,
  uploadFile,
  onItemDone,
  onQueueEmpty,
}: SmartFileUploaderProps) {
  const [items, setItems] = useState<SmartUploadItem[]>([]);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllersRef = useRef(new Map<string, AbortController>());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const processingRef = useRef(false);
  const onItemDoneRef = useRef(onItemDone);
  onItemDoneRef.current = onItemDone;
  const onQueueEmptyRef = useRef(onQueueEmpty);
  onQueueEmptyRef.current = onQueueEmpty;
  const uploadFileRef = useRef(uploadFile);
  uploadFileRef.current = uploadFile;
  const prepareFileRef = useRef(prepareFile);
  prepareFileRef.current = prepareFile;
  const validateFileRef = useRef(validateFile);
  validateFileRef.current = validateFile;

  const updateItem = useCallback((id: string, patch: Partial<SmartUploadItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  const processItem = useCallback(
    async (item: SmartUploadItem) => {
      const ctrl = new AbortController();
      controllersRef.current.set(item.id, ctrl);
      try {
        // 1. Validasi magic bytes (client).
        if (validateFileRef.current) {
          updateItem(item.id, { status: 'preparing', stage: 'Memeriksa file…', progress: 0 });
          const err = await validateFileRef.current(item.file);
          if (err) throw new Error(err);
        }
        // 2. Kompresi / transformasi (bila ada).
        let toUpload: File = item.file;
        let savingsPercent: number | null = null;
        if (prepareFileRef.current) {
          updateItem(item.id, { status: 'preparing', stage: 'Mengompres… 0%', progress: 0 });
          const prepared = await prepareFileRef.current(item.file, {
            onProgress: (p) =>
              updateItem(item.id, { stage: `Mengompres… ${p}%`, progress: Math.round(p / 2) }),
            signal: ctrl.signal,
          });
          if (prepared === null || ctrl.signal.aborted) {
            updateItem(item.id, {
              status: 'cancelled',
              stage: 'Dibatalkan',
              progress: 0,
              error: 'Dibatalkan.',
            });
            return;
          }
          toUpload = prepared.file;
          savingsPercent = prepared.savingsPercent;
          updateItem(item.id, {
            preparedFile: toUpload,
            savingsPercent,
            progress: 50,
            stage: 'Siap diunggah',
          });
        }
        // 3. Upload dengan progress nyata (XHR).
        updateItem(item.id, { status: 'uploading', stage: 'Mengunggah… 0%', progress: 50 });
        const result = await uploadFileRef.current(
          {
            file: toUpload,
            originalFile: item.file,
            originalSize: item.originalSize,
            originalMimeType: item.originalMimeType,
            savingsPercent,
          },
          {
            onProgress: (p) =>
              updateItem(item.id, {
                stage: `Mengunggah… ${p}%`,
                progress: 50 + Math.round(p / 2),
              }),
            signal: ctrl.signal,
          },
        );
        const done: SmartUploadItem = {
          ...item,
          status: 'done',
          progress: 100,
          stage: 'Selesai',
          preparedFile: toUpload,
          savingsPercent,
          result,
        };
        updateItem(item.id, { status: 'done', progress: 100, stage: 'Selesai', preparedFile: toUpload, savingsPercent, result });
        onItemDoneRef.current?.(done);
      } catch (e) {
        if (ctrl.signal.aborted || (e as Error & { cancelled?: boolean }).cancelled) {
          updateItem(item.id, { status: 'cancelled', stage: 'Dibatalkan', error: 'Dibatalkan.' });
          return;
        }
        updateItem(item.id, {
          status: 'error',
          stage: 'Gagal',
          error: e instanceof Error ? e.message : 'Gagal mengunggah.',
        });
      } finally {
        controllersRef.current.delete(item.id);
      }
    },
    [updateItem],
  );

  // Antrean sekuensial: proses satu per satu (aman untuk docType
  // non-multiple — upload pengganti tidak balapan dengan dirinya sendiri).
  const pump = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      for (;;) {
        const next = itemsRef.current.find((i) => i.status === 'queued');
        if (!next) break;
        await processItem(next);
      }
      onQueueEmptyRef.current?.();
    } finally {
      processingRef.current = false;
    }
  }, [processItem]);

  // Bersihkan object URL preview saat unmount.
  useEffect(() => {
    const urls = itemsRef.current.map((i) => i.previewUrl).filter(Boolean) as string[];
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addFiles(files: FileList | File[]) {
    if (disabled) return;
    // beforeSelect menampilkan pesannya sendiri (mis. toast) bila menolak.
    if (beforeSelect?.()) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    const incoming: SmartUploadItem[] = list.slice(0, multiple ? (maxFiles ?? list.length) : 1).map((f) => ({
      id: nextId(),
      file: f,
      preparedFile: null,
      originalSize: f.size,
      originalMimeType: f.type || null,
      savingsPercent: null,
      status: 'queued' as const,
      progress: 0,
      stage: 'Menunggu…',
      error: null,
      previewUrl: isImageFile(f) ? URL.createObjectURL(f) : null,
      result: undefined,
    }));
    setItems((prev) => {
      const kept = multiple ? prev : [];
      const removed = multiple ? [] : prev;
      for (const r of removed) {
        if (r.previewUrl) URL.revokeObjectURL(r.previewUrl);
        controllersRef.current.get(r.id)?.abort();
      }
      const merged = [...kept, ...incoming];
      const over = maxFiles != null ? merged.length - maxFiles : 0;
      return over > 0 ? merged.slice(over) : merged;
    });
    // Pompa antrean setelah state ter-commit.
    setTimeout(() => void pump(), 0);
  }

  function cancelItem(id: string) {
    controllersRef.current.get(id)?.abort();
  }

  function retryItem(id: string) {
    updateItem(id, { status: 'queued', progress: 0, stage: 'Menunggu…', error: null });
    setTimeout(() => void pump(), 0);
  }

  function removeItem(id: string) {
    cancelItem(id);
    setItems((prev) => {
      const it = prev.find((i) => i.id === id);
      if (it?.previewUrl) URL.revokeObjectURL(it.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  }

  const busy = items.some((i) => i.status === 'preparing' || i.status === 'uploading' || i.status === 'queued');
  const captureAttr =
    capture === true ? 'environment' : capture === 'user' ? 'user' : capture === 'environment' ? 'environment' : undefined;

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        {...(captureAttr ? { capture: captureAttr } : {})}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!disabled && e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
        className={cn(
          'flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors',
          drag ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/20' : 'border-line hover:border-brand/50',
          disabled && 'opacity-60',
        )}
      >
        <UploadCloud className="h-7 w-7 text-muted" />
        <span className="text-[13px] font-medium text-ink">
          {dropLabel ?? 'Seret file ke sini, atau klik untuk memilih'}
        </span>
        <span className="text-[12px] text-muted">
          {buttonLabel ?? (capture ? 'Bisa juga memakai kamera perangkat' : 'Satu file per unggahan')}
        </span>
      </button>

      {items.map((item) => {
        const isImage = !!item.previewUrl;
        const finalSize = item.preparedFile?.size ?? (item.status === 'done' ? item.preparedFile?.size : null);
        return (
          <div
            key={item.id}
            className="flex items-start gap-3 rounded-input border border-line bg-slate-50/60 dark:bg-slate-800/40 p-2.5"
          >
            {isImage ? (
              <img
                src={item.previewUrl!}
                alt={item.file.name}
                className="h-12 w-12 shrink-0 rounded border border-line object-cover"
              />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-line bg-white text-[11px] font-bold text-danger dark:bg-slate-900">
                {item.file.type === 'application/pdf' ? 'PDF' : <FileText className="h-5 w-5 text-muted" />}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink" title={item.file.name}>
                {item.file.name}
              </p>
              <p className="truncate text-[12px] text-muted">
                {formatBytes(item.originalSize)}
                {item.savingsPercent != null && item.savingsPercent > 0 && finalSize != null
                  ? ` → ${formatBytes(finalSize)} (hemat ${item.savingsPercent}%)`
                  : ''}
                {' · '}
                {item.stage}
              </p>
              {(item.status === 'preparing' || item.status === 'uploading') && (
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div
                    className="h-full rounded-full bg-brand transition-all"
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              )}
              {item.status === 'error' && item.error && (
                <p className="mt-1 flex items-start gap-1 text-[12px] text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {item.error}
                </p>
              )}
              {item.status === 'done' && (
                <p className="mt-1 flex items-center gap-1 text-[12px] text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Berhasil diunggah
                  {item.savingsPercent != null && item.savingsPercent > 0
                    ? ` — hemat ${item.savingsPercent}%`
                    : ''}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col gap-1">
              {(item.status === 'preparing' || item.status === 'uploading' || item.status === 'queued') && (
                <button
                  type="button"
                  className="btn-ghost !py-1 !px-2 text-[12px] text-danger"
                  onClick={() => cancelItem(item.id)}
                >
                  Batalkan
                </button>
              )}
              {item.status === 'error' && (
                <button
                  type="button"
                  className="btn-ghost !py-1 !px-2 text-[12px]"
                  onClick={() => retryItem(item.id)}
                >
                  <span className="inline-flex items-center gap-1">
                    <RotateCcw className="h-3.5 w-3.5" /> Coba lagi
                  </span>
                </button>
              )}
              {(item.status === 'done' || item.status === 'error' || item.status === 'cancelled') && (
                <button
                  type="button"
                  className="btn-ghost !py-1 !px-2 text-[12px] text-muted"
                  onClick={() => removeItem(item.id)}
                  aria-label="Hapus dari daftar"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        );
      })}
      {busy && (
        <p className="text-[12px] text-muted">Unggahan berjalan — jangan tutup halaman ini.</p>
      )}
    </div>
  );
}
