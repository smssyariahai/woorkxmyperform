'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatBytes, type DocTypeDef } from '@/lib/perusahaan/constants';
import {
  COMPRESSION_PROFILES,
  compressImageForDocType,
  profileForDocType,
  validateImageMagicBytes,
} from '@/lib/perusahaan/compress-client';
import { apiJson, type CompanyDoc } from './PerusahaanClient';
import {
  SmartFileUploader,
  uploadFormDataWithProgress,
  type SmartUploadItem,
} from '@/components/ui/SmartFileUploader';

const STATUS_BADGE: Record<string, { cls: string; label: string }> = {
  DIAJUKAN: { cls: 'badge-blue', label: 'Diajukan' },
  TERVERIFIKASI: { cls: 'badge-green', label: 'Terverifikasi' },
  DITOLAK: { cls: 'badge-red', label: 'Ditolak' },
  PERLU_PERBAIKAN: { cls: 'badge-amber', label: 'Perlu Perbaikan' },
};

/** Status job kompresi yang masih berjalan (perlu polling). */
const ACTIVE_COMPRESSION = new Set(['QUEUED', 'VALIDATING', 'SCANNING', 'COMPRESSING', 'VERIFYING']);

const COMPRESSION_STATUS_LABEL: Record<string, string> = {
  QUEUED: 'Menunggu antrean kompresi…',
  VALIDATING: 'Memvalidasi PDF…',
  SCANNING: 'Menganalisis PDF…',
  COMPRESSING: 'Mengompres PDF…',
  VERIFYING: 'Memverifikasi hasil…',
};

interface CompressionJobInfo {
  status: string;
  engine: string | null;
  profile: string | null;
  originalSize: number;
  finalSize: number | null;
  savingsPct: number | null;
  method: string | null;
  errorMessage: string | null;
}

/**
 * Status kompresi PDF satu dokumen (Fase 4). Mengambil status job terbaru
 * saat daftar dimuat, lalu polling tiap 3 detik selama job masih aktif;
 * berhenti sendiri saat job terminal + memuat ulang daftar (ukuran akhir).
 * Hanya untuk PDF — foto dikompres client-side (Fase 3) dan tidak masuk
 * antrean ini.
 */
function PdfCompressionStatus({
  doc,
  canManage,
  onChanged,
}: {
  doc: CompanyDoc;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [job, setJob] = useState<CompressionJobInfo | null>(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await apiJson<{ job: CompressionJobInfo | null }>(
          `/api/perusahaan/dokumen/${doc.id}/compression`,
        );
        if (!cancelled) setJob(data.job);
      } catch {
        // Abaikan — status dari daftar (doc.compressionStatus) tetap tampil.
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [doc.id]);

  const jobStatus = job?.status ?? null;
  useEffect(() => {
    if (!jobStatus || !ACTIVE_COMPRESSION.has(jobStatus)) return;
    const t = setInterval(() => {
      void (async () => {
        try {
          const data = await apiJson<{ job: CompressionJobInfo | null }>(
            `/api/perusahaan/dokumen/${doc.id}/compression`,
          );
          setJob(data.job);
          if (data.job && !ACTIVE_COMPRESSION.has(data.job.status)) onChanged();
        } catch {
          // Abaikan — polling berikutnya mencoba lagi.
        }
      })();
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, jobStatus]);

  async function retry() {
    setRetrying(true);
    try {
      const data = await apiJson<{ job: CompressionJobInfo }>(`/api/perusahaan/dokumen/${doc.id}/compress`, {
        method: 'POST',
      });
      setJob(data.job);
      toast.success('Kompresi diulang — status akan diperbarui otomatis.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengulang kompresi.');
    } finally {
      setRetrying(false);
    }
  }

  const status = jobStatus ?? doc.compressionStatus ?? null;
  if (!status) return null;
  if (status === 'COMPLETED' && job?.method === 'skipped-signed') {
    return <p className="mt-1 text-[12px] text-muted">Kompresi dilewati — dokumen bertanda tangan digital.</p>;
  }
  if (status === 'SKIPPED_SIGNED') {
    return <p className="mt-1 text-[12px] text-muted">Kompresi dilewati — dokumen bertanda tangan digital.</p>;
  }
  if (status === 'COMPLETED' && job?.method === 'kept-original') {
    return <p className="mt-1 text-[12px] text-muted">Kompresi: sudah optimal — file asli dipertahankan.</p>;
  }
  if (status === 'COMPLETED' && job?.finalSize != null && job.finalSize < job.originalSize) {
    return (
      <p className="mt-1 text-[12px] text-muted">
        Kompresi: {formatBytes(job.originalSize)} → {formatBytes(job.finalSize)}
        {job.savingsPct != null ? ` (hemat ${job.savingsPct}%)` : ''}
        {job.method ? ` · ${job.method}` : ''}
      </p>
    );
  }
  if (status === 'COMPLETED') {
    return <p className="mt-1 text-[12px] text-muted">Kompresi selesai.</p>;
  }
  if (status === 'FAILED') {
    return (
      <p className="mt-1 text-[12px] text-muted">
        Kompresi gagal{job?.errorMessage ? `: ${job.errorMessage}` : '.'}{' '}
        {canManage && (
          <button
            type="button"
            className="font-medium text-ink underline underline-offset-2"
            onClick={() => void retry()}
            disabled={retrying}
          >
            {retrying ? 'Mengulang…' : 'Coba lagi'}
          </button>
        )}
      </p>
    );
  }
  return (
    <p className="mt-1 text-[12px] text-muted">
      {COMPRESSION_STATUS_LABEL[status] ?? 'Memproses kompresi…'}
    </p>
  );
}

/** Cek header %PDF- client-side (server tetap validasi ulang). */
async function validatePdfMagicBytes(file: File): Promise<string | null> {
  try {
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const text = String.fromCharCode(...head);
    return text === '%PDF-' ? null : 'File bukan PDF yang valid (header file tidak cocok).';
  } catch {
    return 'File tidak bisa dibaca.';
  }
}

export function DocumentUploadCard({
  def,
  docs,
  canManage,
  onChanged,
}: {
  def: DocTypeDef;
  docs: CompanyDoc[];
  canManage: boolean;
  onChanged: () => void;
}) {
  const [label, setLabel] = useState('');

  const accept = def.category === 'PDF' ? 'application/pdf' : 'image/jpeg,image/png,image/webp';
  const isFoto = def.category === 'FOTO';

  /** Label wajib diisi sebelum memilih file (FOTO_LOKASI / KTP_PENGURUS). */
  function checkLabel(): string | null {
    if (def.labelPrompt && def.labelOptions && !label) {
      const msg = `Pilih ${def.labelPrompt.toLowerCase()} terlebih dahulu.`;
      toast.error(msg);
      return msg;
    }
    if (def.labelPrompt && !def.labelOptions && !label.trim()) {
      const msg = `Isi ${def.labelPrompt.toLowerCase()} terlebih dahulu.`;
      toast.error(msg);
      return msg;
    }
    return null;
  }

  async function handleItemDone(item: SmartUploadItem) {
    toast.success(`Dokumen ${def.label} berhasil diunggah.`);
    setLabel('');
    onChanged();
  }

  const hasDoc = docs.length > 0;
  const fileUrl = (id: string) => `/api/perusahaan/dokumen/${id}/file`;

  return (
    <div className="rounded-card border border-line bg-white dark:bg-slate-900 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">
            {def.label}{' '}
            <span className={def.required ? 'badge-red ml-1' : 'badge-gray ml-1'}>
              {def.required ? 'Wajib' : 'Opsional'}
            </span>
          </p>
          <p className="mt-0.5 text-[12px] text-muted">
            {def.category === 'PDF' ? 'PDF' : 'Foto (JPG, JPEG, PNG, WebP)'} · maks{' '}
            {formatBytes(def.maxBytes)}
            {def.multiple ? ' per file' : ''}
            {def.hint ? ` · ${def.hint}` : ''}
          </p>
        </div>
        <span className={hasDoc ? 'badge-green' : 'badge-amber'}>
          {hasDoc ? `${docs.length} terunggah` : 'Belum diunggah'}
        </span>
      </div>

      {/* Daftar dokumen yang sudah ada */}
      {docs.map((doc) => {
        const st = STATUS_BADGE[doc.status] ?? { cls: 'badge-gray', label: doc.status };
        const isImage = doc.mimeType.startsWith('image/');
        return (
          <div
            key={doc.id}
            className="mt-3 flex items-center gap-3 rounded-input border border-line bg-slate-50/60 dark:bg-slate-800/40 p-2.5"
          >
            {isImage ? (
              <a href={fileUrl(doc.id)} target="_blank" rel="noreferrer" title="Lihat gambar">
                <img
                  src={fileUrl(doc.id)}
                  alt={doc.originalName}
                  className="h-12 w-12 shrink-0 rounded border border-line object-cover"
                />
              </a>
            ) : (
              <a
                href={fileUrl(doc.id)}
                target="_blank"
                rel="noreferrer"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-line bg-white text-[11px] font-bold text-danger dark:bg-slate-900"
                title="Lihat PDF"
              >
                PDF
              </a>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink" title={doc.originalName}>
                {doc.originalName}
              </p>
              <p className="truncate text-[12px] text-muted">
                {doc.label ? `${doc.label} · ` : ''}
                {formatBytes(doc.originalSize)}
                {doc.compressedSize < doc.originalSize
                  ? ` → ${formatBytes(doc.compressedSize)} (dikompres)`
                  : ''}
                {doc.documentVersion != null && doc.documentVersion > 1
                  ? ` · v${doc.documentVersion}`
                  : ''}
                {' · '}
                {doc.uploadedByName} · {new Date(doc.uploadedAt).toLocaleDateString('id-ID')}
              </p>
              {doc.mimeType === 'application/pdf' && (
                <PdfCompressionStatus doc={doc} canManage={canManage} onChanged={onChanged} />
              )}
              {doc.securityStatus && doc.securityStatus !== 'PENDING' && (
                <p className="mt-1 text-[12px] text-muted">
                  Keamanan: {doc.securityStatus === 'CLEAN' ? 'Bersih' : 'Ditandai'}
                </p>
              )}
              <span className={`${st.cls} mt-1`}>{st.label}</span>
            </div>
            <div className="flex shrink-0 flex-col gap-1">
              <a
                href={fileUrl(doc.id)}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost !py-1 !px-2 text-[12px]"
              >
                Lihat
              </a>
              <button
                type="button"
                className="btn-ghost !py-1 !px-2 text-[12px] text-danger"
                onClick={async () => {
                  if (!confirm(`Hapus dokumen ${doc.originalName}?`)) return;
                  try {
                    await apiJson(`/api/perusahaan/dokumen/${doc.id}`, { method: 'DELETE' });
                    toast.success('Dokumen dihapus.');
                    onChanged();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Gagal menghapus dokumen.');
                  }
                }}
                disabled={!canManage}
              >
                Hapus
              </button>
            </div>
          </div>
        );
      })}

      {/* Upload — Fase 5: SmartFileUploader (drag-drop, camera, progress
          nyata, cancel/retry, preview, % hemat, magic-bytes client). */}
      {canManage && (
        <div className="mt-3 space-y-2">
          {def.labelPrompt && def.labelOptions && (
            <select
              className="input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            >
              <option value="">— Pilih {def.labelPrompt.toLowerCase()} —</option>
              {def.labelOptions.map((o) => (
                <option key={o} value={o}>
                  {o === 'LUAR' ? 'Luar' : 'Dalam'}
                </option>
              ))}
            </select>
          )}
          {def.labelPrompt && !def.labelOptions && (
            <input
              className="input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={def.labelPrompt}
              maxLength={100}
            />
          )}
          <SmartFileUploader
            accept={accept}
            multiple={def.multiple}
            capture={isFoto}
            beforeSelect={checkLabel}
            validateFile={async (file) => {
              if (isFoto) {
                const magic = await validateImageMagicBytes(file);
                return magic.ok ? null : magic.reason;
              }
              return validatePdfMagicBytes(file);
            }}
            prepareFile={
              isFoto
                ? async (file, hooks) => {
                    // Fase 3: kompresi client-side via browser-image-compression
                    // (Web Worker + EXIF + progress nyata + cancel).
                    const res = await compressImageForDocType(file, def.key, {
                      maxBytes: def.maxBytes,
                      signal: hooks.signal,
                      onProgress: hooks.onProgress,
                    });
                    if (res.cancelled) return null;
                    if (res.inputTooLarge) {
                      const profile = COMPRESSION_PROFILES[profileForDocType(def.key)];
                      throw new Error(
                        `Foto melebihi batas input ${formatBytes(profile.maxInputBytes)} untuk ${profile.label.toLowerCase()}. Gunakan foto yang lebih kecil.`,
                      );
                    }
                    if (res.overLimit) {
                      throw new Error(
                        `Foto masih melebihi ${formatBytes(def.maxBytes)} setelah kompresi. Gunakan foto yang lebih kecil.`,
                      );
                    }
                    return { file: res.file, savingsPercent: res.savingsPercent };
                  }
                : undefined
            }
            uploadFile={async (args, hooks) => {
              const fd = new FormData();
              fd.append('docType', def.key);
              if (label.trim()) fd.append('label', label.trim());
              fd.append('originalSize', String(args.originalSize));
              if (args.originalMimeType) fd.append('originalMimeType', args.originalMimeType);
              if (args.savingsPercent != null) {
                fd.append('savingsPct', String(args.savingsPercent));
              }
              fd.append('file', args.file, args.originalFile.name);
              return uploadFormDataWithProgress('/api/perusahaan/dokumen', fd, hooks);
            }}
            onItemDone={(item) => void handleItemDone(item)}
            dropLabel={
              hasDoc
                ? def.multiple
                  ? 'Seret dokumen tambahan ke sini, atau klik untuk memilih'
                  : 'Seret dokumen pengganti ke sini, atau klik untuk memilih'
                : 'Seret file ke sini, atau klik untuk memilih'
            }
            buttonLabel={
              isFoto
                ? 'Foto (JPG, PNG, WebP) — bisa juga memakai kamera perangkat'
                : 'PDF — seret atau klik untuk memilih'
            }
          />
        </div>
      )}
      {canManage && !def.multiple && hasDoc && (
        <p className="mt-2 text-[12px] text-muted">
          Untuk mengganti, unggah file baru — file lama diarsipkan sebagai versi sebelumnya
          setelah file baru berhasil disimpan.
        </p>
      )}
    </div>
  );
}
